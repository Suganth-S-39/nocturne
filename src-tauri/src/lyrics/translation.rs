//! Translations mixed into lyrics. Some LRCLIB entries carry a translation
//! with every line, either after a separator on the same line
//! ("original^translation", "original | translation") or as a second line
//! with the same timestamp. When most lines follow one of these patterns, the
//! original (which comes first) is kept and the translation dropped.
//!
//! Ordinary lyrics are left alone: a duet line now and then, or a slash in a
//! lyric, is nowhere near "most lines".

use std::collections::{HashMap, HashSet};

use super::lrc::LrcLine;

/// Separators seen between an original line and its translation. `|` also
/// covers " | ".
const SEPARATORS: [&str; 5] = ["^", "|", "\u{ff5c}", " / ", " // "];
/// Share of the lyric lines that must follow a pattern...
const MOST: f64 = 0.6;
/// ...and the fewest lyric lines for it to count.
const MIN_LINES: usize = 4;

/// Drops translation lines that share their original's timestamp, when most
/// timestamps come in such pairs. `lines` must still be in file order (the
/// original comes first), before same-time lines are merged as duets.
pub fn drop_paired(lines: Vec<LrcLine>) -> Vec<LrcLine> {
    let mut by_time: HashMap<i64, Vec<&str>> = HashMap::new();
    for line in lines.iter().filter(|l| is_lyric(&l.text)) {
        by_time.entry(line.start_ms).or_default().push(&line.text);
    }
    let times = by_time.len();
    let pairs = by_time
        .values()
        .filter(|texts| texts.len() == 2 && texts[0] != texts[1])
        .count();
    if times < MIN_LINES || (pairs as f64) < MOST * times as f64 {
        return lines;
    }
    let mut first = HashSet::new();
    lines
        .into_iter()
        .filter(|line| !is_lyric(&line.text) || first.insert(line.start_ms))
        .collect()
}

/// Keeps only the original part of lines written "original<separator>
/// translation", when most lines are written that way. Word tags of a split
/// line are dropped (they covered the translation too), so its words are
/// timed by estimate instead.
pub fn strip_inline(lines: &mut [LrcLine]) {
    let separator = {
        let texts: Vec<&str> = lines.iter().flat_map(|l| l.text.split('\n')).collect();
        inline_separator(&texts)
    };
    let Some(separator) = separator else {
        return;
    };
    for line in lines.iter_mut() {
        let kept = line
            .text
            .split('\n')
            .map(|part| original(part, separator))
            .collect::<Vec<_>>()
            .join("\n");
        if kept != line.text {
            line.text = kept;
            line.words = None;
            line.end_ms = None;
        }
    }
}

/// The same for plain (untimed) lyrics.
pub fn strip_plain(text: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    match inline_separator(&lines) {
        Some(separator) => lines
            .iter()
            .map(|line| original(line, separator))
            .collect::<Vec<_>>()
            .join("\n"),
        None => text.to_owned(),
    }
}

/// The separator that splits most lyric lines into an original and a
/// translation, if one does.
fn inline_separator(texts: &[&str]) -> Option<&'static str> {
    let lyrics: Vec<&str> = texts.iter().copied().filter(|t| is_lyric(t)).collect();
    if lyrics.len() < MIN_LINES {
        return None;
    }
    SEPARATORS
        .into_iter()
        .map(|sep| (sep, lyrics.iter().filter(|t| split(t, sep).is_some()).count()))
        .filter(|&(_, count)| count as f64 >= MOST * lyrics.len() as f64)
        .max_by_key(|&(_, count)| count)
        .map(|(sep, _)| sep)
}

/// `text` split at the first `separator` into two non-empty parts.
fn split<'a>(text: &'a str, separator: &str) -> Option<(&'a str, &'a str)> {
    let (original, translation) = text.split_once(separator)?;
    let (original, translation) = (original.trim(), translation.trim());
    (!original.is_empty() && !translation.is_empty()).then_some((original, translation))
}

/// The part before the separator; lines without one stay as they are.
fn original<'a>(text: &'a str, separator: &str) -> &'a str {
    split(text, separator).map_or(text, |(original, _)| original)
}

/// Has words (not a gap marker or a lone "♪").
fn is_lyric(text: &str) -> bool {
    text.chars().any(char::is_alphanumeric)
}

#[cfg(test)]
mod tests {
    use super::super::lrc::{parse, plain_text};

    fn texts(text: &str) -> Vec<String> {
        parse(text).into_iter().map(|l| l.text).collect()
    }

    #[test]
    fn a_translation_after_a_caret_is_dropped() {
        let lrc = "[00:01.00]uno dos^one two\n[00:03.00]tres cuatro^three four\n\
                   [00:05.00]cinco^five\n[00:07.00]\n[00:09.00]seis siete^six seven\n\
                   [00:11.00]ocho^eight";
        assert_eq!(texts(lrc), ["uno dos", "tres cuatro", "cinco", "", "seis siete", "ocho"]);
    }

    #[test]
    fn a_translation_after_a_bar_is_dropped_even_if_some_lines_lack_it() {
        let lrc = "[00:01.00]uno | one\n[00:03.00]dos | two\n[00:05.00]tres | three\n\
                   [00:07.00]la la la\n[00:09.00]cuatro | four";
        assert_eq!(texts(lrc), ["uno", "dos", "tres", "la la la", "cuatro"]);
    }

    #[test]
    fn a_slash_now_and_then_is_part_of_the_lyrics() {
        let lrc = "[00:01.00]one / two\n[00:03.00]three\n[00:05.00]four\n\
                   [00:07.00]five\n[00:09.00]six";
        assert_eq!(texts(lrc)[0], "one / two");
    }

    #[test]
    fn translation_lines_sharing_a_timestamp_are_dropped() {
        let lrc = "[00:01.00]uno\n[00:01.00]one\n[00:03.00]dos\n[00:03.00]two\n\
                   [00:05.00]tres\n[00:05.00]three\n[00:07.00]cuatro\n[00:07.00]four";
        assert_eq!(texts(lrc), ["uno", "dos", "tres", "cuatro"]);
    }

    #[test]
    fn an_occasional_duet_line_is_still_merged() {
        let lrc = "[00:01.00]one\n[00:03.00]two\n[00:03.00]deux\n[00:05.00]three\n\
                   [00:07.00]four\n[00:09.00]five";
        assert_eq!(texts(lrc)[1], "two\ndeux");
    }

    #[test]
    fn word_tags_of_a_split_line_are_dropped() {
        let lrc = "[00:01.00]<00:01.00>uno <00:01.50>dos^<00:02.00>one <00:02.50>two\n\
                   [00:03.00]tres^three\n[00:05.00]cuatro^four\n[00:07.00]cinco^five";
        let lines = parse(lrc);
        assert_eq!(lines[0].text, "uno dos");
        assert_eq!(lines[0].words, None);
    }

    #[test]
    fn plain_lyrics_lose_their_translation_too() {
        let plain = "uno^one\ndos^two\n\ntres^three\ncuatro^four";
        assert_eq!(plain_text(plain), "uno\ndos\n\ntres\ncuatro");
    }

    #[test]
    fn too_few_lines_to_tell() {
        assert_eq!(texts("[00:01.00]uno^one\n[00:03.00]dos^two"), ["uno^one", "dos^two"]);
    }
}
