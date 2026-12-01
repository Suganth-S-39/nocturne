//! LRC parser (PROMPT.md §6).
//!
//! Handles `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]`, `[mm:ss.xxx]` and the
//! `[mm:ss:xx]` variant; several timestamps on one line; `[offset:±ms]`
//! (a positive offset makes lyrics appear sooner); metadata tags (ignored);
//! and enhanced-LRC word tags `<mm:ss.xx>` for exact word timing. Empty
//! timestamped lines are kept as gap markers. Lines come back sorted;
//! identical duplicates are dropped and different lines sharing a timestamp
//! are merged (duets). A translation woven into every line is dropped,
//! keeping the original (`translation`).

use serde::Serialize;

use super::translation;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LrcLine {
    pub start_ms: i64,
    /// Display text; empty for a gap marker.
    pub text: String,
    /// Exact word timing, when the line had enhanced-LRC word tags.
    pub words: Option<Vec<LrcWord>>,
    /// When the last word ends, if a closing word tag says so.
    pub end_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LrcWord {
    pub start_ms: i64,
    pub text: String,
}

/// Parses LRC text into timed lines. Lines without a timestamp are ignored,
/// so plain text gives an empty list (see [`is_synced`]).
pub fn parse(text: &str) -> Vec<LrcLine> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let offset = find_offset(text);
    let mut lines = Vec::new();
    for raw in text.split(['\n', '\r']) {
        let (stamps, rest) = leading_tags(raw);
        let Some(&first) = stamps.first() else {
            continue;
        };
        let (display, words, end) = parse_words(rest, first);
        for &stamp in &stamps {
            let shift = stamp - first - offset;
            lines.push(LrcLine {
                start_ms: (stamp - offset).max(0),
                text: display.clone(),
                words: words.as_ref().map(|list| {
                    list.iter()
                        .map(|w| LrcWord {
                            start_ms: (w.start_ms + shift).max(0),
                            text: w.text.clone(),
                        })
                        .collect()
                }),
                end_ms: end.map(|e| (e + shift).max(0)),
            });
        }
    }
    let mut lines = merge(translation::drop_paired(lines));
    translation::strip_inline(&mut lines);
    lines
}

/// Whether parsed lines contain any lyric (not just gap markers).
pub fn is_synced(lines: &[LrcLine]) -> bool {
    lines.iter().any(|line| !line.text.is_empty())
}

/// Plain lyrics without metadata tag lines (for unsynced text).
pub fn plain_text(text: &str) -> String {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let plain = text
        .lines()
        .filter(|line| {
            let (stamps, rest) = leading_tags(line);
            !(stamps.is_empty() && rest.is_empty() && line.trim_start().starts_with('['))
        })
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n");
    translation::strip_plain(plain.trim())
}

/// Parses "m:ss", "m:ss.f", "m:ss.ff", "m:ss.fff" or "m:ss:ff" to ms.
pub fn parse_time(text: &str) -> Option<i64> {
    let text = text.trim();
    let (minutes, rest) = text.split_once(':')?;
    let (seconds, fraction) = match rest.find(['.', ':']) {
        Some(i) => (&rest[..i], Some(&rest[i + 1..])),
        None => (rest, None),
    };
    let digits = |s: &str, max: usize| {
        !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_digit())
    };
    if !digits(minutes, 3) || !digits(seconds, 2) {
        return None;
    }
    let seconds: i64 = seconds.parse().ok()?;
    if seconds >= 60 {
        return None;
    }
    let millis = match fraction {
        None => 0,
        Some(f) if digits(f, 3) => f.parse::<i64>().ok()? * 10_i64.pow(3 - f.len() as u32),
        Some(_) => return None,
    };
    Some(minutes.parse::<i64>().ok()? * 60_000 + seconds * 1_000 + millis)
}

/// The `[offset:±ms]` tag, if any.
fn find_offset(text: &str) -> i64 {
    text.lines()
        .filter_map(|line| {
            let inner = line.trim().strip_prefix('[')?.strip_suffix(']')?;
            let (key, value) = inner.split_once(':')?;
            key.trim()
                .eq_ignore_ascii_case("offset")
                .then(|| value.trim().trim_start_matches('+').parse::<i64>().ok())
                .flatten()
        })
        .next()
        .unwrap_or(0)
}

/// Leading `[...]` tags: timestamps are collected, metadata skipped. Stops at
/// the first bracket that's neither (like "[Chorus]") and returns the rest.
fn leading_tags(line: &str) -> (Vec<i64>, &str) {
    let mut stamps = Vec::new();
    let mut rest = line.trim_start();
    while let Some(after) = rest.strip_prefix('[') {
        let Some(close) = after.find(']') else { break };
        let inner = &after[..close];
        if let Some(ms) = parse_time(inner) {
            stamps.push(ms);
        } else if !is_metadata(inner) {
            break;
        }
        rest = after[close + 1..].trim_start();
    }
    (stamps, rest)
}

/// `[ar:…]`, `[ti:…]`, `[length:…]`, `[#…]` …
fn is_metadata(inner: &str) -> bool {
    inner.split_once(':').is_some_and(|(key, _)| {
        let key = key.trim();
        !key.is_empty() && key.chars().all(|c| c.is_ascii_alphabetic() || c == '#')
    })
}

/// Splits enhanced-LRC word tags out of a line's text. Returns the display
/// text, the words (if there were tags) and the closing time, if a final tag
/// has no text after it.
fn parse_words(text: &str, line_start: i64) -> (String, Option<Vec<LrcWord>>, Option<i64>) {
    if !text.contains('<') {
        return (text.trim().to_owned(), None, None);
    }
    let mut display = String::new();
    let mut words = Vec::new();
    let mut start: Option<i64> = None;
    let mut segment = String::new();
    let mut saw_tag = false;
    let mut rest = text;
    let flush = |segment: &mut String,
                 start: Option<i64>,
                 words: &mut Vec<LrcWord>,
                 display: &mut String| {
        if !segment.trim().is_empty() {
            words.push(LrcWord {
                start_ms: start.unwrap_or(line_start),
                text: segment.trim().to_owned(),
            });
        }
        display.push_str(segment);
        segment.clear();
    };
    while let Some(open) = rest.find('<') {
        segment.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        match after
            .find('>')
            .and_then(|close| Some((close, parse_time(&after[..close])?)))
        {
            Some((close, ms)) => {
                flush(&mut segment, start, &mut words, &mut display);
                start = Some(ms);
                saw_tag = true;
                rest = &after[close + 1..];
            }
            None => {
                segment.push('<'); // not a tag: literal text
                rest = after;
            }
        }
    }
    segment.push_str(rest);
    let ends_with_tag = segment.trim().is_empty() && saw_tag;
    flush(&mut segment, start, &mut words, &mut display);
    let end = if ends_with_tag && !words.is_empty() {
        start
    } else {
        None
    };
    let words = (saw_tag && !words.is_empty()).then_some(words);
    (display.trim().to_owned(), words, end)
}

/// Sorts by time, drops duplicates, merges different lines at one moment.
fn merge(mut lines: Vec<LrcLine>) -> Vec<LrcLine> {
    lines.sort_by_key(|line| line.start_ms);
    let mut out: Vec<LrcLine> = Vec::with_capacity(lines.len());
    for line in lines {
        match out.last_mut() {
            Some(prev) if prev.start_ms == line.start_ms => {
                if line.text.is_empty() || prev.text.split('\n').any(|t| t == line.text) {
                    continue;
                }
                if prev.text.is_empty() {
                    *prev = line;
                } else {
                    prev.text = format!("{}\n{}", prev.text, line.text);
                    prev.words = None; // two singers: estimate instead
                    prev.end_ms = None;
                }
            }
            _ => out.push(line),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(lines: &[LrcLine]) -> Vec<(i64, &str)> {
        lines
            .iter()
            .map(|l| (l.start_ms, l.text.as_str()))
            .collect()
    }

    #[test]
    fn timestamp_formats() {
        assert_eq!(parse_time("01:02.34"), Some(62_340));
        assert_eq!(parse_time("01:02.345"), Some(62_345));
        assert_eq!(parse_time("01:02.3"), Some(62_300));
        assert_eq!(parse_time("01:02"), Some(62_000));
        assert_eq!(parse_time("01:02:34"), Some(62_340));
        assert_eq!(parse_time("75:00.00"), Some(4_500_000));
        assert_eq!(parse_time("1:60.00"), None);
        assert_eq!(parse_time("ar:Someone"), None);
        assert_eq!(parse_time("01:02.3456"), None);
    }

    #[test]
    fn edge_cases_fixture() {
        let lines = parse(include_str!("../../../fixtures/edge-cases.lrc"));
        // [offset:+250] moves every line 250 ms earlier.
        assert_eq!(
            texts(&lines),
            vec![
                (5_250, "One decimal digit"),
                (6_750, "No fraction at all"),
                (8_250, "Colon as the fraction separator"),
                (9_750, "Chorus line with two timestamps"),
                (
                    19_750,
                    "Same moment, first singer\nSame moment, second singer"
                ),
                (24_750, "Padded with spaces"),
                (29_750, ""),
                (59_750, "Chorus line with two timestamps"),
                (70_250, "Out of order line comes first in the file"),
            ]
        );
        assert!(lines.iter().all(|l| l.words.is_none()));
    }

    #[test]
    fn demo_fixture_has_gap_markers() {
        let lines = parse(include_str!("../../../fixtures/demo-neon-rivers.lrc"));
        assert_eq!(lines.len(), 10);
        assert_eq!(
            lines[0],
            LrcLine {
                start_ms: 4_000,
                text: "Neon rivers run beneath the rain".into(),
                words: None,
                end_ms: None,
            }
        );
        assert_eq!(lines.iter().filter(|l| l.text.is_empty()).count(), 2);
        assert!(is_synced(&lines));
    }

    #[test]
    fn enhanced_word_tags_give_exact_words() {
        let lines = parse(include_str!("../../../fixtures/enhanced-words.lrc"));
        let first = &lines[0];
        assert_eq!(first.text, "Neon rivers run beneath the rain");
        let words = first.words.as_ref().unwrap();
        let starts: Vec<i64> = words.iter().map(|w| w.start_ms).collect();
        assert_eq!(starts, vec![5_000, 5_400, 5_900, 6_200, 6_700, 6_850]);
        assert_eq!(words[5].text, "rain");
        assert_eq!(first.end_ms, Some(7_600));
        // Japanese: no spaces between words, display text joined up.
        let jp = &lines[2];
        assert_eq!(jp.text, "夜の街で君を待つ");
        let jp_words: Vec<&str> = jp
            .words
            .as_ref()
            .unwrap()
            .iter()
            .map(|w| w.text.as_str())
            .collect();
        assert_eq!(jp_words, vec!["夜", "の", "街", "で", "君", "を", "待つ"]);
        assert_eq!(jp.end_ms, Some(14_600));
    }

    #[test]
    fn word_tags_without_a_closing_tag_have_no_end() {
        let lines = parse("[00:01.00]<00:01.00>one <00:01.50>two");
        assert_eq!(lines[0].end_ms, None);
        assert_eq!(lines[0].words.as_ref().unwrap().len(), 2);
    }

    #[test]
    fn multilingual_fixture_keeps_every_script() {
        let lines = parse(include_str!("../../../fixtures/multilingual.lrc"));
        assert_eq!(lines.len(), 7);
        assert_eq!(lines[0].text, "चाँदनी रात में हम साथ चलें");
        assert_eq!(lines[5].text, "تحت ضوء القمر");
    }

    #[test]
    fn line_endings_bom_and_negative_offset() {
        let lines = parse("\u{feff}[offset:-500]\r\n[00:01.00]a\r[00:02.00]b\n");
        assert_eq!(texts(&lines), vec![(1_500, "a"), (2_500, "b")]);
    }

    #[test]
    fn brackets_and_angles_that_are_not_tags_stay_text() {
        let lines = parse("[00:01.00][Chorus] la <3 la");
        assert_eq!(texts(&lines), vec![(1_000, "[Chorus] la <3 la")]);
        assert!(lines[0].words.is_none());
    }

    #[test]
    fn plain_text_has_no_timed_lines() {
        let plain = include_str!("../../../fixtures/unsynced.txt");
        assert!(parse(plain).is_empty());
        assert!(plain_text(plain).starts_with("Neon rivers run beneath the rain"));
        assert_eq!(
            plain_text("[ar:Someone]\nLine one\nLine two"),
            "Line one\nLine two"
        );
    }
}
