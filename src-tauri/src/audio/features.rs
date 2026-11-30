//! Turns captured audio into the signal auto-sync aligns with the lyrics, 100
//! times a second. Lead vocals are almost always mixed in the centre, so each
//! 10 ms step measures, in the voice's frequency range (250–3500 Hz):
//!
//! - `mid`: energy of the centre (L+R)/2, where the voice is;
//! - `side`: energy of the sides (L−R)/2, where wide instruments are;
//! - `flux`: how much the centre's spectrum just rose (sung syllables and
//!   other attacks start there).
//!
//! The frontend (src/sync/align.ts) does the rest. Pure, so it's tested.

use super::fft::Fft;

/// Window length: ~43 ms at 48 kHz.
pub const WINDOW: usize = 2048;
/// Steps per second.
pub const RATE_HZ: u32 = 100;
const BAND_HZ: (f32, f32) = (250.0, 3500.0);

/// One step: its time (window centre, Unix ms) and the three measures.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Feature {
    pub t: f64,
    pub mid: f32,
    pub side: f32,
    pub flux: f32,
}

pub struct Analyzer {
    sample_rate: u32,
    hop: usize,
    fft: Fft,
    window: Vec<f32>,
    band: (usize, usize),
    mid: Vec<f32>,
    side: Vec<f32>,
    /// Ring position and how many samples have been seen (up to WINDOW).
    head: usize,
    filled: usize,
    since_hop: usize,
    previous: Vec<f32>,
}

impl Analyzer {
    pub fn new(sample_rate: u32) -> Self {
        let hop = (sample_rate / RATE_HZ).max(1) as usize;
        let bin =
            |hz: f32| ((hz * WINDOW as f32 / sample_rate as f32).round() as usize).min(WINDOW / 2);
        let band = (bin(BAND_HZ.0).max(1), bin(BAND_HZ.1));
        let window = (0..WINDOW)
            .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / WINDOW as f32).cos())
            .collect();
        Self {
            sample_rate,
            hop,
            fft: Fft::new(WINDOW),
            window,
            band,
            mid: vec![0.0; WINDOW],
            side: vec![0.0; WINDOW],
            head: 0,
            filled: 0,
            since_hop: 0,
            previous: vec![0.0; band.1 - band.0 + 1],
        }
    }

    /// Takes interleaved stereo samples whose first frame played at
    /// `first_unix_ms`, and appends a feature for every completed step.
    pub fn push(&mut self, stereo: &[f32], first_unix_ms: f64, out: &mut Vec<Feature>) {
        let ms_per_sample = 1000.0 / self.sample_rate as f64;
        let centre_ms = WINDOW as f64 / 2.0 * ms_per_sample;
        for (i, frame) in stereo.as_chunks::<2>().0.iter().enumerate() {
            let (l, r) = (frame[0], frame[1]);
            self.mid[self.head] = (l + r) * 0.5;
            self.side[self.head] = (l - r) * 0.5;
            self.head = (self.head + 1) % WINDOW;
            self.filled = (self.filled + 1).min(WINDOW);
            self.since_hop += 1;
            if self.since_hop >= self.hop && self.filled == WINDOW {
                self.since_hop = 0;
                let t = first_unix_ms + (i as f64 + 1.0) * ms_per_sample - centre_ms;
                out.push(self.measure(t));
            }
        }
    }

    fn measure(&mut self, t: f64) -> Feature {
        // Unroll the ring into time order and window it.
        let (mut mid, mut side) = (vec![0.0; WINDOW], vec![0.0; WINDOW]);
        for i in 0..WINDOW {
            let j = (self.head + i) % WINDOW;
            mid[i] = self.mid[j] * self.window[i];
            side[i] = self.side[j] * self.window[i];
        }
        let (mr, mi, sr, si) = self.fft.two_real(&mid, &side);
        // A full-scale sine reads ~1 after this scaling (Hann sums to N/2).
        let scale = 4.0 / WINDOW as f32;
        let (mut mid_energy, mut side_energy, mut flux) = (0.0, 0.0, 0.0);
        for (slot, k) in (self.band.0..=self.band.1).enumerate() {
            let m = (mr[k] * mr[k] + mi[k] * mi[k]).sqrt() * scale;
            let s = (sr[k] * sr[k] + si[k] * si[k]).sqrt() * scale;
            mid_energy += m * m;
            side_energy += s * s;
            let level = (1.0 + 1000.0 * m).ln();
            flux += (level - self.previous[slot]).max(0.0);
            self.previous[slot] = level;
        }
        Feature {
            t,
            mid: mid_energy,
            side: side_energy,
            flux,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 48_000;

    fn tone(hz: f32, seconds: f32, left: f32, right: f32) -> Vec<f32> {
        let n = (SR as f32 * seconds) as usize;
        (0..n)
            .flat_map(|i| {
                let v = (2.0 * std::f32::consts::PI * hz * i as f32 / SR as f32).sin() * 0.5;
                [v * left, v * right]
            })
            .collect()
    }

    #[test]
    fn steps_100_times_a_second_with_window_centre_times() {
        let mut analyzer = Analyzer::new(SR);
        let mut out = Vec::new();
        analyzer.push(&tone(440.0, 1.0, 1.0, 1.0), 10_000.0, &mut out);
        // The first full window ends 2048 samples in; then one step per 480.
        assert!((out.len() as i32 - 96).abs() <= 1, "{} steps", out.len());
        let step = out[1].t - out[0].t;
        assert!((step - 10.0).abs() < 1e-6);
        assert!(out[0].t > 10_000.0 && out[0].t < 10_030.0);
    }

    #[test]
    fn centred_voice_band_sound_is_mid_and_wide_sound_is_side() {
        let mut analyzer = Analyzer::new(SR);
        let mut centre = Vec::new();
        analyzer.push(&tone(1000.0, 0.3, 1.0, 1.0), 0.0, &mut centre);
        let last = centre.last().unwrap();
        assert!(last.mid > 0.01 && last.side < last.mid * 1e-4);

        let mut analyzer = Analyzer::new(SR);
        let mut wide = Vec::new();
        analyzer.push(&tone(1000.0, 0.3, 1.0, -1.0), 0.0, &mut wide);
        let last = wide.last().unwrap();
        assert!(last.side > 0.01 && last.mid < last.side * 1e-4);
    }

    #[test]
    fn ignores_sound_outside_the_voice_band() {
        let mut analyzer = Analyzer::new(SR);
        let mut out = Vec::new();
        analyzer.push(&tone(60.0, 0.3, 1.0, 1.0), 0.0, &mut out);
        assert!(out.last().unwrap().mid < 1e-3);
    }

    #[test]
    fn flux_rises_when_a_sound_starts() {
        let mut analyzer = Analyzer::new(SR);
        let mut out = Vec::new();
        let mut audio = vec![0.0; (SR as usize / 2) * 2];
        audio.extend(tone(800.0, 0.5, 1.0, 1.0));
        analyzer.push(&audio, 0.0, &mut out);
        let before = out
            .iter()
            .filter(|f| f.t < 400.0)
            .map(|f| f.flux)
            .fold(0.0, f32::max);
        let onset = out
            .iter()
            .filter(|f| (480.0..560.0).contains(&f.t))
            .map(|f| f.flux)
            .fold(0.0, f32::max);
        assert!(
            before < 0.01 && onset > 1.0,
            "before {before}, onset {onset}"
        );
    }
}
