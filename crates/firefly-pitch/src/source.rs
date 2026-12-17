use crate::stft::{PitchConfig, PitchShifter};
use rodio::source::SeekError;
use rodio::Source;
use std::sync::atomic::{AtomicBool, AtomicI8, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Lock-free atomic handle shared between the audio engine control thread and `PitchShiftSource`.
/// Updating pitch or formant preservation never locks and never allocates.
#[derive(Debug)]
pub struct PitchControl {
    semitones: AtomicI8,
    preserve_formants: AtomicBool,
    min_semitones: i8,
    max_semitones: i8,
}

impl PitchControl {
    pub fn new(initial_semitones: i8, preserve_formants: bool) -> Self {
        Self::with_config(initial_semitones, preserve_formants, PitchConfig::default())
    }

    pub fn with_config(initial_semitones: i8, preserve_formants: bool, config: PitchConfig) -> Self {
        let min_s = config.min_semitones.clamp(-12, -1);
        let max_s = config.max_semitones.clamp(1, 12);
        Self {
            semitones: AtomicI8::new(initial_semitones.clamp(min_s, max_s)),
            preserve_formants: AtomicBool::new(preserve_formants),
            min_semitones: min_s,
            max_semitones: max_s,
        }
    }

    #[inline]
    pub fn set_semitones(&self, semitones: i8) -> i8 {
        let clamped = semitones.clamp(self.min_semitones, self.max_semitones);
        self.semitones.store(clamped, Ordering::Release);
        clamped
    }

    #[inline]
    pub fn semitones(&self) -> i8 {
        self.semitones.load(Ordering::Acquire)
    }

    #[inline]
    pub fn set_preserve_formants(&self, preserve: bool) {
        self.preserve_formants.store(preserve, Ordering::Release);
    }

    #[inline]
    pub fn preserve_formants(&self) -> bool {
        self.preserve_formants.load(Ordering::Acquire)
    }

    #[inline]
    pub fn config(&self) -> PitchConfig {
        PitchConfig {
            min_semitones: self.min_semitones,
            max_semitones: self.max_semitones,
        }
    }
}

/// Rodio `Source<Item = f32>` wrapper providing real-time duration-preserving pitch shift.
///
/// Guarantees:
/// - **Strict 1:1 logical sample count**: emits the exact same number of samples as `inner`.
/// - **Zero heap allocation in `next()`**: all buffers are pre-allocated at construction.
/// - **`current_frame_len()` always returns a strict non-zero multiple of `channels`** (never `None`),
///   preventing channel misalignment inside Rodio's mixer / resampler.
/// - **`0 Key` zero-FFT bypass**: zero FFT cost while `semitones == 0`, with constant-`L` lookahead
///   and 2-hop staggered warmup + 25ms raised-cosine crossfade when toggling `0 <-> ±N`.
pub struct PitchShiftSource<S> {
    inner: S,
    control: Arc<PitchControl>,
    shifter: PitchShifter,
    channels: u16,
    ch_usize: usize,
    sample_rate: u32,
    block_frames: usize,

    // Pre-allocated single-frame scratch buffers (zero allocation in `next()`)
    in_frame: Vec<f32>,
    out_frame: Vec<f32>,
    out_ch_cursor: usize,
    frame_ready: bool,

    // EOF & exact 1:1 sample count tracking
    inner_frames_read: u64,
    inner_eof: bool,
    total_input_frames: Option<u64>,
}

impl<S: Source<Item = f32>> PitchShiftSource<S> {
    pub fn new(inner: S, control: Arc<PitchControl>) -> Self {
        let sample_rate = inner.sample_rate().max(8_000);
        let channels = inner.channels().max(1);
        let ch_usize = channels as usize;
        let config = control.config();
        let mut shifter = PitchShifter::new(sample_rate, channels, config);
        shifter.set_params(control.semitones(), control.preserve_formants());
        let block_frames = shifter.hop_size();

        let mut src = Self {
            inner,
            control,
            shifter,
            channels,
            ch_usize,
            sample_rate,
            block_frames,
            in_frame: vec![0.0; ch_usize],
            out_frame: vec![0.0; ch_usize],
            out_ch_cursor: ch_usize,
            frame_ready: false,
            inner_frames_read: 0,
            inner_eof: false,
            total_input_frames: None,
        };
        src.prefill_and_prime();
        src
    }

    #[inline]
    pub fn lookahead_frames(&self) -> usize {
        self.shifter.lookahead_frames()
    }

    /// Pull one full interleaved frame from `inner` into `self.in_frame`.
    /// Returns `false` if `inner` has reached EOF before completing a frame.
    fn pull_one_inner_frame(&mut self) -> bool {
        if self.inner_eof {
            return false;
        }
        let mut got_any = false;
        for c in 0..self.ch_usize {
            match self.inner.next() {
                Some(s) => {
                    self.in_frame[c] = s;
                    got_any = true;
                }
                None => {
                    self.inner_eof = true;
                    if got_any {
                        // Pad partial trailing frame with zeros and record final frame.
                        for rem in c..self.ch_usize {
                            self.in_frame[rem] = 0.0;
                        }
                        self.inner_frames_read += 1;
                        self.total_input_frames = Some(self.inner_frames_read);
                        return true;
                    }
                    self.total_input_frames = Some(self.inner_frames_read);
                    return false;
                }
            }
        }
        self.inner_frames_read += 1;
        true
    }

    fn prefill_and_prime(&mut self) {
        self.shifter.reset();
        self.shifter
            .set_params(self.control.semitones(), self.control.preserve_formants());
        self.inner_frames_read = 0;
        self.inner_eof = false;
        self.total_input_frames = None;
        self.out_ch_cursor = self.ch_usize;
        self.frame_ready = false;

        let lookahead = self.shifter.lookahead_frames();
        for _ in 0..lookahead {
            if self.pull_one_inner_frame() {
                self.shifter.push_input_frame(&self.in_frame);
            } else {
                self.shifter.push_zero_frame();
            }
        }
        self.shifter.prime_after_prefill();
    }
}

impl<S: Source<Item = f32>> Iterator for PitchShiftSource<S> {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        if self.frame_ready && self.out_ch_cursor < self.ch_usize {
            let s = self.out_frame[self.out_ch_cursor];
            self.out_ch_cursor += 1;
            return Some(s);
        }

        // Stop at exact 1:1 input frame count once EOF is reached.
        if let Some(total) = self.total_input_frames {
            if self.shifter.output_frames_emitted() >= total {
                return None;
            }
        }

        // Poll lock-free atomic pitch control once per frame.
        let semi = self.control.semitones();
        let formants = self.control.preserve_formants();
        self.shifter.set_params(semi, formants);

        // Keep lookahead ring filled ahead of `t_out`.
        if self.pull_one_inner_frame() {
            self.shifter.push_input_frame(&self.in_frame);
        } else {
            self.shifter.push_zero_frame();
        }

        // Check again in case the source had 0 frames total.
        if let Some(total) = self.total_input_frames {
            if self.shifter.output_frames_emitted() >= total {
                return None;
            }
        }

        self.shifter.process_frame(&mut self.out_frame);
        self.frame_ready = true;
        self.out_ch_cursor = 1;
        Some(self.out_frame[0])
    }
}

impl<S: Source<Item = f32>> Source for PitchShiftSource<S> {
    #[inline]
    fn current_frame_len(&self) -> Option<usize> {
        // Always return a strict non-zero integer multiple of `channels` (never `None`) so Rodio
        // stays strictly frame-aligned across 1ch / 2ch / 5.1ch streams.
        let frames = if let Some(total) = self.total_input_frames {
            let rem = total.saturating_sub(self.shifter.output_frames_emitted()) as usize;
            rem.clamp(1, self.block_frames)
        } else {
            self.block_frames
        };
        Some(frames * self.ch_usize)
    }

    #[inline]
    fn channels(&self) -> u16 {
        self.channels
    }

    #[inline]
    fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    #[inline]
    fn total_duration(&self) -> Option<Duration> {
        // Pitch shift strictly preserves duration 1:1.
        self.inner.total_duration()
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.inner.try_seek(pos)?;
        self.prefill_and_prime();
        Ok(())
    }
}
