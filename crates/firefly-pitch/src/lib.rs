pub mod source;
pub mod stft;

pub use source::{PitchControl, PitchShiftSource};
pub use stft::{semitones_to_ratio, PitchConfig, PitchShifter};

#[cfg(test)]
mod tests {
    use super::*;
    use realfft::RealFftPlanner;
    use rodio::source::SeekError;
    use rodio::Source;
    use std::f64::consts::TAU;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    /// Simple in-memory seekable `rodio::Source<Item = f32>` for deterministic unit tests.
    struct VecSource {
        samples: Vec<f32>,
        cursor: usize,
        channels: u16,
        sample_rate: u32,
    }

    impl VecSource {
        fn new(samples: Vec<f32>, channels: u16, sample_rate: u32) -> Self {
            Self {
                samples,
                cursor: 0,
                channels,
                sample_rate,
            }
        }
    }

    impl Iterator for VecSource {
        type Item = f32;
        fn next(&mut self) -> Option<Self::Item> {
            let v = *self.samples.get(self.cursor)?;
            self.cursor += 1;
            Some(v)
        }
    }

    impl Source for VecSource {
        fn current_frame_len(&self) -> Option<usize> {
            let rem = self.samples.len().saturating_sub(self.cursor);
            Some(rem.max(self.channels as usize))
        }
        fn channels(&self) -> u16 {
            self.channels
        }
        fn sample_rate(&self) -> u32 {
            self.sample_rate
        }
        fn total_duration(&self) -> Option<Duration> {
            let frames = self.samples.len() / self.channels as usize;
            Some(Duration::from_secs_f64(frames as f64 / self.sample_rate as f64))
        }
        fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
            let frame = (pos.as_secs_f64() * self.sample_rate as f64).round() as usize;
            self.cursor = (frame * self.channels as usize).min(self.samples.len());
            Ok(())
        }
    }

    /// Estimate dominant frequency (Hz) via Hann-windowed 32768-pt FFT + quadratic log-peak interpolation.
    fn measure_dominant_freq_hz(mono: &[f32], sample_rate: u32) -> (f64, f64) {
        let fft_n = 32_768usize;
        let start = (mono.len().saturating_sub(fft_n)) / 2;
        let mut input = vec![0.0_f32; fft_n];
        for (i, slot) in input.iter_mut().enumerate().take(fft_n) {
            let s = mono.get(start + i).copied().unwrap_or(0.0);
            let w = 0.5 * (1.0 - (TAU * i as f64 / fft_n as f64).cos()) as f32;
            *slot = s * w;
        }
        let mut planner = RealFftPlanner::<f32>::new();
        let r2c = planner.plan_fft_forward(fft_n);
        let mut out = r2c.make_output_vec();
        r2c.process(&mut input, &mut out).unwrap();

        let mut best_k = 1usize;
        let mut best_mag = 0.0_f64;
        for (k, c) in out.iter().enumerate().skip(1).take(out.len().saturating_sub(2)) {
            let m = (c.re as f64).hypot(c.im as f64);
            if m > best_mag {
                best_mag = m;
                best_k = k;
            }
        }
        let y_l = (out[best_k - 1].re as f64).hypot(out[best_k - 1].im as f64).max(1e-12).ln();
        let y_c = best_mag.max(1e-12).ln();
        let y_r = (out[best_k + 1].re as f64).hypot(out[best_k + 1].im as f64).max(1e-12).ln();
        let denom = y_l - 2.0 * y_c + y_r;
        let delta = if denom.abs() > 1e-12 {
            0.5 * (y_l - y_r) / denom
        } else {
            0.0
        };
        let freq = (best_k as f64 + delta) * sample_rate as f64 / fft_n as f64;
        (freq, best_mag)
    }

    fn cents_error(measured_hz: f64, expected_hz: f64) -> f64 {
        1200.0 * (measured_hz / expected_hz).log2()
    }

    #[test]
    fn pitch_accuracy_hz_and_cents_across_vocal_bass_and_stress_bounds() {
        let sr = 48_000u32;
        let frames = sr as usize; // 1.0 second
        let freqs = [80.0_f64, 110.0, 220.0, 440.0, 1000.0, 3000.0];
        let shifts: [i8; 9] = [-12, -6, -3, -1, 0, 1, 2, 6, 12];

        let mut shifter = PitchShifter::new(sr, 1, PitchConfig::wide_range());
        let mut worst_cents = 0.0_f64;

        for &f0 in &freqs {
            let input: Vec<f32> = (0..frames)
                .map(|i| 0.5 * (TAU * f0 * i as f64 / sr as f64).sin() as f32)
                .collect();

            for &semi in &shifts {
                shifter.set_params(semi, false);
                let out = shifter.process_buffer(&input);
                assert_eq!(out.len(), input.len());

                let expected = f0 * semitones_to_ratio(semi as f64);
                let (measured, peak_mag) = measure_dominant_freq_hz(&out, sr);
                let err_cents = cents_error(measured, expected).abs();
                worst_cents = worst_cents.max(err_cents);
                if err_cents > 2.0 {
                    eprintln!(
                        "  [diag] f0={f0}Hz semi={semi:+3}: expected={expected:.2}Hz measured={measured:.2}Hz err={err_cents:.2} cents peak_mag={peak_mag:.1}"
                    );
                }
                assert!(
                    peak_mag > 100.0,
                    "signal collapsed at f0={f0}Hz semi={semi}: peak_mag={peak_mag}"
                );
            }
        }
        eprintln!(
            "[firefly-pitch] pitch accuracy summary: max error = {:.3} cents",
            worst_cents
        );
        assert!(worst_cents < 8.0, "max pitch error {worst_cents:.2} cents exceeded 8.0 cents");
    }

    #[test]
    fn pitch_up_nyquist_antialiasing_suppresses_foldback() {
        let sr = 48_000u32;
        let frames = sr as usize;
        // 16 kHz tone pitched +12 semitones would alias to 32 kHz -> 16 kHz foldback without STFT LP!
        let input: Vec<f32> = (0..frames)
            .map(|i| 0.5 * (TAU * 16_000.0 * i as f64 / sr as f64).sin() as f32)
            .collect();

        let mut shifter = PitchShifter::new(sr, 1, PitchConfig::wide_range());
        shifter.set_params(12, false);
        let out = shifter.process_buffer(&input);

        // Steady middle region RMS must be near-zero because 16kHz * 2 = 32kHz > 24kHz Nyquist.
        let mid = &out[sr as usize / 4..sr as usize * 3 / 4];
        let rms = (mid.iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>() / mid.len() as f64)
            .sqrt();
        assert!(
            rms < 0.005,
            "expected Nyquist antialiasing to suppress 16kHz +12 semi foldback, got rms={rms:.5}"
        );
    }

    #[test]
    fn exact_sample_count_and_impulse_alignment_across_rates_and_channels() {
        let rates = [44_100u32, 48_000, 96_000];
        let channel_counts = [1u16, 2, 6];

        for &sr in &rates {
            for &ch in &channel_counts {
                let total_frames = (sr as usize) / 2 + 137; // intentionally non-hop-aligned length
                let impulse_frame = total_frames / 2;
                let mut input = vec![0.0_f32; total_frames * ch as usize];
                // Place a short Gaussian-windowed burst centered exactly at `impulse_frame`
                // so energy envelope peak is well-defined across STFT processing.
                for d in -24isize..=24 {
                    let idx = (impulse_frame as isize + d) as usize;
                    let env = (-0.5 * (d as f64 / 6.0).powi(2)).exp();
                    let carrier = (TAU * 1000.0 * d as f64 / sr as f64).cos();
                    let val = (0.8 * env * carrier) as f32;
                    for c in 0..ch as usize {
                        input[idx * ch as usize + c] = val;
                    }
                }

                for semi in [0i8, -3, 4] {
                    let ctrl = Arc::new(PitchControl::new(semi, false));
                    let src = VecSource::new(input.clone(), ch, sr);
                    let mut pitch_src = PitchShiftSource::new(src, Arc::clone(&ctrl));

                    // Verify `current_frame_len()` is always a strict non-zero multiple of `ch`.
                    let fl = pitch_src.current_frame_len().expect("must never be None");
                    assert!(fl > 0 && fl.is_multiple_of(ch as usize));

                    let out: Vec<f32> = pitch_src.by_ref().collect();
                    assert_eq!(
                        out.len(),
                        input.len(),
                        "1:1 sample count mismatch at sr={sr} ch={ch} semi={semi}"
                    );

                    // Find peak energy frame on channel 0 and verify alignment within +-3ms.
                    let mut peak_frame = 0usize;
                    let mut peak_abs = 0.0_f32;
                    for f in 0..total_frames {
                        let a = out[f * ch as usize].abs();
                        if a > peak_abs {
                            peak_abs = a;
                            peak_frame = f;
                        }
                    }
                    let offset_ms =
                        (peak_frame as isize - impulse_frame as isize).abs() as f64 * 1000.0
                            / sr as f64;
                    assert!(
                        peak_abs > 0.2,
                        "impulse vanished at sr={sr} ch={ch} semi={semi}: peak_abs={peak_abs}"
                    );
                    assert!(
                        offset_ms < 3.0,
                        "impulse misaligned at sr={sr} ch={ch} semi={semi}: peak={peak_frame} expected={impulse_frame} ({offset_ms:.2}ms)"
                    );
                }
            }
        }
    }

    #[test]
    fn wide_stereo_antiphase_preserves_energy_and_phase_inversion() {
        let sr = 48_000u32;
        let frames = sr as usize;
        // Hard anti-phase stereo: R = -L (naive Mid `(L+R)*0.5` would cancel to exact 0.0!)
        let mut input = vec![0.0_f32; frames * 2];
        for i in 0..frames {
            let s = 0.5 * (TAU * 440.0 * i as f64 / sr as f64).sin() as f32;
            input[i * 2] = s;
            input[i * 2 + 1] = -s;
        }

        let mut shifter = PitchShifter::new(sr, 2, PitchConfig::for_live_singing());
        shifter.set_params(3, false);
        let out = shifter.process_buffer(&input);

        let mid_start = sr as usize / 4;
        let mid_end = sr as usize * 3 / 4;
        let mut sum_l2 = 0.0_f64;
        let mut sum_lr = 0.0_f64;
        let mut mono_l = Vec::with_capacity(mid_end - mid_start);
        for f in mid_start..mid_end {
            let l = out[f * 2] as f64;
            let r = out[f * 2 + 1] as f64;
            sum_l2 += l * l;
            sum_lr += l * r;
            mono_l.push(l as f32);
        }
        let rms_l = (sum_l2 / (mid_end - mid_start) as f64).sqrt();
        let corr = sum_lr / sum_l2.max(1e-12);
        let (measured, _) = measure_dominant_freq_hz(&mono_l, sr);
        let expected = 440.0 * semitones_to_ratio(3.0);

        assert!(rms_l > 0.25, "anti-phase stereo collapsed: rms_l={rms_l:.4}");
        assert!(
            corr < -0.95,
            "expected anti-phase correlation near -1.0, got {corr:.4}"
        );
        assert!(
            cents_error(measured, expected).abs() < 6.0,
            "anti-phase frequency mismatch: measured={measured:.2}Hz expected={expected:.2}Hz"
        );
    }

    #[test]
    fn live_bypass_to_pitch_and_seek_transitions_are_glitch_free_and_sample_exact() {
        let sr = 48_000u32;
        let total_frames = sr as usize * 2; // 2.0s stereo
        let mut input = vec![0.0_f32; total_frames * 2];
        for f in 0..total_frames {
            let s = 0.35 * (TAU * 330.0 * f as f64 / sr as f64).sin() as f32;
            input[f * 2] = s;
            input[f * 2 + 1] = s;
        }

        let ctrl = Arc::new(PitchControl::new(0, false));
        let mut src = PitchShiftSource::new(VecSource::new(input.clone(), 2, sr), Arc::clone(&ctrl));

        let mut out = Vec::with_capacity(input.len());
        let mut max_step_jump = 0.0_f32;
        let mut prev_l = 0.0_f32;

        for f in 0..total_frames {
            // Switch live: 0 -> +4 at 0.35s, +4 -> -2 at 0.90s, -2 -> 0 at 1.45s
            if f == (sr as usize * 35) / 100 {
                ctrl.set_semitones(4);
            } else if f == (sr as usize * 90) / 100 {
                ctrl.set_semitones(-2);
            } else if f == (sr as usize * 145) / 100 {
                ctrl.set_semitones(0);
            }
            let l = src.next().expect("expected left sample");
            let r = src.next().expect("expected right sample");
            if f > 0 {
                max_step_jump = max_step_jump.max((l - prev_l).abs());
            }
            prev_l = l;
            out.push(l);
            out.push(r);
        }
        assert!(src.next().is_none(), "expected exact EOF after total_frames");
        assert_eq!(out.len(), input.len());

        // Continuous 330Hz..416Hz sine has max adjacent delta ~0.025; no click/pop spike allowed.
        assert!(
            max_step_jump < 0.15,
            "detected audible click/discontinuity during live pitch transitions: max_jump={max_step_jump:.4}"
        );

        // Verify `try_seek` resets cleanly and outputs exact remaining samples at active pitch!
        ctrl.set_semitones(2);
        src.try_seek(Duration::from_millis(500)).unwrap();
        let after_seek: Vec<f32> = src.collect();
        let expected_rem = (total_frames - sr as usize / 2) * 2;
        assert_eq!(after_seek.len(), expected_rem);
    }

    #[test]
    fn performance_benchmark_reports_avg_p99_and_max_hop_latency() {
        let sr = 48_000u32;
        let hop = 512usize; // 10.67ms audio budget per hop @ 48kHz
        let total_hops = 300usize; // ~3.2s of stereo music with drum bursts + live 0->+4 switch
        let total_frames = total_hops * hop;

        let mut input = vec![0.0_f32; total_frames * 2];
        for f in 0..total_frames {
            let t = f as f64 / sr as f64;
            // Rich harmonic chord + periodic sharp transient kick every 0.5s
            let chord = 0.22 * (TAU * 220.0 * t).sin()
                + 0.18 * (TAU * 329.63 * t).sin()
                + 0.14 * (TAU * 440.0 * t).sin()
                + 0.08 * (TAU * 880.0 * t).sin();
            let beat_phase = (t % 0.5) * sr as f64;
            let kick = if beat_phase < 1200.0 {
                0.35 * (-beat_phase / 320.0).exp() * (TAU * 65.0 * t).sin()
            } else {
                0.0
            };
            input[f * 2] = (chord + kick) as f32;
            input[f * 2 + 1] = (chord * 0.92 - kick * 0.8) as f32;
        }

        let mut shifter = PitchShifter::new(sr, 2, PitchConfig::for_live_singing());
        let mut cursor = 0usize;
        for _ in 0..shifter.lookahead_frames() {
            shifter.push_input_frame(&input[cursor * 2..cursor * 2 + 2]);
            cursor += 1;
        }
        shifter.prime_after_prefill();

        let mut out_frame = [0.0_f32; 2];
        let mut active_hop_us = Vec::with_capacity(total_hops);

        for h in 0..total_hops {
            // Start in 0 Key bypass, trigger 0 -> +4 cold-start switch at hop 40,
            // switch +4 -> -3 at hop 160, then back to 0 at hop 260!
            if h == 40 {
                shifter.set_params(4, true);
            } else if h == 160 {
                shifter.set_params(-3, true);
            } else if h == 260 {
                shifter.set_params(0, true);
            }

            let t0 = Instant::now();
            for _ in 0..hop {
                if cursor < total_frames {
                    shifter.push_input_frame(&input[cursor * 2..cursor * 2 + 2]);
                    cursor += 1;
                } else {
                    shifter.push_zero_frame();
                }
                shifter.process_frame(&mut out_frame);
            }
            let elapsed_us = t0.elapsed().as_secs_f64() * 1_000_000.0;
            if (40..260).contains(&h) {
                active_hop_us.push(elapsed_us);
            }
        }

        active_hop_us.sort_by(|a, b| a.total_cmp(b));
        let avg_ms = (active_hop_us.iter().sum::<f64>() / active_hop_us.len() as f64) / 1000.0;
        let p99_ms = active_hop_us[(active_hop_us.len() * 99) / 100] / 1000.0;
        let max_ms = *active_hop_us.last().unwrap() / 1000.0;

        eprintln!(
            "[firefly-pitch] 48kHz stereo 512-frame hop (budget 10.67ms, formant=ON, live 0->+4->-3): avg={avg_ms:.3}ms | p99={p99_ms:.3}ms | max={max_ms:.3}ms"
        );
        // Assert generous bound in debug builds and tight bound in release builds.
        #[cfg(not(debug_assertions))]
        {
            assert!(avg_ms < 1.5, "release avg hop time {avg_ms:.3}ms exceeded 1.5ms budget");
            assert!(p99_ms < 4.0, "release p99 hop time {p99_ms:.3}ms exceeded 4.0ms budget");
        }
        #[cfg(debug_assertions)]
        {
            assert!(avg_ms < 25.0, "debug avg hop time {avg_ms:.3}ms unexpectedly slow");
        }
    }

    /// P0 fault-injection regression test: injecting `NaN`, `+Inf`, `-Inf`, and `1e30`
    /// into active pitch shifting MUST complete in O(1) bounded time (no `wrap_pi` infinite loop),
    /// emit strictly finite samples, and never poison STFT state for subsequent valid audio.
    #[test]
    fn non_finite_and_extreme_samples_never_hang_or_poison_pitch_shifter() {
        let sr = 48_000u32;
        let mut shifter = PitchShifter::new(sr, 2, PitchConfig::for_live_singing());
        shifter.set_params(4, true);

        let lookahead = shifter.lookahead_frames();
        let corrupt_pattern: &[[f32; 2]] = &[
            [f32::NAN, f32::INFINITY],
            [f32::NEG_INFINITY, 1.0e30],
            [-1.0e35, f32::NAN],
            [f32::MAX, f32::MIN],
        ];
        for i in 0..lookahead {
            shifter.push_input_frame(&corrupt_pattern[i % corrupt_pattern.len()]);
        }
        shifter.prime_after_prefill();

        let t0 = Instant::now();
        let mut out = [0.0_f32; 2];
        // Pump 4,096 corrupt frames while pitch-shifting is active
        for i in 0..4096usize {
            shifter.push_input_frame(&corrupt_pattern[i % corrupt_pattern.len()]);
            shifter.process_frame(&mut out);
            assert!(
                out[0].is_finite() && out[1].is_finite(),
                "Corrupt frame {i} produced non-finite output: {out:?}"
            );
        }

        // Now feed 12,000 clean 440Hz sine frames and verify complete recovery (non-zero finite energy)
        let mut clean_energy = 0.0_f64;
        for i in 0..12_000usize {
            let s = (2.0 * std::f64::consts::PI * 440.0 * (i as f64) / (sr as f64)).sin() as f32 * 0.4;
            shifter.push_input_frame(&[s, s]);
            shifter.process_frame(&mut out);
            assert!(
                out[0].is_finite() && out[1].is_finite(),
                "Recovery frame {i} poisoned with non-finite output: {out:?}"
            );
            if i >= 6000 {
                clean_energy += (out[0] as f64) * (out[0] as f64);
            }
        }
        let rms = (clean_energy / 6000.0).sqrt();
        assert!(
            rms > 0.05 && rms < 1.0,
            "PitchShifter state stayed poisoned after corrupt packet burst: recovery rms={rms:.4}"
        );
        eprintln!(
            "[firefly-pitch] non-finite/extreme packet fault-injection passed in {:?} (recovery rms={rms:.4})",
            t0.elapsed()
        );
    }
}
