use realfft::num_complex::Complex;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};
use std::f32::consts::{PI, TAU};
use std::sync::Arc;

/// Half-width of the Blackman-Harris windowed-sinc polyphase resampler (`2 * SINC_HALF = 12` taps).
const SINC_HALF: usize = 6;
const SINC_TAPS: usize = SINC_HALF * 2;
const SINC_PHASES: usize = 256;

/// Smooth semitone slew rate when transitioning directly between two non-zero pitches (`+2 -> +3`).
/// 30 semitones/sec = ~33ms per semitone: snappy for live singing while mathematically guaranteeing
/// strictly positive analysis hops `H_a > 0` even across `-12 -> +12` jumps.
const SEMITONE_SLEW_PER_SEC: f64 = 30.0;

/// Raised-cosine dry/wet crossfade duration in seconds (`0 <-> ±N`).
const CROSSFADE_SECS: f64 = 0.025;

/// Channel grouping for phase-locking peak detection.
/// Stereo pairs use joint magnitude `|X_L| + |X_R|` (immune to wide-stereo anti-phase cancellation)
/// and lock inter-channel peak phase difference so stereo imaging stays rock solid.
#[derive(Debug, Clone, Copy)]
enum ChannelGroup {
    Mono(usize),
    Stereo(usize, usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum EngineMode {
    /// `semitones == 0` and fully faded to dry: 0% FFT CPU, bit-exact dry passthrough from lookahead ring.
    Bypass,
    /// Staggered 4-frame cold-start warmup spread over 2 hops (~21ms @ 48kHz), running strictly
    /// 1 STFT frame per warmup trigger to eliminate single-callback latency spikes while emitting dry audio.
    Warmup {
        step: u8,
        fade_start_t: u64,
        start_t: u64,
        target_ratio_bits: u64,
        s_fade_start_bits: u64,
    },
    /// Actively producing pitch-shifted audio (or crossfading into/out of dry).
    Active,
}

/// Configuration for `PitchShifter`.
#[derive(Debug, Clone, Copy)]
pub struct PitchConfig {
    /// Lowest supported semitone shift (negative, e.g. `-6` for live singing, `-12` for wide range).
    /// Determines the constant lookahead ring length `L` so pitch-down never underruns lookahead.
    pub min_semitones: i8,
    /// Highest supported semitone shift (positive, e.g. `+6` or `+12`).
    pub max_semitones: i8,
}

impl Default for PitchConfig {
    fn default() -> Self {
        Self::for_live_singing()
    }
}

impl PitchConfig {
    /// Default live-singing range (`-6..=+6` semitones): lookahead `L = 2560` frames (~53.3ms @ 48kHz).
    pub const fn for_live_singing() -> Self {
        Self {
            min_semitones: -6,
            max_semitones: 6,
        }
    }

    /// Extended range (`-12..=+12` semitones): lookahead `L = 3200` frames (~66.7ms @ 48kHz).
    pub const fn wide_range() -> Self {
        Self {
            min_semitones: -12,
            max_semitones: 12,
        }
    }
}

#[inline]
pub fn semitones_to_ratio(semitones: f64) -> f64 {
    2.0_f64.powf(semitones / 12.0)
}

#[inline]
fn wrap_pi(x: f32) -> f32 {
    if !x.is_finite() {
        return 0.0;
    }
    x - TAU * (x / TAU).round()
}

#[inline]
fn soft_clip(x: f32) -> f32 {
    if !x.is_finite() {
        return 0.0;
    }
    let a = x.abs();
    if a <= 0.98 {
        x
    } else {
        x.signum() * (0.98 + 0.02 * ((a - 0.98) / 0.02).tanh())
    }
}

/// Build a 256-phase × 12-tap Blackman-Harris windowed-sinc polyphase kernel table.
/// Row `p` evaluates fractional offset `frac = p / SINC_PHASES` over relative taps `-(SINC_HALF-1) ..= SINC_HALF`.
fn build_sinc_table() -> Vec<[f32; SINC_TAPS]> {
    let mut table = Vec::with_capacity(SINC_PHASES + 1);
    for p in 0..=SINC_PHASES {
        let frac = p as f64 / SINC_PHASES as f64;
        let mut row = [0.0_f32; SINC_TAPS];
        let mut sum = 0.0_f64;
        for (idx, slot) in row.iter_mut().enumerate() {
            // Relative integer tap offset from floor(s): -(SINC_HALF-1) ..= SINC_HALF
            let rel = idx as isize - (SINC_HALF as isize - 1);
            let x = rel as f64 - frac;
            let sinc = if x.abs() < 1e-9 {
                1.0
            } else {
                let px = std::f64::consts::PI * x;
                px.sin() / px
            };
            // Normalized window coordinate u in [0, 1] over [-SINC_HALF, +SINC_HALF]
            let u = (x + SINC_HALF as f64) / (2.0 * SINC_HALF as f64);
            let win = if !(0.0..=1.0).contains(&u) {
                0.0
            } else {
                let t = 2.0 * std::f64::consts::PI * u;
                // 4-term Blackman-Harris window (>92dB sidelobe rejection)
                0.35875 - 0.48829 * t.cos() + 0.14128 * (2.0 * t).cos() - 0.01168 * (3.0 * t).cos()
            };
            let w = sinc * win;
            *slot = w as f32;
            sum += w;
        }
        if sum.abs() > 1e-9 {
            let inv = (1.0 / sum) as f32;
            for slot in &mut row {
                *slot *= inv;
            }
        }
        table.push(row);
    }
    table
}

fn build_channel_groups(channels: usize) -> Vec<ChannelGroup> {
    match channels {
        0 | 1 => vec![ChannelGroup::Mono(0)],
        2 => vec![ChannelGroup::Stereo(0, 1)],
        // Standard 5.1 order: FL, FR, FC, LFE, SL, SR
        6 => vec![
            ChannelGroup::Stereo(0, 1),
            ChannelGroup::Mono(2),
            ChannelGroup::Mono(3),
            ChannelGroup::Stereo(4, 5),
        ],
        n => {
            let mut groups = Vec::with_capacity(n.div_ceil(2));
            let mut c = 0;
            while c + 1 < n {
                groups.push(ChannelGroup::Stereo(c, c + 1));
                c += 2;
            }
            if c < n {
                groups.push(ChannelGroup::Mono(c));
            }
            groups
        }
    }
}

/// Real-time pure-Rust duration-preserving pitch shifter engine.
///
/// Architecture:
/// - **Constant-`L` Lookahead Ring**: Both `0 Key` bypass and `±N` pitch-shifted output read at the
///   exact same logical timeline index `t_out`, guaranteeing strict **1:1 input-to-output sample
///   index preservation** (zero cumulative drift) and phase-aligned `0 <-> ±N` crossfades.
/// - **Phase-Locked STFT Time-Stretch** (`4x` Hann WOLA, exact fractional analysis positioning via
///   frequency-domain subsample phase shift, Laroche–Dolson Identity Phase Locking, joint stereo
///   `|X_L| + |X_R|` peak detection, spectral-flux transient phase reset, optional smooth formant
///   envelope transfer, and STFT-domain antialiasing for pitch-up).
/// - **12-Tap Blackman-Harris Polyphase Sinc Resampler**: Zero-allocation time-domain resampling.
/// - **2-Hop Staggered Cold-Start Warmup**: Eliminates single-callback latency spikes on `0 -> ±N`.
pub struct PitchShifter {
    sample_rate: u32,
    channels: usize,
    config: PitchConfig,
    fft_size: usize,
    half_n: usize,
    bins: usize,
    hop_s: usize,
    lookahead_frames: usize,

    // Ring buffers (planar-by-frame interleaved `[frame * channels + ch]`, power-of-two capacity)
    input_ring: Vec<f32>,
    input_cap: usize,
    input_mask: usize,
    /// Total frames written into `input_ring` so far (logical timeline index `0..frames_written`).
    frames_written: u64,
    /// Logical frame index of the next frame to emit (`0, 1, 2, ...`).
    t_out: u64,

    // Stretched OLA ring buffer (interleaved `[s * channels + ch]`)
    ola_ring: Vec<f32>,
    ola_cap: usize,
    ola_mask: usize,
    next_synth_s: u64,
    ola_zeroed_until: u64,
    s_read: f64,

    // FFT plans & precomputed windows/tables (zero runtime heap allocations!)
    r2c: Arc<dyn RealToComplex<f32>>,
    c2r: Arc<dyn ComplexToReal<f32>>,
    window: Vec<f32>,
    ola_scale: f32,
    bin_freq: Vec<f32>,
    sinc_table: Vec<[f32; SINC_TAPS]>,
    groups: Vec<ChannelGroup>,

    // Per-hop reusable scratch buffers
    fft_in: Vec<f32>,
    fft_out: Vec<Complex<f32>>,
    fft_scratch: Vec<Complex<f32>>,
    ifft_scratch: Vec<Complex<f32>>,
    mag: Vec<Vec<f32>>,
    phi: Vec<Vec<f32>>,
    prev_phi: Vec<Vec<f32>>,
    prev_psi: Vec<Vec<f32>>,
    psi: Vec<Vec<f32>>,
    combined_mag: Vec<f32>,
    prev_combined_mag: Vec<Vec<f32>>,
    flux_ema: Vec<f32>,
    transient_cooldown: Vec<u8>,
    peaks: Vec<usize>,
    bin_peak_owner: Vec<usize>,
    log_env_a: Vec<f32>,
    log_env_b: Vec<f32>,
    prefix_sum: Vec<f32>,
    formant_gain: Vec<f32>,

    // Phase-vocoder timeline continuity state
    has_prev_frame: bool,
    prev_t_center: f64,

    // Pitch control, smoothing & dry/wet crossfade state
    mode: EngineMode,
    target_semitones: i8,
    current_semitones: f64,
    preserve_formants: bool,
    wet_mix: f32,
    fade_step: f32,
    fading_to_bypass: bool,
}

impl PitchShifter {
    pub fn new(sample_rate: u32, channels: u16, config: PitchConfig) -> Self {
        let sr = sample_rate.max(8_000);
        let ch = (channels as usize).max(1);
        let min_semi = config.min_semitones.clamp(-12, -1);
        let max_semi = config.max_semitones.clamp(1, 12);
        let cfg = PitchConfig {
            min_semitones: min_semi,
            max_semitones: max_semi,
        };

        let (fft_size, hop_s) = if sr > 64_000 { (4096, 1024) } else { (2048, 512) };
        let half_n = fft_size / 2;
        let bins = half_n + 1;

        let alpha_min = semitones_to_ratio(min_semi as f64);
        let raw_lookahead = ((half_n as f64 + SINC_HALF as f64 + 8.0) / alpha_min
            + half_n as f64
            + 8.0)
            .ceil() as usize;
        let align = hop_s / 2;
        let lookahead_frames = raw_lookahead.div_ceil(align) * align;

        let input_cap = (lookahead_frames + fft_size + 4 * hop_s).next_power_of_two();
        let ola_cap = (fft_size * 4).next_power_of_two();

        let mut planner = RealFftPlanner::<f32>::new();
        let r2c = planner.plan_fft_forward(fft_size);
        let c2r = planner.plan_fft_inverse(fft_size);

        // Periodic Hann window: exact sum(w^2) = 1.5 at 4x overlap (hop_s = N/4).
        let window: Vec<f32> = (0..fft_size)
            .map(|n| 0.5 * (1.0 - (TAU * n as f32 / fft_size as f32).cos()))
            .collect();
        let ola_scale = 1.0 / (1.5 * fft_size as f32);

        let bin_freq: Vec<f32> = (0..bins).map(|k| TAU * k as f32 / fft_size as f32).collect();
        let groups = build_channel_groups(ch);
        let num_groups = groups.len();
        let crossfade_frames = ((sr as f64 * CROSSFADE_SECS).round() as usize).max(64);

        let fft_scratch_len = r2c.get_scratch_len();
        let ifft_scratch_len = c2r.get_scratch_len();

        Self {
            sample_rate: sr,
            channels: ch,
            config: cfg,
            fft_size,
            half_n,
            bins,
            hop_s,
            lookahead_frames,

            input_ring: vec![0.0; input_cap * ch],
            input_cap,
            input_mask: input_cap - 1,
            frames_written: 0,
            t_out: 0,

            ola_ring: vec![0.0; ola_cap * ch],
            ola_cap,
            ola_mask: ola_cap - 1,
            next_synth_s: 0,
            ola_zeroed_until: ola_cap as u64,
            s_read: 0.0,

            r2c,
            c2r,
            window,
            ola_scale,
            bin_freq,
            sinc_table: build_sinc_table(),
            groups,

            fft_in: vec![0.0; fft_size],
            fft_out: vec![Complex::new(0.0, 0.0); bins],
            fft_scratch: vec![Complex::new(0.0, 0.0); fft_scratch_len],
            ifft_scratch: vec![Complex::new(0.0, 0.0); ifft_scratch_len],
            mag: vec![vec![0.0; bins]; ch],
            phi: vec![vec![0.0; bins]; ch],
            prev_phi: vec![vec![0.0; bins]; ch],
            prev_psi: vec![vec![0.0; bins]; ch],
            psi: vec![vec![0.0; bins]; ch],
            combined_mag: vec![0.0; bins],
            prev_combined_mag: vec![vec![0.0; bins]; num_groups],
            flux_ema: vec![0.0; num_groups],
            transient_cooldown: vec![0; num_groups],
            peaks: Vec::with_capacity(bins / 2),
            bin_peak_owner: vec![0; bins],
            log_env_a: vec![0.0; bins],
            log_env_b: vec![0.0; bins],
            prefix_sum: vec![0.0; bins + 1],
            formant_gain: vec![1.0; bins],

            has_prev_frame: false,
            prev_t_center: 0.0,

            mode: EngineMode::Bypass,
            target_semitones: 0,
            current_semitones: 0.0,
            preserve_formants: true,
            wet_mix: 0.0,
            fade_step: 1.0 / crossfade_frames as f32,
            fading_to_bypass: false,
        }
    }

    #[inline]
    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    #[inline]
    pub fn channels(&self) -> usize {
        self.channels
    }

    /// Constant algorithmic lookahead in frames (`L`), independent of active pitch shift.
    #[inline]
    pub fn lookahead_frames(&self) -> usize {
        self.lookahead_frames
    }

    /// Synthesis hop size in frames (`512` @ <=64kHz, `1024` @ >64kHz).
    #[inline]
    pub fn hop_size(&self) -> usize {
        self.hop_s
    }

    /// Current logical output timeline frame index (`t_out`).
    #[inline]
    pub fn output_frames_emitted(&self) -> u64 {
        self.t_out
    }

    /// True while `semitones == 0` and engine is in zero-FFT bypass mode.
    #[inline]
    pub fn is_bypass(&self) -> bool {
        self.mode == EngineMode::Bypass
    }

    /// Update desired pitch shift in semitones (clamped to `config.min_semitones..=config.max_semitones`)
    /// and formant protection toggle. Safe to call on the real-time audio thread (zero allocation).
    pub fn set_params(&mut self, semitones: i8, preserve_formants: bool) {
        let clamped = semitones.clamp(self.config.min_semitones, self.config.max_semitones);
        self.preserve_formants = preserve_formants;
        if clamped == self.target_semitones {
            return;
        }
        self.target_semitones = clamped;
        match self.mode {
            EngineMode::Bypass => {
                if clamped != 0 {
                    self.start_staggered_warmup(clamped);
                }
            }
            EngineMode::Warmup { .. } => {
                if clamped == 0 {
                    self.mode = EngineMode::Bypass;
                    self.current_semitones = 0.0;
                    self.wet_mix = 0.0;
                    self.fading_to_bypass = false;
                } else {
                    // Restart warmup cleanly if user tapped again during the 21ms warmup window.
                    self.start_staggered_warmup(clamped);
                }
            }
            EngineMode::Active => {
                self.fading_to_bypass = clamped == 0;
            }
        }
    }

    /// Reset internal audio rings and phase state (used on construction and after `try_seek`).
    pub fn reset(&mut self) {
        self.input_ring.fill(0.0);
        self.frames_written = 0;
        self.t_out = 0;
        self.clear_ola_and_phase_state();
        self.mode = EngineMode::Bypass;
        self.current_semitones = self.target_semitones as f64;
        self.wet_mix = 0.0;
        self.fading_to_bypass = false;
    }

    /// Prime all 4 initial OLA frames right after filling the initial `L`-frame lookahead
    /// (called off the steady hot path, e.g. right after `new()` or `try_seek()`).
    pub fn prime_after_prefill(&mut self) {
        if self.target_semitones == 0 {
            self.mode = EngineMode::Bypass;
            self.current_semitones = 0.0;
            self.wet_mix = 0.0;
            self.fading_to_bypass = false;
            return;
        }
        self.clear_ola_and_phase_state();
        self.current_semitones = self.target_semitones as f64;
        let ratio = semitones_to_ratio(self.current_semitones);
        let s_start_read = (3 * self.hop_s + SINC_HALF) as f64;
        self.s_read = s_start_read;
        self.next_synth_s = 0;
        for m in 0..4usize {
            let s_start = (m * self.hop_s) as u64;
            let s_center = (s_start as f64) + (self.half_n as f64);
            let t_center = (self.t_out as f64) + (s_center - s_start_read) / ratio;
            self.synthesize_one_hop(s_start, t_center, ratio);
            self.next_synth_s = s_start + self.hop_s as u64;
        }
        self.mode = EngineMode::Active;
        self.wet_mix = 1.0;
        self.fading_to_bypass = false;
    }

    /// Push one interleaved input frame (`slice.len() == channels`) into the lookahead ring.
    /// Sanitizes non-finite (`NaN`/`±Inf`) or absurdly huge floats so corrupt decoder packets can
    /// never poison STFT phase state or hang the real-time audio callback.
    #[inline]
    pub fn push_input_frame(&mut self, frame: &[f32]) {
        debug_assert_eq!(frame.len(), self.channels);
        let slot = (self.frames_written as usize) & self.input_mask;
        let base = slot * self.channels;
        let dst = &mut self.input_ring[base..base + self.channels];
        for (d, &s) in dst.iter_mut().zip(frame.iter()) {
            *d = if s.is_finite() {
                s.clamp(-16.0, 16.0)
            } else {
                0.0
            };
        }
        self.frames_written += 1;
    }

    /// Push one silent zero-padded input frame (used while flushing EOF tail).
    #[inline]
    pub fn push_zero_frame(&mut self) {
        let slot = (self.frames_written as usize) & self.input_mask;
        let base = slot * self.channels;
        self.input_ring[base..base + self.channels].fill(0.0);
        self.frames_written += 1;
    }

    /// Produce exactly one interleaved output frame (`out.len() == channels`) for logical time `t_out`.
    /// Caller must ensure `frames_written >= t_out + lookahead_frames` (padding zeros past EOF).
    /// Strictly zero heap allocations, zero locks.
    pub fn process_frame(&mut self, out: &mut [f32]) {
        debug_assert_eq!(out.len(), self.channels);
        let t = self.t_out;

        // Read dry sample at exact logical timeline index `t`.
        let dry_slot = (t as usize) & self.input_mask;
        let dry_base = dry_slot * self.channels;

        match self.mode {
            EngineMode::Bypass => {
                out.copy_from_slice(&self.input_ring[dry_base..dry_base + self.channels]);
                self.t_out = t + 1;
                return;
            }
            EngineMode::Warmup {
                step,
                fade_start_t,
                start_t,
                target_ratio_bits,
                s_fade_start_bits,
            } => {
                let target_ratio = f64::from_bits(target_ratio_bits);
                let s_fade_start = f64::from_bits(s_fade_start_bits);
                let half_hop = (self.hop_s / 2) as u64;
                let trigger_t = match step {
                    0 => start_t,
                    1 => start_t + half_hop,
                    2 => start_t + self.hop_s as u64,
                    _ => fade_start_t,
                };

                if t >= trigger_t {
                    let s_start = (step as usize * self.hop_s) as u64;
                    let s_center = (s_start as f64) + (self.half_n as f64);
                    let t_center = (fade_start_t as f64) + (s_center - s_fade_start) / target_ratio;
                    self.synthesize_one_hop(s_start, t_center, target_ratio);
                    self.next_synth_s = s_start + self.hop_s as u64;

                    if step + 1 < 4 {
                        self.mode = EngineMode::Warmup {
                            step: step + 1,
                            fade_start_t,
                            start_t,
                            target_ratio_bits,
                            s_fade_start_bits,
                        };
                    } else {
                        // All 4 overlapping OLA frames ready & aligned to `fade_start_t`!
                        self.s_read = s_fade_start;
                        self.current_semitones = self.target_semitones as f64;
                        self.wet_mix = 0.0;
                        self.fading_to_bypass = false;
                        self.mode = EngineMode::Active;
                    }
                }

                // While still warming up, emit clean dry audio.
                if self.mode != EngineMode::Active {
                    out.copy_from_slice(&self.input_ring[dry_base..dry_base + self.channels]);
                    self.t_out = t + 1;
                    return;
                }
            }
            EngineMode::Active => {}
        }

        // Smooth semitone slew when changing directly between non-zero pitches (`+2 -> +3`).
        if !self.fading_to_bypass {
            let target = self.target_semitones as f64;
            let diff = target - self.current_semitones;
            if diff.abs() > 1e-6 {
                let max_step = SEMITONE_SLEW_PER_SEC / self.sample_rate as f64;
                if diff.abs() <= max_step {
                    self.current_semitones = target;
                } else {
                    self.current_semitones += diff.signum() * max_step;
                }
            }
        }
        let ratio = semitones_to_ratio(self.current_semitones);

        // Synthesize next STFT hop whenever resampler approaches finalized OLA boundary.
        while self.s_read + (SINC_HALF as f64) + 1.0 >= self.next_synth_s as f64 {
            let s_start = self.next_synth_s;
            let s_center = (s_start as f64) + (self.half_n as f64);
            // Exact drift-free anchor equation locking stretched timeline to logical timeline `t`!
            let t_center = (t as f64) + (s_center - self.s_read) / ratio;
            self.synthesize_one_hop(s_start, t_center, ratio);
            self.next_synth_s = s_start + self.hop_s as u64;
        }

        // Update dry/wet raised-cosine crossfade parameter.
        if self.fading_to_bypass {
            self.wet_mix = (self.wet_mix - self.fade_step).max(0.0);
        } else if self.wet_mix < 1.0 {
            self.wet_mix = (self.wet_mix + self.fade_step).min(1.0);
        }

        // Raised-cosine mix weight `w in [0, 1]`.
        let wet_w = if self.wet_mix <= 0.0 {
            0.0
        } else if self.wet_mix >= 1.0 {
            1.0
        } else {
            0.5 * (1.0 - (PI * self.wet_mix).cos())
        };
        let dry_w = 1.0 - wet_w;

        // 12-tap Blackman-Harris windowed-sinc polyphase resampling at `self.s_read`.
        let i0 = self.s_read.floor() as i64;
        let frac = (self.s_read - i0 as f64).clamp(0.0, 1.0);
        let phase_f = frac * SINC_PHASES as f64;
        let p0 = (phase_f.floor() as usize).min(SINC_PHASES - 1);
        let p_alpha = (phase_f - p0 as f64) as f32;
        let row0 = &self.sinc_table[p0];
        let row1 = &self.sinc_table[p0 + 1];

        let ch = self.channels;
        for sample in out.iter_mut() {
            *sample = 0.0;
        }
        for tap in 0..SINC_TAPS {
            let w = row0[tap] + (row1[tap] - row0[tap]) * p_alpha;
            let s_idx = i0 + (tap as i64) - (SINC_HALF as i64 - 1);
            if s_idx >= 0 {
                let slot = (s_idx as usize) & self.ola_mask;
                let base = slot * ch;
                for (c, out_s) in out.iter_mut().enumerate().take(ch) {
                    *out_s += self.ola_ring[base + c] * w;
                }
            }
        }

        // Combine dry & wet and apply gentle soft-clipper above 0.98.
        for (c, out_s) in out.iter_mut().enumerate().take(ch) {
            let dry = self.input_ring[dry_base + c];
            let mixed = dry * dry_w + *out_s * wet_w;
            *out_s = soft_clip(mixed);
        }

        // Advance stretched & logical timelines in exact lockstep.
        self.s_read += ratio;
        self.t_out = t + 1;

        if self.fading_to_bypass && self.wet_mix <= 0.0 {
            self.mode = EngineMode::Bypass;
            self.current_semitones = 0.0;
            self.fading_to_bypass = false;
        }
    }

    /// Convenience helper for offline / batch processing (returns exact `input.len()` samples).
    pub fn process_buffer(&mut self, interleaved_in: &[f32]) -> Vec<f32> {
        let ch = self.channels;
        let total_frames = interleaved_in.len() / ch;
        let mut out = vec![0.0_f32; total_frames * ch];
        if total_frames == 0 {
            return out;
        }
        self.reset();

        // Prefill constant `L`-frame lookahead.
        let mut read_cursor = 0usize;
        for _ in 0..self.lookahead_frames {
            if read_cursor < total_frames {
                self.push_input_frame(&interleaved_in[read_cursor * ch..(read_cursor + 1) * ch]);
                read_cursor += 1;
            } else {
                self.push_zero_frame();
            }
        }
        self.prime_after_prefill();

        for f in 0..total_frames {
            // Keep lookahead full (zero-pad once source reaches EOF).
            if read_cursor < total_frames {
                self.push_input_frame(&interleaved_in[read_cursor * ch..(read_cursor + 1) * ch]);
                read_cursor += 1;
            } else {
                self.push_zero_frame();
            }
            self.process_frame(&mut out[f * ch..(f + 1) * ch]);
        }
        out
    }

    fn clear_ola_and_phase_state(&mut self) {
        self.ola_ring.fill(0.0);
        self.next_synth_s = 0;
        self.ola_zeroed_until = self.ola_cap as u64;
        self.s_read = 0.0;
        self.has_prev_frame = false;
        self.prev_t_center = 0.0;
        for ch_vec in &mut self.prev_phi {
            ch_vec.fill(0.0);
        }
        for ch_vec in &mut self.prev_psi {
            ch_vec.fill(0.0);
        }
        for g_vec in &mut self.prev_combined_mag {
            g_vec.fill(0.0);
        }
        self.flux_ema.fill(0.0);
        self.transient_cooldown.fill(0);
    }

    fn start_staggered_warmup(&mut self, target_semitones: i8) {
        self.clear_ola_and_phase_state();
        let target_ratio = semitones_to_ratio(target_semitones as f64);
        let start_t = self.t_out;
        let fade_start_t = start_t + (2 * self.hop_s) as u64;
        let s_fade_start = (3 * self.hop_s + SINC_HALF) as f64;
        self.mode = EngineMode::Warmup {
            step: 0,
            fade_start_t,
            start_t,
            target_ratio_bits: target_ratio.to_bits(),
            s_fade_start_bits: s_fade_start.to_bits(),
        };
    }

    #[inline]
    fn read_input_sample(&self, logical_frame: i64, ch: usize) -> f32 {
        if logical_frame < 0 {
            return 0.0;
        }
        let u = logical_frame as u64;
        if u >= self.frames_written {
            return 0.0;
        }
        // Guard against requesting older than ring history capacity.
        if self.frames_written - u > self.input_cap as u64 {
            return 0.0;
        }
        let slot = (u as usize) & self.input_mask;
        self.input_ring[slot * self.channels + ch]
    }

    /// Execute one complete STFT analysis -> phase-locked modification -> formant/antialiasing ->
    /// IFFT -> WOLA overlap-add cycle at stretched offset `s_start` and exact fractional input center `t_center`.
    fn synthesize_one_hop(&mut self, s_start: u64, t_center: f64, ratio: f64) {
        let n = self.fft_size;
        let bins = self.bins;
        let ch_count = self.channels;
        let hop_s_f = self.hop_s as f32;

        // Zero any newly wrapped OLA slots ahead of `[s_start, s_start + N)`.
        let target_clear_end = s_start + n as u64;
        while self.ola_zeroed_until < target_clear_end {
            let slot = (self.ola_zeroed_until as usize) & self.ola_mask;
            let base = slot * ch_count;
            self.ola_ring[base..base + ch_count].fill(0.0);
            self.ola_zeroed_until += 1;
        }

        // Exact fractional analysis window start `t_start = t_center - N/2`.
        // Read at nearest integer `t0` and apply exact frequency-domain subsample shift `e^{+j 2πkδ/N}`!
        let t_start = t_center - self.half_n as f64;
        let t0 = t_start.round() as i64;
        let frac_delta = (t_start - t0 as f64) as f32;

        // True analysis hop from previous frame (used for instantaneous frequency extraction).
        let actual_ha = if self.has_prev_frame {
            let d = t_center - self.prev_t_center;
            if d > 1.0 {
                d as f32
            } else {
                (self.hop_s as f64 / ratio) as f32
            }
        } else {
            (self.hop_s as f64 / ratio) as f32
        };

        // 1. Forward Real FFT per channel -> magnitude + subsample-aligned analysis phase `phi[c][k]`.
        for c in 0..ch_count {
            for i in 0..n {
                self.fft_in[i] = self.read_input_sample(t0 + i as i64, c) * self.window[i];
            }
            let _ = self
                .r2c
                .process_with_scratch(&mut self.fft_in, &mut self.fft_out, &mut self.fft_scratch);

            let mag_c = &mut self.mag[c];
            let phi_c = &mut self.phi[c];
            for k in 0..bins {
                let z = self.fft_out[k];
                mag_c[k] = z.re.hypot(z.im);
                let raw_p = z.im.atan2(z.re);
                phi_c[k] = wrap_pi(raw_p + self.bin_freq[k] * frac_delta);
            }
        }

        // 2. Per-group (Stereo pair / Mono) Joint-Magnitude Peak Detection, Transient Reset,
        //    Laroche–Dolson Identity Phase Locking, and Formant Envelope Transfer.
        let num_groups = self.groups.len();
        let flux_k_lo = ((300.0 * n as f32) / self.sample_rate as f32).round() as usize;
        let flux_k_hi = (((12_000.0 * n as f32) / self.sample_rate as f32).round() as usize)
            .min(bins.saturating_sub(2))
            .max(flux_k_lo + 1);

        // Compute antialiasing lowpass cutoff when pitching up (`ratio > 1.0`).
        let aa_cut_bin = if ratio > 1.0001 {
            ((self.half_n as f64 / ratio) * 0.96).clamp(8.0, self.half_n as f64) as f32
        } else {
            (bins + 16) as f32
        };
        let aa_taper_start = (aa_cut_bin - 6.0).max(4.0);

        for g_idx in 0..num_groups {
            let group = self.groups[g_idx];

            // 2a. Combined magnitude `M[k] = |X_L[k]| + |X_R[k]|` (immune to anti-phase cancellation!).
            match group {
                ChannelGroup::Mono(c) => {
                    self.combined_mag.copy_from_slice(&self.mag[c]);
                }
                ChannelGroup::Stereo(c0, c1) => {
                    for k in 0..bins {
                        self.combined_mag[k] = self.mag[c0][k] + self.mag[c1][k];
                    }
                }
            }

            // 2b. Spectral-flux transient detection (prevents drum / plosive pre-echo).
            // Crucially normalize high-band positive flux against FULL-BAND magnitude sum so
            // deep bass / baritone fundamentals (<300Hz) never trigger false resets on HF sidelobes!
            let mut pos_diff_sum = 0.0_f32;
            let mut total_mag_sum = 0.0_f32;
            let prev_m = &mut self.prev_combined_mag[g_idx];
            for (k, &prev_val) in prev_m.iter().enumerate().take(bins).skip(1) {
                let m = self.combined_mag[k];
                total_mag_sum += m;
                if k >= flux_k_lo && k < flux_k_hi {
                    let d = m - prev_val;
                    if d > 0.0 {
                        pos_diff_sum += d;
                    }
                }
            }
            prev_m.copy_from_slice(&self.combined_mag);

            let flux = pos_diff_sum / (total_mag_sum + 1e-4);
            let ema = self.flux_ema[g_idx];
            let is_transient = self.has_prev_frame
                && self.transient_cooldown[g_idx] == 0
                && total_mag_sum > 1.0
                && flux > 0.30
                && flux > (ema * 2.2).max(0.24);
            self.flux_ema[g_idx] = 0.85 * ema + 0.15 * flux;
            if is_transient {
                self.transient_cooldown[g_idx] = 2;
            } else if self.transient_cooldown[g_idx] > 0 {
                self.transient_cooldown[g_idx] -= 1;
            }

            // 2c. Phase update: either exact analysis phase on frame 0 / transient,
            //     or Laroche–Dolson Identity Phase Locking around joint magnitude peaks.
            if !self.has_prev_frame || is_transient {
                match group {
                    ChannelGroup::Mono(c) => {
                        self.psi[c].copy_from_slice(&self.phi[c]);
                    }
                    ChannelGroup::Stereo(c0, c1) => {
                        self.psi[c0].copy_from_slice(&self.phi[c0]);
                        self.psi[c1].copy_from_slice(&self.phi[c1]);
                    }
                }
            } else {
                // Find local peaks: 3-point below 375Hz (bin 16 @ 48k/2048) to resolve bass harmonics,
                // 5-point above 375Hz to cleanly capture the full 4-bin Hann main lobe.
                self.peaks.clear();
                let low_split = ((375.0 * n as f32) / self.sample_rate as f32).round() as usize;
                let last_interior = bins.saturating_sub(2);
                for k in 1..=last_interior {
                    let m = self.combined_mag[k];
                    if m <= 1e-12 {
                        continue;
                    }
                    let is_peak = if k < low_split || k < 2 || k + 2 >= bins {
                        m >= self.combined_mag[k - 1] && m > self.combined_mag[k + 1]
                    } else {
                        m >= self.combined_mag[k - 2]
                            && m >= self.combined_mag[k - 1]
                            && m > self.combined_mag[k + 1]
                            && m >= self.combined_mag[k + 2]
                    };
                    if is_peak {
                        self.peaks.push(k);
                    }
                }

                if self.peaks.is_empty() {
                    // Pure silence / flat spectrum fallback: standard bin-by-bin phase advance.
                    match group {
                        ChannelGroup::Mono(c) => {
                            for k in 0..bins {
                                let expected = self.bin_freq[k] * actual_ha;
                                let dphi =
                                    wrap_pi(self.phi[c][k] - self.prev_phi[c][k] - expected);
                                let omega = self.bin_freq[k] + dphi / actual_ha;
                                self.psi[c][k] = wrap_pi(self.prev_psi[c][k] + omega * hop_s_f);
                            }
                        }
                        ChannelGroup::Stereo(c0, c1) => {
                            for c in [c0, c1] {
                                for k in 0..bins {
                                    let expected = self.bin_freq[k] * actual_ha;
                                    let dphi =
                                        wrap_pi(self.phi[c][k] - self.prev_phi[c][k] - expected);
                                    let omega = self.bin_freq[k] + dphi / actual_ha;
                                    self.psi[c][k] = wrap_pi(self.prev_psi[c][k] + omega * hop_s_f);
                                }
                            }
                        }
                    }
                } else {
                    // Partition bins into regions of influence separated by minimum-magnitude valleys.
                    let p_count = self.peaks.len();
                    let mut region_start = 0usize;
                    for i in 0..p_count {
                        let p = self.peaks[i];
                        let region_end = if i + 1 < p_count {
                            let next_p = self.peaks[i + 1];
                            let mut min_k = (p + next_p) / 2;
                            let mut min_v = f32::INFINITY;
                            for (k, &v) in self.combined_mag.iter().enumerate().take(next_p).skip(p + 1) {
                                if v < min_v {
                                    min_v = v;
                                    min_k = k;
                                }
                            }
                            min_k
                        } else {
                            bins - 1
                        };
                        self.bin_peak_owner[region_start..=region_end].fill(p);
                        region_start = region_end + 1;
                    }

                    // Advance synthesis phase at every peak, then lock surrounding region bins!
                    match group {
                        ChannelGroup::Mono(c) => {
                            for &p in &self.peaks {
                                let expected = self.bin_freq[p] * actual_ha;
                                let dphi =
                                    wrap_pi(self.phi[c][p] - self.prev_phi[c][p] - expected);
                                let omega = self.bin_freq[p] + dphi / actual_ha;
                                self.psi[c][p] = wrap_pi(self.prev_psi[c][p] + omega * hop_s_f);
                            }
                            for k in 1..self.half_n {
                                let p = self.bin_peak_owner[k];
                                self.psi[c][k] =
                                    wrap_pi(self.psi[c][p] + (self.phi[c][k] - self.phi[c][p]));
                            }
                            self.psi[c][0] = self.phi[c][0];
                            self.psi[c][self.half_n] = self.phi[c][self.half_n];
                        }
                        ChannelGroup::Stereo(c0, c1) => {
                            for &p in &self.peaks {
                                let expected = self.bin_freq[p] * actual_ha;
                                // Advance dominant channel's phase and lock inter-channel phase difference
                                // so stereo image width & mono compatibility never drift!
                                let (dom, sub) = if self.mag[c0][p] >= self.mag[c1][p] {
                                    (c0, c1)
                                } else {
                                    (c1, c0)
                                };
                                let dphi =
                                    wrap_pi(self.phi[dom][p] - self.prev_phi[dom][p] - expected);
                                let omega = self.bin_freq[p] + dphi / actual_ha;
                                let psi_dom = wrap_pi(self.prev_psi[dom][p] + omega * hop_s_f);
                                self.psi[dom][p] = psi_dom;
                                self.psi[sub][p] =
                                    wrap_pi(psi_dom + (self.phi[sub][p] - self.phi[dom][p]));
                            }
                            for k in 1..self.half_n {
                                let p = self.bin_peak_owner[k];
                                self.psi[c0][k] =
                                    wrap_pi(self.psi[c0][p] + (self.phi[c0][k] - self.phi[c0][p]));
                                self.psi[c1][k] =
                                    wrap_pi(self.psi[c1][p] + (self.phi[c1][k] - self.phi[c1][p]));
                            }
                            self.psi[c0][0] = self.phi[c0][0];
                            self.psi[c0][self.half_n] = self.phi[c0][self.half_n];
                            self.psi[c1][0] = self.phi[c1][0];
                            self.psi[c1][self.half_n] = self.phi[c1][self.half_n];
                        }
                    }
                }
            }

            // 2d. Optional Spectral-Envelope Formant Preservation (`G[k] = (E(k * ratio) / E(k))^0.75`).
            // Uses joint magnitude `combined_mag` so stereo balance is strictly preserved.
            if self.preserve_formants && (ratio - 1.0).abs() > 1e-3 {
                self.compute_formant_gain(ratio);
            } else {
                self.formant_gain.fill(1.0);
            }

            // 2e. Reconstruct complex spectrum per channel in group, apply formant gain & pitch-up
            //     STFT antialiasing lowpass, IFFT, synthesis Hann window, and overlap-add into `ola_ring`.
            let channels_in_group: [Option<usize>; 2] = match group {
                ChannelGroup::Mono(c) => [Some(c), None],
                ChannelGroup::Stereo(c0, c1) => [Some(c0), Some(c1)],
            };

            for opt_c in channels_in_group {
                let Some(c) = opt_c else { continue };
                for k in 0..bins {
                    let mut m = self.mag[c][k] * self.formant_gain[k];
                    // Smooth raised-cosine STFT antialiasing lowpass when pitching up (`ratio > 1`).
                    let kf = k as f32;
                    if kf >= aa_cut_bin {
                        m = 0.0;
                    } else if kf > aa_taper_start {
                        let t = (kf - aa_taper_start) / (aa_cut_bin - aa_taper_start);
                        m *= 0.5 * (1.0 + (PI * t).cos());
                    }

                    if k == 0 || k == self.half_n {
                        // `realfft` inverse transform requires purely real DC and Nyquist bins.
                        let sign = self.psi[c][k].cos();
                        self.fft_out[k] = Complex::new(m * sign, 0.0);
                    } else {
                        let (s_val, c_val) = self.psi[c][k].sin_cos();
                        self.fft_out[k] = Complex::new(m * c_val, m * s_val);
                    }
                }

                let _ = self.c2r.process_with_scratch(
                    &mut self.fft_out,
                    &mut self.fft_in,
                    &mut self.ifft_scratch,
                );

                let scale = self.ola_scale;
                for i in 0..n {
                    let s_pos = ((s_start as usize) + i) & self.ola_mask;
                    self.ola_ring[s_pos * ch_count + c] += self.fft_in[i] * self.window[i] * scale;
                }
            }
        }

        // 3. Commit analysis/synthesis phases for the next hop.
        for c in 0..ch_count {
            self.prev_phi[c].copy_from_slice(&self.phi[c]);
            self.prev_psi[c].copy_from_slice(&self.psi[c]);
        }
        self.has_prev_frame = true;
        self.prev_t_center = t_center;
    }

    /// Compute smooth vocal-tract formant preservation gain `G[k] = (E(k * ratio) / E(k))^0.75`
    /// in O(N) time using two passes of prefix-sum boxcar smoothing (exact triangular liftering)
    /// over `ln(M[k] + eps)`, tapered softly outside 180Hz..6500Hz so sub-bass & air stay clean.
    fn compute_formant_gain(&mut self, ratio: f64) {
        let bins = self.bins;
        let hz_per_bin = self.sample_rate as f32 / self.fft_size as f32;
        // ~210 Hz half-width per boxcar pass (~420 Hz triangular window smooths harmonic partials
        // while keeping vocal formants crisp).
        let radius = ((210.0 / hz_per_bin).round() as usize).clamp(4, 24);

        for k in 0..bins {
            self.log_env_a[k] = (self.combined_mag[k] + 1e-6).ln();
        }
        smooth_boxcar(&self.log_env_a, &mut self.log_env_b, &mut self.prefix_sum, radius);
        smooth_boxcar(&self.log_env_b, &mut self.log_env_a, &mut self.prefix_sum, radius);

        let max_k_f = (bins - 1) as f32;
        let r_f = ratio as f32;
        for k in 0..bins {
            let freq = k as f32 * hz_per_bin;
            // Gentle vocal-band blend weight: 0 below 140Hz, ramps to 1 at 260Hz, fades above 6kHz..9kHz.
            let band_w = if freq <= 140.0 || freq >= 9_000.0 {
                0.0
            } else if freq < 260.0 {
                (freq - 140.0) / 120.0
            } else if freq > 6_000.0 {
                (9_000.0 - freq) / 3_000.0
            } else {
                1.0
            };
            if band_w <= 0.0 {
                self.formant_gain[k] = 1.0;
                continue;
            }
            let target_kf = (k as f32 * r_f).clamp(0.0, max_k_f);
            let k0 = target_kf.floor() as usize;
            let k1 = (k0 + 1).min(bins - 1);
            let frac = target_kf - k0 as f32;
            let env_target = self.log_env_a[k0] + (self.log_env_a[k1] - self.log_env_a[k0]) * frac;
            let env_src = self.log_env_a[k];
            // Soft formant exponent 0.72 keeps full stereo mixes natural without hollow ringing.
            let log_gain = ((env_target - env_src) * 0.72 * band_w).clamp(-0.75, 0.75);
            self.formant_gain[k] = log_gain.exp();
        }
    }
}

/// O(N) edge-clamped boxcar moving average using a reusable prefix-sum buffer.
fn smooth_boxcar(src: &[f32], dst: &mut [f32], prefix: &mut [f32], radius: usize) {
    let len = src.len();
    prefix[0] = 0.0;
    for i in 0..len {
        prefix[i + 1] = prefix[i] + src[i];
    }
    for (i, slot) in dst.iter_mut().enumerate().take(len) {
        let lo = i.saturating_sub(radius);
        let hi = (i + radius + 1).min(len);
        *slot = (prefix[hi] - prefix[lo]) / (hi - lo) as f32;
    }
}
