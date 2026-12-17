//! Offline audition CLI for Phase 2a headphone blind-testing of `firefly-pitch`.
//!
//! Usage:
//!   cargo run --release -p firefly-pitch --example pitch_audition -- [INPUT_AUDIO] [OUTPUT_DIR]
//!
//! Decodes any MP3 / FLAC / M4A / WAV / OGG file via `symphonia` (up to 45s snippet from
//! the chorus/middle so files stay compact) — or synthesizes a rich vocal-formant + drum beat
//! reference clip if no input file is supplied — and renders `-3, -1, 0, +2, +4` semitone WAVs
//! for BOTH `formant_on` and `formant_off`, printing objective timing, RMS, and peak metrics.

use firefly_pitch::{PitchConfig, PitchShifter};
use std::env;
use std::f64::consts::TAU;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

fn decode_audio_file(path: &Path, max_secs: f64) -> Result<(Vec<f32>, u32, u16), String> {
    let file = File::open(path).map_err(|e| format!("failed to open {}: {e}", path.display()))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("probe failed: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "no audio track found".to_string())?;
    let track_id = track.id;
    let sr = track.codec_params.sample_rate.unwrap_or(44_100);
    let ch = track
        .codec_params
        .channels
        .map(|c| c.count() as u16)
        .unwrap_or(2);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("decoder init failed: {e}"))?;

    let mut all_samples = Vec::<f32>::new();
    let max_decode_samples = ((max_secs + 40.0) * sr as f64) as usize * ch as usize;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(e) => return Err(format!("read packet failed: {e}")),
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, *decoded.spec());
                sbuf.copy_interleaved_ref(decoded);
                all_samples.extend_from_slice(sbuf.samples());
                if all_samples.len() >= max_decode_samples {
                    break;
                }
            }
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("decode failed: {e}")),
        }
    }

    // Take up to `max_secs` starting around 30s in (typical chorus) if the track is long enough.
    let total_frames = all_samples.len() / ch as usize;
    let max_frames = (max_secs * sr as f64) as usize;
    if total_frames > max_frames {
        let start_frame = if total_frames > max_frames + (sr as usize * 30) {
            sr as usize * 30
        } else {
            (total_frames - max_frames) / 2
        };
        let slice = all_samples[start_frame * ch as usize..(start_frame + max_frames) * ch as usize]
            .to_vec();
        Ok((slice, sr, ch))
    } else {
        Ok((all_samples, sr, ch))
    }
}

/// Synthesize a rich 12-second stereo musical clip (sung-like resonant vowel melody with vibrato +
/// stereo piano chords + punchy kick/snare/hi-hat transients) when no audio file is supplied.
fn synthesize_reference_clip() -> (Vec<f32>, u32, u16) {
    let sr = 48_000u32;
    let ch = 2u16;
    let secs = 12usize;
    let frames = sr as usize * secs;
    let mut out = vec![0.0_f32; frames * 2];

    let melody_hz = [261.63, 293.66, 329.63, 392.00, 440.00, 392.00, 329.63, 293.66];
    let chord_roots = [130.81, 174.61, 196.00, 130.81];

    for f in 0..frames {
        let t = f as f64 / sr as f64;
        let beat_idx = (t * 2.0).floor() as usize; // 120 BPM
        let beat_t = t - (beat_idx as f64) * 0.5;

        // 1. Vocal-like formant-shaped melody with vibrato (formants at ~700Hz, 1200Hz, 2600Hz)
        let note_hz = melody_hz[(beat_idx / 2) % melody_hz.len()];
        let f0 = note_hz * (1.0 + 0.006 * (TAU * 5.4 * t).sin());
        let mut vocal = 0.0_f64;
        for h in 1..=14 {
            let fh = f0 * h as f64;
            if fh > 8_000.0 {
                break;
            }
            let form1 = (-((fh - 700.0) / 180.0).powi(2)).exp();
            let form2 = 0.7 * (-((fh - 1250.0) / 240.0).powi(2)).exp();
            let form3 = 0.35 * (-((fh - 2600.0) / 360.0).powi(2)).exp();
            let amp = (0.12 + form1 + form2 + form3) / (h as f64).sqrt();
            vocal += amp * (TAU * fh * t).sin();
        }
        let note_env = (beat_t * 20.0).min(1.0) * (-beat_t * 0.6).exp();
        vocal *= 0.14 * note_env;

        // 2. Wide stereo electric-piano accompaniment
        let root = chord_roots[(beat_idx / 4) % chord_roots.len()];
        let pad_l = 0.09 * (TAU * root * t).sin() + 0.07 * (TAU * root * 1.25 * t).sin();
        let pad_r = 0.09 * (TAU * root * 1.5 * t).sin() + 0.06 * (TAU * root * 2.0 * t).sin();

        // 3. Punchy kick (beats 0, 2) + crisp snare transient (beats 1, 3)
        let kick = if beat_idx.is_multiple_of(2) && beat_t < 0.18 {
            let pitch = 52.0 + 95.0 * (-beat_t * 38.0).exp();
            0.34 * (-beat_t * 16.0).exp() * (TAU * pitch * beat_t).sin()
        } else {
            0.0
        };
        let snare = if beat_idx % 2 == 1 && beat_t < 0.12 {
            // Deterministic LCG noise burst + 190Hz body
            let hash = ((f as u64).wrapping_mul(6364136223846793005).wrapping_add(1) >> 33) as f64
                / (u32::MAX as f64)
                * 2.0
                - 1.0;
            let body = (TAU * 195.0 * beat_t).sin();
            0.28 * (-beat_t * 28.0).exp() * (0.65 * hash + 0.35 * body)
        } else {
            0.0
        };

        out[f * 2] = (vocal + pad_l + kick + snare).clamp(-0.95, 0.95) as f32;
        out[f * 2 + 1] = (vocal + pad_r + kick + snare * 0.9).clamp(-0.95, 0.95) as f32;
    }

    (out, sr, ch)
}

fn write_wav_pcm16(path: &Path, samples: &[f32], sample_rate: u32, channels: u16) -> Result<(), String> {
    let file = File::create(path).map_err(|e| format!("create {} failed: {e}", path.display()))?;
    let mut w = BufWriter::new(file);
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36 + data_bytes;
    let byte_rate = sample_rate * channels as u32 * 2;
    let block_align = channels * 2;

    w.write_all(b"RIFF").map_err(|e| e.to_string())?;
    w.write_all(&riff_size.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(b"WAVE").map_err(|e| e.to_string())?;
    w.write_all(b"fmt ").map_err(|e| e.to_string())?;
    w.write_all(&16u32.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&1u16.to_le_bytes()).map_err(|e| e.to_string())?; // PCM
    w.write_all(&channels.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&sample_rate.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&byte_rate.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&block_align.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(&16u16.to_le_bytes()).map_err(|e| e.to_string())?;
    w.write_all(b"data").map_err(|e| e.to_string())?;
    w.write_all(&data_bytes.to_le_bytes()).map_err(|e| e.to_string())?;
    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let q = (clamped * 32767.0).round() as i16;
        w.write_all(&q.to_le_bytes()).map_err(|e| e.to_string())?;
    }
    w.flush().map_err(|e| e.to_string())
}

fn rms_and_peak(samples: &[f32]) -> (f64, f32) {
    if samples.is_empty() {
        return (0.0, 0.0);
    }
    let mut sum_sq = 0.0_f64;
    let mut peak = 0.0_f32;
    for &s in samples {
        let a = s.abs();
        if a > peak {
            peak = a;
        }
        sum_sq += (s as f64) * (s as f64);
    }
    ((sum_sq / samples.len() as f64).sqrt(), peak)
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let input_path = args.first().map(PathBuf::from);
    let out_dir = args
        .get(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("pitch_audition_out"));

    fs::create_dir_all(&out_dir).expect("failed to create output directory");

    let (samples, sr, ch, source_desc) = match input_path {
        Some(ref p) => {
            let (s, sr, ch) = decode_audio_file(p, 35.0).expect("failed to decode input audio");
            (s, sr, ch, p.display().to_string())
        }
        None => {
            let (s, sr, ch) = synthesize_reference_clip();
            (s, sr, ch, "built-in vocal-formant + drum beat clip".to_string())
        }
    };

    let frames = samples.len() / ch as usize;
    let audio_secs = frames as f64 / sr as f64;
    let (in_rms, in_peak) = rms_and_peak(&samples);
    println!("=== firefly-pitch Phase 2a Audition ===");
    println!("Source: {source_desc}");
    println!("Format: {sr} Hz, {ch} ch, {frames} frames ({audio_secs:.2}s) | in_rms={in_rms:.4}, in_peak={in_peak:.4}");
    println!("Output: {}", out_dir.display());
    println!();

    let mut shifter = PitchShifter::new(sr, ch, PitchConfig::for_live_singing());
    println!(
        "Engine: lookahead L={} frames ({:.2}ms), hop={} frames ({:.2}ms)",
        shifter.lookahead_frames(),
        shifter.lookahead_frames() as f64 * 1000.0 / sr as f64,
        shifter.hop_size(),
        shifter.hop_size() as f64 * 1000.0 / sr as f64,
    );
    println!();

    // Always write exact 0-key reference first.
    let ref_path = out_dir.join("00_original_0key.wav");
    write_wav_pcm16(&ref_path, &samples, sr, ch).expect("write original wav failed");
    println!("  [REF]  0 key              -> {} ({:.2}s)", ref_path.display(), audio_secs);

    let shifts: [i8; 4] = [-3, -1, 2, 4];
    for &semi in &shifts {
        for &formant in &[true, false] {
            shifter.set_params(semi, formant);
            let t0 = Instant::now();
            let rendered = shifter.process_buffer(&samples);
            let elapsed = t0.elapsed().as_secs_f64();
            assert_eq!(rendered.len(), samples.len(), "1:1 sample count mismatch!");
            let (rms, peak) = rms_and_peak(&rendered);
            let speed_x = audio_secs / elapsed.max(1e-6);

            let sign = if semi > 0 { "up" } else { "dn" };
            let ftag = if formant { "formant_on" } else { "formant_off" };
            let fname = format!("{sign}{:02}_semi_{ftag}.wav", semi.unsigned_abs());
            let out_path = out_dir.join(&fname);
            write_wav_pcm16(&out_path, &rendered, sr, ch).expect("write shifted wav failed");
            println!(
                "  [{semi:+2} key | {:<11}] -> {:<28} | rms={rms:.4} peak={peak:.4} | {elapsed:.3}s ({speed_x:.1}x realtime)",
                ftag, fname
            );
        }
    }
}
