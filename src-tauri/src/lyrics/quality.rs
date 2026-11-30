//! A sanity check for synced lyrics (DECISIONS.md D-066).
//!
//! Some LRCLIB entries are timed badly in ways no sync offset can fix: lines
//! a few hundred milliseconds apart that nobody could sing, or the rest of an
//! unfinished sync piled into the song's last seconds. The lookup keeps
//! searching past such an entry for a better-timed one of the same song, and
//! uses it only if nothing better turns up.

use super::lrc;

/// Faster than anyone sings: quick rap peaks around 8–10 words a second.
const MAX_WORDS_PER_S: f64 = 14.0;
/// Shorter lines (ad-libs like "oh, oh") can follow each other quickly.
const MIN_WORDS: usize = 3;
/// More than a couple of lines starting this close to the end is a pile-up.
const TAIL_MS: i64 = 3_000;
const TAIL_LINES: usize = 3;
/// This many problems or more and the timing is broken.
const BROKEN_AT: usize = 3;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Timing {
    /// Lines followed by the next one too soon to be sung.
    pub rushed: usize,
    /// Lines piled into the song's last seconds (or past its end).
    pub piled_at_end: usize,
}

impl Timing {
    pub fn problems(&self) -> usize {
        self.rushed + self.piled_at_end
    }

    pub fn is_broken(&self) -> bool {
        self.problems() >= BROKEN_AT
    }
}

/// Checks synced lyrics against the song's length (`None`: length unknown,
/// so only the singing speed is checked).
pub fn check(synced: &str, duration_ms: Option<i64>) -> Timing {
    let lines: Vec<lrc::LrcLine> = lrc::parse(synced)
        .into_iter()
        .filter(|line| !line.text.trim().is_empty())
        .collect();
    let rushed = lines
        .windows(2)
        .filter(|pair| {
            let words = pair[0].text.split_whitespace().count();
            let gap_s = (pair[1].start_ms - pair[0].start_ms) as f64 / 1_000.0;
            words >= MIN_WORDS && gap_s > 0.0 && words as f64 / gap_s > MAX_WORDS_PER_S
        })
        .count();
    let piled_at_end = match duration_ms {
        Some(length) if length > TAIL_MS => {
            let piled = lines
                .iter()
                .filter(|line| line.start_ms >= length - TAIL_MS)
                .count();
            if piled >= TAIL_LINES { piled } else { 0 }
        }
        _ => 0,
    };
    Timing {
        rushed,
        piled_at_end,
    }
}

/// Whether synced lyrics are timed too badly to use if anything better exists.
pub fn is_broken(synced: &str, duration_ms: Option<i64>) -> bool {
    check(synced, duration_ms).is_broken()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// "[mm:ss.xx]text" lines from (seconds, text) pairs.
    fn lrc(lines: &[(f64, &str)]) -> String {
        lines
            .iter()
            .map(|(t, text)| {
                let m = (t / 60.0).floor();
                format!("[{:02}:{:05.2}]{text}", m as i64, t - m * 60.0)
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    const LENGTH_MS: Option<i64> = Some(259_300);

    #[test]
    fn a_well_timed_song_passes() {
        let text = lrc(&[
            (4.8, "one two three four five six"),
            (11.0, "seven eight nine ten"),
            (17.5, "eleven twelve thirteen fourteen fifteen"),
            (24.0, "sixteen seventeen"),
            (253.0, "the last line before the end"),
        ]);
        assert_eq!(check(&text, LENGTH_MS), Timing::default());
    }

    #[test]
    fn rap_speed_is_fine() {
        // Twelve words in 1.4 s is about 8.6 a second: fast, but sung.
        let line = "a b c d e f g h i j k l";
        let text = lrc(&[(10.0, line), (11.4, line), (12.8, line), (14.2, line)]);
        assert!(!is_broken(&text, LENGTH_MS));
    }

    #[test]
    fn quick_ad_libs_are_fine() {
        let text = lrc(&[(10.0, "oh"), (10.3, "oh oh"), (10.6, "yeah"), (11.0, "hey")]);
        assert!(!is_broken(&text, LENGTH_MS));
    }

    #[test]
    fn lines_nobody_could_sing_are_flagged() {
        // The same six-word line three times in 0.6 s (seen on LRCLIB).
        let line = "one two three four five six";
        let text = lrc(&[
            (163.48, line),
            (163.78, line),
            (164.04, line),
            (170.0, line),
        ]);
        let timing = check(&text, LENGTH_MS);
        assert_eq!(timing.rushed, 2);
        assert!(!timing.is_broken(), "two slips alone aren't enough");
    }

    #[test]
    fn a_pile_up_at_the_end_is_broken() {
        // An unfinished sync: the remaining lines dumped into the last seconds.
        let line = "one two three four five six";
        let text = lrc(&[
            (20.0, line),
            (255.6, line),
            (256.4, line),
            (256.7, line),
            (257.1, line),
            (257.4, "one two three four"),
            (257.9, "one two"),
            (258.4, "one two"),
        ]);
        let timing = check(&text, LENGTH_MS);
        assert!(timing.piled_at_end >= TAIL_LINES);
        assert!(timing.is_broken());
        // Without the song's length, the speed check still catches it.
        assert!(check(&text, None).rushed >= 2);
    }

    #[test]
    fn one_last_line_near_the_end_is_fine() {
        let text = lrc(&[(240.0, "one two three"), (257.5, "goodbye")]);
        assert!(!is_broken(&text, LENGTH_MS));
    }
}
