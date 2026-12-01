//! Picks the stage's colours from an album cover (PROMPT.md §11.4).
//!
//! The cover is cut to a square (bars around a video still removed) and its
//! colours are grouped with k-means (k = 6) in OKLab, a colour space where
//! equal distances look equally different. From the groups come four
//! background tones and the lyric colour:
//! - `deep`: the darkest group that has some colour;
//! - `base`: the biggest body colour;
//! - `mid`: the next biggest colour, if the cover has a second one;
//! - `glow`: the most vivid group that's bright enough to glow;
//! - `text`: near-white, faintly tinted with the body's hue.
//!
//! Each tone keeps its hue and (capped) colourfulness but takes the lightness
//! the styles' own palettes have (just under their medians, D-011), so any
//! cover gives a dark, moody stage. Contrast safety: the lyrics must reach
//! 4.5:1 against the background's average, else the background darkens until
//! they do; and the "Album art" background's dimming is worked out here too.
//!
//! Pure functions; `cover.rs` does the Windows side.

/// An sRGB colour, 8 bits per channel.
pub type Rgb8 = [u8; 3];

/// A colour in OKLab: lightness `l` (0 black … 1 white) and the green–red
/// (`a`) and blue–yellow (`b`) axes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lab {
    pub l: f32,
    pub a: f32,
    pub b: f32,
}

impl Lab {
    pub fn chroma(self) -> f32 {
        self.a.hypot(self.b)
    }

    /// Hue angle in radians.
    pub fn hue(self) -> f32 {
        self.b.atan2(self.a)
    }

    fn distance2(self, other: Lab) -> f32 {
        let (dl, da, db) = (self.l - other.l, self.a - other.a, self.b - other.b);
        dl * dl + da * da + db * db
    }
}

/// The stage's colours picked from one cover.
#[derive(Clone, Debug, PartialEq)]
pub struct Picked {
    pub deep: Rgb8,
    pub base: Rgb8,
    pub mid: Rgb8,
    pub glow: Rgb8,
    /// The lyrics' colour.
    pub text: Rgb8,
    /// For the "Album art" background: the factor (in linear light) that
    /// dims the cover enough for the lyrics.
    pub art_dim: f32,
}

/// Where a tone lands: its OKLab lightness and the most chroma it may keep.
struct Role {
    l: f32,
    max_chroma: f32,
}

// The styles' palettes have medians deep 0.23, base 0.41, mid 0.58 and
// glow 0.72 (chroma 0.05, 0.10, 0.12, 0.13); album tones sit a little darker,
// for contrast to spare whatever the cover.
const DEEP: Role = Role {
    l: 0.22,
    max_chroma: 0.07,
};
const BASE: Role = Role {
    l: 0.39,
    max_chroma: 0.11,
};
const MID: Role = Role {
    l: 0.53,
    max_chroma: 0.13,
};
const GLOW: Role = Role {
    l: 0.69,
    max_chroma: 0.16,
};
const TEXT: Role = Role {
    l: 0.96,
    max_chroma: 0.012,
};

/// Lyrics against the background's average (WCAG's normal-text minimum).
pub const MIN_CONTRAST: f32 = 4.5;
/// Roughly how much of the stage each tone covers: deep, base, mid, glow.
const COVERAGE: [f32; 4] = [0.25, 0.40, 0.25, 0.10];
/// The "Album art" background after dimming, as relative luminance: on
/// average, and for its brightest tenth. White lyrics keep ~5:1 against the
/// average (the 4.5:1 rule) and ~2.5:1 on the brightest patches, where their
/// soft shadows help. (First 0.06 and 0.18: you found the cover too faint.)
pub const ART_AVERAGE: f32 = 0.13;
pub const ART_BRIGHT: f32 = 0.33;

/// k-means: groups, and rounds at most.
const K: usize = 6;
const ROUNDS: usize = 20;

/// Picks the colours; `None` for an empty picture.
pub fn pick(pixels: &[Rgb8]) -> Option<Picked> {
    let points: Vec<Lab> = pixels.iter().map(|&p| srgb8_to_oklab(p)).collect();
    let groups = group(&points);

    // The body: the biggest group, with near-black and near-white (borders,
    // plain backgrounds) counting for less, and a little preference for colour.
    let body = best(&groups, |g| {
        let plain = if (0.15..=0.93).contains(&g.centre.l) {
            1.0
        } else {
            0.35
        };
        g.weight * plain * (1.0 + 3.0 * g.centre.chroma())
    })?;
    // The glow: the most vivid group that's bright enough to glow.
    let glow = best_where(
        &groups,
        |g| g.centre.l >= 0.4,
        |g| g.centre.chroma() * (0.25 + g.weight.sqrt()),
    )
    .unwrap_or(body);
    // Deep: the darkest group with some colour, else the darkest.
    let deep = best_where(&groups, |g| g.centre.chroma() >= 0.03, |g| -g.centre.l)
        .or_else(|| best(&groups, |g| -g.centre.l))?;
    // Mid: a second colour of the cover's own, if it has one.
    let mid = best_where(
        &groups,
        |g| {
            !std::ptr::eq(g, body)
                && !std::ptr::eq(g, glow)
                && g.weight >= 0.08
                && (0.2..=0.9).contains(&g.centre.l)
                && g.centre.chroma() >= 0.03
        },
        |g| g.weight,
    )
    .unwrap_or(body);

    let mut stops = [
        place(deep.centre, &DEEP),
        place(body.centre, &BASE),
        place(mid.centre, &MID),
        place(glow.centre, &GLOW),
    ];
    let text = place(body.centre, &TEXT);

    // Contrast safety: darken the background until the lyrics stand out.
    let text_y = luminance(oklab_to_linear(text));
    for _ in 0..30 {
        if contrast(text_y, background_luminance(&stops)) >= MIN_CONTRAST {
            break;
        }
        for stop in &mut stops {
            *stop = fit_gamut(stop.l * 0.95, stop.chroma(), stop.hue());
        }
    }

    let [deep, base, mid, glow] = stops.map(oklab_to_srgb8);
    Some(Picked {
        deep,
        base,
        mid,
        glow,
        text: oklab_to_srgb8(text),
        art_dim: art_dim(pixels),
    })
}

/// Lyrics' contrast against the background's average (for tests and checks).
pub fn lyrics_contrast(picked: &Picked) -> f32 {
    let stops = [picked.deep, picked.base, picked.mid, picked.glow].map(srgb8_to_oklab);
    contrast(
        luminance(srgb8_to_linear(picked.text)),
        background_luminance(&stops),
    )
}

/// The factor that brings the cover's average down to [`ART_AVERAGE`] and its
/// brightest tenth down to [`ART_BRIGHT`]; covers already that dark stay as
/// they are.
pub fn art_dim(pixels: &[Rgb8]) -> f32 {
    if pixels.is_empty() {
        return 1.0;
    }
    let mut lum: Vec<f32> = pixels
        .iter()
        .map(|&p| luminance(srgb8_to_linear(p)))
        .collect();
    let mean = lum.iter().sum::<f32>() / lum.len() as f32;
    lum.sort_by(f32::total_cmp);
    let bright = lum[lum.len() * 9 / 10];
    (ART_AVERAGE / mean.max(1e-4))
        .min(ART_BRIGHT / bright.max(1e-4))
        .min(1.0)
}

/// The cover as a `size`×`size` square: near-black bars around a video still
/// are cut off first (up to a quarter from each side), then the middle square
/// is averaged down. Empty if `rgba` is too short for the size given.
pub fn square(width: usize, height: usize, rgba: &[u8], size: usize) -> Vec<Rgb8> {
    if width == 0 || height == 0 || size == 0 || rgba.len() < width * height * 4 {
        return Vec::new();
    }
    let px = |x: usize, y: usize| {
        let i = (y * width + x) * 4;
        [rgba[i], rgba[i + 1], rgba[i + 2]]
    };
    let dark = |p: Rgb8| p.iter().all(|&c| c <= 24);
    let row_is_bar = |y: usize| (0..width).all(|x| dark(px(x, y)));
    let column_is_bar = |x: usize| (0..height).all(|y| dark(px(x, y)));

    let (mut top, mut bottom) = (0, height);
    while top < height / 4 && row_is_bar(top) {
        top += 1;
    }
    while bottom > height - height / 4 && bottom > top + 1 && row_is_bar(bottom - 1) {
        bottom -= 1;
    }
    let (mut left, mut right) = (0, width);
    while left < width / 4 && column_is_bar(left) {
        left += 1;
    }
    while right > width - width / 4 && right > left + 1 && column_is_bar(right - 1) {
        right -= 1;
    }

    let side = (right - left).min(bottom - top);
    let x0 = left + (right - left - side) / 2;
    let y0 = top + (bottom - top - side) / 2;
    let span = |cell: usize| {
        let from = cell * side / size;
        let to = ((cell + 1) * side / size).max(from + 1).min(side);
        from..to
    };
    let mut out = Vec::with_capacity(size * size);
    for oy in 0..size {
        for ox in 0..size {
            let (mut sum, mut n) = ([0u32; 3], 0u32);
            for y in span(oy) {
                for x in span(ox) {
                    for (total, channel) in sum.iter_mut().zip(px(x0 + x, y0 + y)) {
                        *total += u32::from(channel);
                    }
                    n += 1;
                }
            }
            let n = n.max(1);
            out.push(sum.map(|s| ((s + n / 2) / n) as u8));
        }
    }
    out
}

// ---- Grouping (k-means) --------------------------------------------------

struct Group {
    centre: Lab,
    /// Share of the cover's pixels, 0..1.
    weight: f32,
}

/// k-means with k-means++ seeding from a fixed pseudo-random sequence, so
/// the same cover always gives the same colours.
fn group(points: &[Lab]) -> Vec<Group> {
    let n = points.len();
    if n == 0 {
        return Vec::new();
    }
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut centres = vec![points[rng.below(n)]];
    let mut nearest: Vec<f32> = points.iter().map(|p| p.distance2(centres[0])).collect();
    while centres.len() < K {
        let total: f32 = nearest.iter().sum();
        if total <= 1e-9 {
            break; // fewer distinct colours than groups
        }
        let mut target = rng.unit() * total;
        let mut chosen = n - 1;
        for (i, &d) in nearest.iter().enumerate() {
            if target < d {
                chosen = i;
                break;
            }
            target -= d;
        }
        let centre = points[chosen];
        centres.push(centre);
        for (d, p) in nearest.iter_mut().zip(points) {
            *d = d.min(p.distance2(centre));
        }
    }

    let mut assignment = vec![usize::MAX; n];
    for _ in 0..ROUNDS {
        let mut changed = false;
        for (slot, p) in assignment.iter_mut().zip(points) {
            let closest = (0..centres.len())
                .min_by(|&x, &y| p.distance2(centres[x]).total_cmp(&p.distance2(centres[y])))
                .unwrap_or(0);
            if *slot != closest {
                *slot = closest;
                changed = true;
            }
        }
        let mut sums = vec![[0.0f32; 4]; centres.len()];
        for (p, &g) in points.iter().zip(&assignment) {
            let s = &mut sums[g];
            s[0] += p.l;
            s[1] += p.a;
            s[2] += p.b;
            s[3] += 1.0;
        }
        for (centre, s) in centres.iter_mut().zip(&sums) {
            if s[3] > 0.0 {
                *centre = Lab {
                    l: s[0] / s[3],
                    a: s[1] / s[3],
                    b: s[2] / s[3],
                };
            }
        }
        if !changed {
            break;
        }
    }

    let mut counts = vec![0usize; centres.len()];
    for &g in &assignment {
        counts[g] += 1;
    }
    centres
        .into_iter()
        .zip(counts)
        .filter(|&(_, count)| count > 0)
        .map(|(centre, count)| Group {
            centre,
            weight: count as f32 / n as f32,
        })
        .collect()
}

fn best(groups: &[Group], score: impl Fn(&Group) -> f32) -> Option<&Group> {
    best_where(groups, |_| true, score)
}

fn best_where(
    groups: &[Group],
    keep: impl Fn(&Group) -> bool,
    score: impl Fn(&Group) -> f32,
) -> Option<&Group> {
    groups
        .iter()
        .filter(|g| keep(g))
        .max_by(|x, y| score(x).total_cmp(&score(y)))
}

/// xorshift64*: small, fast and the same on every machine.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    /// 0..1
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
}

// ---- Placing tones -------------------------------------------------------

/// `colour`'s hue at the role's lightness, with its chroma capped (and cut
/// further if sRGB can't show it).
fn place(colour: Lab, role: &Role) -> Lab {
    fit_gamut(role.l, colour.chroma().min(role.max_chroma), colour.hue())
}

/// The colour at lightness `l` and hue `hue` with as much of `chroma` as
/// sRGB can show.
fn fit_gamut(l: f32, chroma: f32, hue: f32) -> Lab {
    let at = |c: f32| Lab {
        l,
        a: c * hue.cos(),
        b: c * hue.sin(),
    };
    if in_gamut(oklab_to_linear(at(chroma))) {
        return at(chroma);
    }
    let (mut lo, mut hi) = (0.0, chroma);
    for _ in 0..20 {
        let c = (lo + hi) / 2.0;
        if in_gamut(oklab_to_linear(at(c))) {
            lo = c;
        } else {
            hi = c;
        }
    }
    at(lo)
}

fn in_gamut(rgb: [f32; 3]) -> bool {
    rgb.iter().all(|c| (-1e-4..=1.0 + 1e-4).contains(c))
}

fn background_luminance(stops: &[Lab; 4]) -> f32 {
    stops
        .iter()
        .zip(COVERAGE)
        .map(|(&stop, share)| share * luminance(oklab_to_linear(stop)))
        .sum()
}

// ---- Colour maths --------------------------------------------------------

/// WCAG relative luminance of a linear-light colour.
pub fn luminance([r, g, b]: [f32; 3]) -> f32 {
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

/// WCAG contrast ratio of two relative luminances (1 … 21).
pub fn contrast(a: f32, b: f32) -> f32 {
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

pub fn srgb8_to_linear(c: Rgb8) -> [f32; 3] {
    c.map(|v| {
        let v = f32::from(v) / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    })
}

fn linear_to_srgb8(c: [f32; 3]) -> Rgb8 {
    c.map(|v| {
        let v = v.clamp(0.0, 1.0);
        let s = if v <= 0.003_130_8 {
            v * 12.92
        } else {
            1.055 * v.powf(1.0 / 2.4) - 0.055
        };
        (s * 255.0).round() as u8
    })
}

/// Björn Ottosson's OKLab (2020).
pub fn linear_to_oklab([r, g, b]: [f32; 3]) -> Lab {
    let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    Lab {
        l: 0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        a: 1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        b: 0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    }
}

pub fn oklab_to_linear(c: Lab) -> [f32; 3] {
    let l = (c.l + 0.396_337_78 * c.a + 0.215_803_76 * c.b).powi(3);
    let m = (c.l - 0.105_561_35 * c.a - 0.063_854_17 * c.b).powi(3);
    let s = (c.l - 0.089_484_18 * c.a - 1.291_485_5 * c.b).powi(3);
    [
        4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_94 * s,
        -1.268_438 * l + 2.609_757_4 * m - 0.341_319_38 * s,
        -0.004_196_086_3 * l - 0.703_418_6 * m + 1.707_614_7 * s,
    ]
}

pub fn srgb8_to_oklab(c: Rgb8) -> Lab {
    linear_to_oklab(srgb8_to_linear(c))
}

fn oklab_to_srgb8(c: Lab) -> Rgb8 {
    linear_to_srgb8(oklab_to_linear(c))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 64×64 cover drawn by `colour(x, y)`.
    fn cover(colour: impl Fn(usize, usize) -> Rgb8) -> Vec<Rgb8> {
        (0..64 * 64).map(|i| colour(i % 64, i / 64)).collect()
    }

    fn hue_deg(c: Rgb8) -> f32 {
        srgb8_to_oklab(c).hue().to_degrees()
    }

    fn hue_gap(a: f32, b: f32) -> f32 {
        let d = (a - b).rem_euclid(360.0);
        d.min(360.0 - d)
    }

    #[test]
    fn colours_survive_the_round_trip_through_oklab() {
        for c in [[0, 0, 0], [255, 255, 255], [208, 32, 32], [12, 33, 57], [217, 130, 74]] {
            assert_eq!(oklab_to_srgb8(srgb8_to_oklab(c)), c);
        }
    }

    #[test]
    fn a_red_cover_gives_a_red_stage_at_the_styles_lightness() {
        let picked = pick(&cover(|_, _| [208, 32, 32])).unwrap();
        for (tone, role) in [
            (picked.deep, &DEEP),
            (picked.base, &BASE),
            (picked.mid, &MID),
            (picked.glow, &GLOW),
        ] {
            let lab = srgb8_to_oklab(tone);
            assert!((lab.l - role.l).abs() < 0.01, "{tone:?} at L {}", lab.l);
            assert!(hue_gap(hue_deg(tone), hue_deg([208, 32, 32])) < 6.0);
            assert!(lab.chroma() <= role.max_chroma + 0.005);
        }
    }

    #[test]
    fn the_glow_is_the_vivid_accent_and_the_body_the_biggest_colour() {
        // Three quarters navy, a quarter yellow.
        let picked = pick(&cover(|_, y| if y < 48 { [20, 40, 90] } else { [240, 200, 40] })).unwrap();
        assert!(hue_gap(hue_deg(picked.base), hue_deg([20, 40, 90])) < 6.0);
        assert!(hue_gap(hue_deg(picked.glow), hue_deg([240, 200, 40])) < 6.0);
    }

    #[test]
    fn a_second_colour_becomes_the_mid_tone_and_the_accent_the_glow() {
        // Half teal, a third dusty rose, a strip of vivid orange.
        let picked = pick(&cover(|_, y| match y {
            0..=31 => [20, 120, 120],
            32..=53 => [170, 110, 120],
            _ => [250, 140, 30],
        }))
        .unwrap();
        assert!(hue_gap(hue_deg(picked.base), hue_deg([20, 120, 120])) < 6.0);
        assert!(hue_gap(hue_deg(picked.mid), hue_deg([170, 110, 120])) < 8.0);
        assert!(hue_gap(hue_deg(picked.glow), hue_deg([250, 140, 30])) < 6.0);
    }

    #[test]
    fn with_two_colours_the_vivid_one_glows() {
        let picked = pick(&cover(|_, y| if y < 36 { [20, 120, 120] } else { [180, 40, 140] })).unwrap();
        assert!(hue_gap(hue_deg(picked.glow), hue_deg([180, 40, 140])) < 6.0);
        assert!(hue_gap(hue_deg(picked.mid), hue_deg([20, 120, 120])) < 6.0);
    }

    #[test]
    fn a_grey_cover_stays_grey() {
        let picked = pick(&cover(|x, _| {
            let v = (x * 4) as u8;
            [v, v, v]
        }))
        .unwrap();
        for tone in [picked.deep, picked.base, picked.mid, picked.glow, picked.text] {
            assert!(srgb8_to_oklab(tone).chroma() < 0.01, "{tone:?}");
        }
    }

    #[test]
    fn lyrics_reach_4_5_to_1_on_any_single_colour_cover() {
        for r in (0..=255).step_by(51) {
            for g in (0..=255).step_by(51) {
                for b in (0..=255).step_by(51) {
                    let picked = pick(&cover(|_, _| [r as u8, g as u8, b as u8])).unwrap();
                    let ratio = lyrics_contrast(&picked);
                    assert!(ratio >= MIN_CONTRAST, "{r},{g},{b}: {ratio}");
                }
            }
        }
    }

    #[test]
    fn lyrics_are_near_white() {
        let picked = pick(&cover(|_, _| [30, 180, 90])).unwrap();
        assert!(luminance(srgb8_to_linear(picked.text)) > 0.85);
    }

    #[test]
    fn the_album_art_background_is_dimmed_enough_and_dark_covers_left_alone() {
        let white = cover(|_, _| [255, 255, 255]);
        let dim = art_dim(&white);
        assert!((dim - ART_AVERAGE).abs() < 1e-3, "{dim}");

        let half = cover(|x, _| if x < 32 { [250, 240, 230] } else { [40, 40, 60] });
        let dim = art_dim(&half);
        let bright = luminance(srgb8_to_linear([250, 240, 230]));
        assert!(dim * bright <= ART_BRIGHT + 1e-3);

        assert_eq!(art_dim(&cover(|_, _| [10, 12, 20])), 1.0);
    }

    #[test]
    fn white_lyrics_reach_4_5_to_1_against_the_dimmed_cover_on_average() {
        let white = luminance(srgb8_to_linear([242, 242, 244]));
        assert!(contrast(white, ART_AVERAGE) >= MIN_CONTRAST);
    }

    #[test]
    fn bars_around_a_video_still_are_cut_off() {
        // 160×90 with 15-pixel black bars top and bottom around red.
        let (w, h) = (160, 90);
        let rgba: Vec<u8> = (0..w * h)
            .flat_map(|i| if (15..75).contains(&(i / w)) { [200, 30, 40, 255] } else { [0, 0, 0, 255] })
            .collect();
        let square = square(w, h, &rgba, 64);
        assert_eq!(square.len(), 64 * 64);
        assert!(square.iter().all(|&p| p == [200, 30, 40]));
    }

    #[test]
    fn a_dark_cover_is_not_mistaken_for_bars() {
        let rgba: Vec<u8> = (0..100 * 100).flat_map(|_| [8, 8, 12, 255]).collect();
        let square = square(100, 100, &rgba, 64);
        assert_eq!(square.len(), 64 * 64);
        assert!(square.iter().all(|&p| p == [8, 8, 12]));
    }

    #[test]
    fn a_small_cover_is_scaled_up_and_a_short_buffer_refused() {
        let rgba: Vec<u8> = (0..16 * 16).flat_map(|i| if i % 16 < 8 { [255, 0, 0, 255] } else { [0, 0, 255, 255] }).collect();
        let square = square(16, 16, &rgba, 64);
        assert_eq!(square[0], [255, 0, 0]);
        assert_eq!(square[63], [0, 0, 255]);
        assert!(super::square(16, 16, &rgba[..100], 64).is_empty());
    }

    #[test]
    fn the_same_cover_always_gives_the_same_colours() {
        let art = cover(|x, y| [(x * 4) as u8, (y * 4) as u8, ((x + y) * 2) as u8]);
        assert_eq!(pick(&art), pick(&art));
    }

    #[test]
    fn nothing_to_pick_from_an_empty_picture() {
        assert_eq!(pick(&[]), None);
    }
}
