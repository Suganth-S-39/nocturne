//! A small radix-2 FFT for auto-sync's feature extraction. It transforms two
//! real signals at once (packed as the real and imaginary parts of one
//! complex signal), which is all features.rs needs: the mid and side
//! channels of each 2048-sample window.

use std::f32::consts::PI;

pub struct Fft {
    n: usize,
    cos: Vec<f32>,
    sin: Vec<f32>,
    reversed: Vec<usize>,
}

impl Fft {
    /// `n` must be a power of two.
    pub fn new(n: usize) -> Self {
        assert!(
            n.is_power_of_two() && n >= 2,
            "FFT size must be a power of two"
        );
        let bits = n.trailing_zeros();
        let reversed = (0..n)
            .map(|i| i.reverse_bits() >> (usize::BITS - bits))
            .collect();
        let (cos, sin) = (0..n / 2)
            .map(|k| {
                let angle = -2.0 * PI * k as f32 / n as f32;
                (angle.cos(), angle.sin())
            })
            .unzip();
        Self {
            n,
            cos,
            sin,
            reversed,
        }
    }

    /// In-place forward transform of (re, im).
    pub fn transform(&self, re: &mut [f32], im: &mut [f32]) {
        let n = self.n;
        assert!(re.len() == n && im.len() == n);
        for (i, &j) in self.reversed.iter().enumerate() {
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut size = 2;
        while size <= n {
            let half = size / 2;
            let step = n / size;
            for start in (0..n).step_by(size) {
                for k in 0..half {
                    let (wr, wi) = (self.cos[k * step], self.sin[k * step]);
                    let (a, b) = (start + k, start + k + half);
                    let tr = wr * re[b] - wi * im[b];
                    let ti = wr * im[b] + wi * re[b];
                    re[b] = re[a] - tr;
                    im[b] = im[a] - ti;
                    re[a] += tr;
                    im[a] += ti;
                }
            }
            size *= 2;
        }
    }

    /// Spectra of two real signals `x` and `y` (each `n` long), bins 0..n/2.
    /// Returns (x_re, x_im, y_re, y_im).
    pub fn two_real(&self, x: &[f32], y: &[f32]) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let n = self.n;
        let mut re = x.to_vec();
        let mut im = y.to_vec();
        self.transform(&mut re, &mut im);
        let half = n / 2 + 1;
        let (mut xr, mut xi, mut yr, mut yi) = (
            vec![0.0; half],
            vec![0.0; half],
            vec![0.0; half],
            vec![0.0; half],
        );
        for k in 0..half {
            let m = (n - k) % n;
            // X = (Z[k] + conj Z[n-k]) / 2,  Y = (Z[k] - conj Z[n-k]) / 2i
            xr[k] = (re[k] + re[m]) / 2.0;
            xi[k] = (im[k] - im[m]) / 2.0;
            yr[k] = (im[k] + im[m]) / 2.0;
            yi[k] = (re[m] - re[k]) / 2.0;
        }
        (xr, xi, yr, yi)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn naive_dft(x: &[f32]) -> (Vec<f32>, Vec<f32>) {
        let n = x.len();
        (0..n)
            .map(|k| {
                x.iter().enumerate().fold((0.0, 0.0), |(r, i), (t, &v)| {
                    let a = -2.0 * PI * (k * t) as f32 / n as f32;
                    (r + v * a.cos(), i + v * a.sin())
                })
            })
            .unzip()
    }

    #[test]
    fn matches_a_naive_dft() {
        let n = 32;
        let x: Vec<f32> = (0..n).map(|i| ((i * 7 % 11) as f32 - 5.0) / 3.0).collect();
        let (er, ei) = naive_dft(&x);
        let mut re = x.clone();
        let mut im = vec![0.0; n];
        Fft::new(n).transform(&mut re, &mut im);
        for k in 0..n {
            assert!((re[k] - er[k]).abs() < 1e-3, "re[{k}]");
            assert!((im[k] - ei[k]).abs() < 1e-3, "im[{k}]");
        }
    }

    #[test]
    fn separates_two_real_signals() {
        let n = 64;
        let x: Vec<f32> = (0..n).map(|i| (i as f32 * 0.3).sin()).collect();
        let y: Vec<f32> = (0..n).map(|i| ((i * 5 % 13) as f32) / 13.0).collect();
        let (xr, xi, yr, yi) = Fft::new(n).two_real(&x, &y);
        let (exr, exi) = naive_dft(&x);
        let (eyr, eyi) = naive_dft(&y);
        for k in 0..=n / 2 {
            assert!((xr[k] - exr[k]).abs() < 1e-3 && (xi[k] - exi[k]).abs() < 1e-3);
            assert!((yr[k] - eyr[k]).abs() < 1e-3 && (yi[k] - eyi[k]).abs() < 1e-3);
        }
    }
}
