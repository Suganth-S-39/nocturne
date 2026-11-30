//! Title / artist clean-up for finding lyrics (PROMPT.md §5.1), and the
//! lyrics key that identifies a song in the cache and in your own .lrc files.
//!
//! Players decorate titles: "(feat. …)", "- Remastered 2011",
//! "(Official Video)", `(From "Movie")`, "Artist - Title" (YouTube style),
//! "Title | Album | Movie". LRCLIB stores the plain song, so those parts are
//! removed for the second round of lookups and for the key.
//!
//! Comparisons are case-insensitive, width-insensitive (NFKC) and
//! accent-insensitive. Accents are only folded on Latin letters: in Indic
//! scripts the combining "marks" are vowels and must stay.
//!
//! The key leaves the track length out (DECISIONS.md D-023): players refine
//! the length mid-song, which would change a length-based key. The cache
//! matches lengths separately, within 3 s.

use sha1::{Digest, Sha1};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

/// The song's title without recording/release decorations.
pub fn clean_title(title: &str, artist: &str) -> String {
    let mut text: String = title.nfkc().collect();
    text = strip_artist_prefix(&text, artist);
    text = cut_at_pipe(&text);
    text = strip_brackets(&text);
    text = strip_artist_suffix(&text, artist);
    text = strip_dash_suffixes(&text);
    text = cut_inline_featuring(&text);
    let text = collapse_spaces(&text);
    let trimmed = text
        .trim_end_matches([' ', '-', '–', '—', ':', ',', '|'])
        .trim();
    if trimmed.is_empty() {
        collapse_spaces(&title.nfkc().collect::<String>())
    } else {
        trimmed.to_owned()
    }
}

/// The main title, before a " - " subtitle that [`clean_title`] keeps
/// ("Song - The Something Mix" → "Song"): LRCLIB often files such songs
/// under the plain title. Only for searching; the length check keeps other
/// versions out.
pub fn base_title(title: &str, artist: &str) -> String {
    let clean = clean_title(title, artist);
    let cut = [" - ", " – ", " — "]
        .iter()
        .filter_map(|dash| clean.find(dash))
        .min();
    match cut {
        Some(i) if !clean[..i].trim().is_empty() => clean[..i].trim().to_owned(),
        _ => clean,
    }
}

/// The artist without YouTube's " - Topic" channel suffix.
pub fn clean_artist(artist: &str) -> String {
    let text = collapse_spaces(&artist.nfkc().collect::<String>());
    let lower = text.to_ascii_lowercase();
    match lower.strip_suffix(" - topic") {
        Some(rest) => text[..rest.len()].trim().to_owned(),
        None => text,
    }
}

/// What separates credited artists ("A & B", "A, B", "A x B", "A feat. B").
const ARTIST_SEPARATORS: [&str; 10] = [
    ",",
    "&",
    ";",
    " / ",
    " x ",
    " feat.",
    " feat ",
    " ft.",
    " ft ",
    " featuring ",
];

/// Every credited artist: "A & B, C feat. D" gives [A, B, C, D].
pub fn credited_artists(artist: &str) -> Vec<String> {
    let text = clean_artist(artist);
    // ASCII-only lower-casing keeps byte offsets valid for slicing `text`.
    let lower = text.to_ascii_lowercase();
    let mut cuts: Vec<(usize, usize)> = ARTIST_SEPARATORS
        .iter()
        .flat_map(|sep| lower.match_indices(sep).map(|(i, _)| (i, sep.len())))
        .filter(|&(i, _)| i > 0)
        .collect();
    cuts.sort_unstable();
    let mut parts = Vec::new();
    let mut start = 0;
    for (i, len) in cuts {
        if i >= start {
            parts.push(text[start..i].trim().to_owned());
            start = i + len;
        }
    }
    parts.push(text[start..].trim().to_owned());
    parts.retain(|part| !part.is_empty());
    parts
}

/// The first credited artist ("A & B" gives "A").
pub fn primary_artist(artist: &str) -> String {
    credited_artists(artist)
        .into_iter()
        .next()
        .unwrap_or_else(|| clean_artist(artist))
}

/// Comparison form: lower-case, NFKC, accents removed from Latin letters,
/// apostrophes dropped, other punctuation and symbols turned into spaces.
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut after_latin = false;
    for c in text.nfkd() {
        if is_combining_mark(c) {
            // é → e, but keep Indic vowel signs and other marks.
            if !after_latin {
                out.push(c);
            }
            continue;
        }
        after_latin = is_latin_letter(c);
        if matches!(c, '\'' | '’' | '‘' | '`' | '´' | 'ʼ') {
            continue; // "don't" == "dont"
        }
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else {
            out.push(' ');
        }
    }
    collapse_spaces(&out).nfkc().collect()
}

/// Identifies a song for the cache, offsets and your own .lrc files:
/// SHA-1 of the folded clean title and primary artist.
pub fn lyrics_key(title: &str, artist: &str) -> String {
    let text = format!(
        "{}|{}",
        fold(&clean_title(title, artist)),
        fold(&primary_artist(artist))
    );
    Sha1::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Whether two titles name the same song after each is cleaned up with its
/// own artist (so "Ozuna - Coméntale (Video Oficial)" by Ozuna is
/// "Coméntale"): equal, or one is a run of the other's words covering most
/// of it.
pub fn titles_match(a: &str, a_artist: &str, b: &str, b_artist: &str) -> bool {
    let a = fold(&clean_title(a, a_artist));
    let b = fold(&clean_title(b, b_artist));
    !a.is_empty() && !b.is_empty() && (a == b || covers(&a, &b, 0.6))
}

/// Whether two credits share an artist. Any credited artist counts, not only
/// the first: film songs often credit the composer first ("Mithoon, Arijit
/// Singh") while lyrics sites file them under the singer.
pub fn artists_match(ours: &str, theirs: &str) -> bool {
    let ours_all = fold(&clean_artist(ours));
    let theirs_all = fold(&clean_artist(theirs));
    let in_text = |names: Vec<String>, text: &str| {
        names
            .iter()
            .map(|name| fold(name))
            .any(|name| !name.is_empty() && contains_words(text, &name))
    };
    in_text(credited_artists(ours), &theirs_all) || in_text(credited_artists(theirs), &ours_all)
}

// ------------------------------------------------------------------ helpers

fn is_latin_letter(c: char) -> bool {
    c.is_ascii_alphabetic() || matches!(c, '\u{00C0}'..='\u{024F}' | '\u{1E00}'..='\u{1EFF}')
}

fn collapse_spaces(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// "Artist - Title" (YouTube) → "Title", when the prefix is the artist.
fn strip_artist_prefix(title: &str, artist: &str) -> String {
    let lower = title.to_ascii_lowercase();
    for name in [clean_artist(artist), primary_artist(artist)] {
        let name = name.to_ascii_lowercase();
        if name.is_empty() {
            continue;
        }
        for dash in [" - ", " – ", " — "] {
            let prefix = format!("{name}{dash}");
            if lower.starts_with(&prefix) && title.len() > prefix.len() {
                return title[prefix.len()..].to_owned();
            }
        }
    }
    title.to_owned()
}

/// "Title - Artist" (also common on YouTube) → "Title", when the suffix is
/// the artist.
fn strip_artist_suffix(title: &str, artist: &str) -> String {
    let trimmed = title.trim_end();
    let lower = trimmed.to_ascii_lowercase();
    for name in [clean_artist(artist), primary_artist(artist)] {
        let name = name.to_ascii_lowercase();
        if name.is_empty() {
            continue;
        }
        for dash in [" - ", " – ", " — "] {
            let suffix = format!("{dash}{name}");
            if lower.ends_with(&suffix) && trimmed.len() > suffix.len() {
                return trimmed[..trimmed.len() - suffix.len()].to_owned();
            }
        }
    }
    title.to_owned()
}

/// "Title | Album | Movie" → "Title".
fn cut_at_pipe(title: &str) -> String {
    match title.split_once('|') {
        Some((head, _)) if !head.trim().is_empty() => head.to_owned(),
        _ => title.to_owned(),
    }
}

/// Bracketed parts about the recording rather than the song.
fn is_noise(inner: &str) -> bool {
    let s = collapse_spaces(&inner.to_lowercase());
    let s = s.trim_matches(|c: char| c == '.' || c.is_whitespace());
    const EXACT: [&str; 13] = [
        "hd",
        "hq",
        "4k",
        "8k",
        "audio",
        "video",
        "explicit",
        "clean",
        "mono",
        "stereo",
        "letra",
        "videoclip",
        "video clip",
    ];
    // "lyric" also covers "lyrics", "lyrical", "lyric video"; "video " and
    // "audio " cover YouTube's "Video Song", "Audio Only" and the like.
    const PREFIXES: [&str; 20] = [
        "feat",
        "ft.",
        "ft ",
        "featuring",
        "with ",
        "prod.",
        "prod ",
        "lyric",
        "video ",
        "audio ",
        "music video",
        "full video",
        "full song",
        "full audio",
        "visualizer",
        "visualiser",
        "single version",
        "album version",
        "radio edit",
        "bonus track",
    ];
    EXACT.contains(&s)
        || PREFIXES.iter().any(|p| s.starts_with(p))
        || s.contains("remaster")
        // "Official Video", "Video Oficial", "Audio Oficial", "Official Lyric Video"…
        || s.contains("official")
        || s.contains("oficial")
        || is_from_movie(s)
        || is_year_mix(s)
}

/// `From "Movie"`: the Indian film-song tag.
fn is_from_movie(s: &str) -> bool {
    s.strip_prefix("from ")
        .is_some_and(|rest| rest.starts_with(['"', '“', '\'', '‘']))
}

/// "2019 Mix", "2009 Remix" stay; only "<year> mix" is a release note.
fn is_year_mix(s: &str) -> bool {
    s.split_once(' ').is_some_and(|(year, rest)| {
        year.len() == 4 && year.bytes().all(|b| b.is_ascii_digit()) && rest == "mix"
    })
}

/// Removes noisy (…) and […] groups; keeps the others, like "(Slowed)".
fn strip_brackets(title: &str) -> String {
    let mut out = String::with_capacity(title.len());
    let mut rest = title;
    while let Some(open) = rest.find(['(', '[']) {
        let Some(close) = matching_close(rest, open) else {
            break;
        };
        out.push_str(&rest[..open]);
        if !is_noise(&rest[open + 1..close]) {
            out.push_str(&rest[open..=close]);
        }
        rest = &rest[close + 1..];
    }
    out.push_str(rest);
    out
}

/// Byte index of the bracket closing the one at `open`, nesting included.
fn matching_close(text: &str, open: usize) -> Option<usize> {
    let opener = text[open..].chars().next()?;
    let closer = if opener == '(' { ')' } else { ']' };
    let mut depth = 0;
    for (i, c) in text[open..].char_indices() {
        if c == opener {
            depth += 1;
        } else if c == closer {
            depth -= 1;
            if depth == 0 {
                return Some(open + i);
            }
        }
    }
    None
}

/// " - Remastered 2011", ` - From "Movie"`, " - feat. X" … → removed.
fn strip_dash_suffixes(title: &str) -> String {
    let mut text = title.to_owned();
    loop {
        let found = [" - ", " – ", " — "]
            .iter()
            .filter_map(|dash| text.rfind(dash).map(|i| (i, dash.len())))
            .max_by_key(|(i, _)| *i);
        match found {
            Some((i, len)) if i > 0 && is_noise(&text[i + len..]) => text.truncate(i),
            _ => return text,
        }
    }
}

/// "Title feat. Someone" (no brackets) → "Title".
fn cut_inline_featuring(title: &str) -> String {
    let lower = title.to_ascii_lowercase();
    let cut = [" feat. ", " feat ", " ft. ", " featuring "]
        .iter()
        .filter_map(|sep| lower.find(sep))
        .filter(|&i| i > 0)
        .min();
    match cut {
        Some(i) => title[..i].to_owned(),
        None => title.to_owned(),
    }
}

/// Whether `needle`'s words appear as a run inside `hay`'s words.
fn contains_words(hay: &str, needle: &str) -> bool {
    let hay: Vec<&str> = hay.split(' ').collect();
    let needle: Vec<&str> = needle.split(' ').collect();
    !needle.is_empty() && hay.windows(needle.len()).any(|w| w == needle.as_slice())
}

/// The shorter text is a word run of the longer one and covers at least
/// `min_share` of its words.
fn covers(a: &str, b: &str, min_share: f64) -> bool {
    let (long, short) = if a.len() >= b.len() { (a, b) } else { (b, a) };
    let long_words = long.split(' ').count() as f64;
    let short_words = short.split(' ').count() as f64;
    contains_words(long, short) && short_words / long_words >= min_share
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_from_the_probe_recording() {
        assert_eq!(clean_title("Hold On", "Justin Bieber"), "Hold On");
        // A different version: stays, its length differs anyway.
        assert_eq!(
            clean_title("IMPULSIVE (Slowed + Reverbed)", "Thekidszn & 10X"),
            "IMPULSIVE (Slowed + Reverbed)"
        );
        assert_eq!(
            clean_title(
                "Aasa Kooda (From \"Think Indie\")",
                "Sai Abhyankkar & Sai Smriti"
            ),
            "Aasa Kooda"
        );
        assert_eq!(
            clean_title(
                "One Of The Girls (with JENNIE, Lily Rose Depp)",
                "The Weeknd"
            ),
            "One Of The Girls"
        );
    }

    #[test]
    fn release_decorations_are_removed() {
        let t = |s| clean_title(s, "Someone");
        assert_eq!(
            t("Bohemian Rhapsody - Remastered 2011"),
            "Bohemian Rhapsody"
        );
        assert_eq!(
            t("Here Comes the Sun - 2009 Remaster"),
            "Here Comes the Sun"
        );
        assert_eq!(t("Song (Remastered)"), "Song");
        assert_eq!(t("Song [Official Video]"), "Song");
        assert_eq!(t("Song (Official Music Video)"), "Song");
        assert_eq!(t("Song (Lyrics)"), "Song");
        assert_eq!(t("Song (Audio)"), "Song");
        assert_eq!(t("Despacito (feat. Daddy Yankee)"), "Despacito");
        assert_eq!(t("Despacito [ft. Daddy Yankee]"), "Despacito");
        assert_eq!(t("Song (feat. A (B))"), "Song");
        assert_eq!(t("Song feat. Another Artist"), "Song");
        assert_eq!(t("Song - Radio Edit"), "Song");
        assert_eq!(t("Song - 2019 Mix"), "Song");
        assert_eq!(t("Song | Full Video | Some Movie"), "Song");
        // Indian film tags, both styles.
        assert_eq!(t("Kesariya (From \"Brahmastra\")"), "Kesariya");
        assert_eq!(t("Tum Hi Ho - From \"Aashiqui 2\""), "Tum Hi Ho");
    }

    #[test]
    fn meaningful_parts_stay() {
        let t = |s| clean_title(s, "Someone");
        assert_eq!(t("Song (Live)"), "Song (Live)");
        assert_eq!(t("Song (Acoustic)"), "Song (Acoustic)");
        assert_eq!(t("Song - Remix"), "Song - Remix");
        assert_eq!(t("Song (Sped Up)"), "Song (Sped Up)");
        assert_eq!(t("(Don't Fear) The Reaper"), "(Don't Fear) The Reaper");
        // Never reduced to nothing.
        assert_eq!(t("(Official Video)"), "(Official Video)");
    }

    #[test]
    fn youtube_and_international_video_tags_are_removed() {
        let t = |s| clean_title(s, "Someone");
        assert_eq!(t("Song (Video Oficial)"), "Song");
        assert_eq!(t("Song (Audio Oficial)"), "Song");
        assert_eq!(t("Song (Letra)"), "Song");
        assert_eq!(t("Song (Official Lyric Video)"), "Song");
        assert_eq!(t("Song (Lyrical Video)"), "Song");
        assert_eq!(t("Song (Full Video)"), "Song");
        assert_eq!(t("Song | Full Song"), "Song");
        assert_eq!(t("Song (Video Song)"), "Song");
        // Real titles from the Phase 2 test.
        assert_eq!(
            clean_title("Ozuna - Coméntale Feat. Akon (Video Oficial)", "Ozuna"),
            "Coméntale"
        );
        assert_eq!(
            clean_title(
                "Shape Of You (spanish version) - Kevin & Karla (Lyric Video)",
                "Kevin & Karla"
            ),
            "Shape Of You (spanish version)"
        );
    }

    #[test]
    fn youtube_style_artist_prefix_is_removed() {
        assert_eq!(
            clean_title("Coldplay - Yellow (Official Video)", "Coldplay"),
            "Yellow"
        );
        assert_eq!(
            clean_title("Coldplay - Yellow", "Coldplay - Topic"),
            "Yellow"
        );
        // Only when the prefix is the artist.
        assert_eq!(clean_title("Tom - Jerry", "Someone Else"), "Tom - Jerry");
    }

    #[test]
    fn artists_are_cleaned_and_split() {
        assert_eq!(clean_artist("Coldplay - Topic"), "Coldplay");
        assert_eq!(primary_artist("Thekidszn & 10X"), "Thekidszn");
        assert_eq!(
            primary_artist("Sai Abhyankkar & Sai Smriti"),
            "Sai Abhyankkar"
        );
        assert_eq!(primary_artist("Calvin Harris, Dua Lipa"), "Calvin Harris");
        assert_eq!(primary_artist("Skrillex x Diplo"), "Skrillex");
        assert_eq!(primary_artist("Drake feat. Rihanna"), "Drake");
        assert_eq!(primary_artist("Lil Nas X"), "Lil Nas X");
        assert_eq!(primary_artist("The Weeknd"), "The Weeknd");
        assert_eq!(primary_artist("A. R. Rahman - Topic"), "A. R. Rahman");
    }

    #[test]
    fn folding_ignores_case_width_accents_and_punctuation() {
        assert_eq!(fold("Señorita"), fold("SENORITA"));
        assert_eq!(fold("Don’t Stop"), fold("dont stop"));
        assert_eq!(fold("Ｆｕｌｌ ｗｉｄｔｈ"), "full width");
        assert_eq!(fold("Hello,   World!"), "hello world");
        // Devanagari vowel signs are marks, not accents: they stay.
        assert_eq!(fold("तुम ही हो"), "तुम ही हो");
        assert_eq!(fold("夜の街"), "夜の街");
    }

    #[test]
    fn key_is_stable_across_decorations() {
        let key = lyrics_key("Kesariya", "Arijit Singh");
        assert_eq!(key.len(), 40);
        assert_eq!(
            key,
            lyrics_key("Kesariya (From \"Brahmastra\")", "Arijit Singh")
        );
        assert_eq!(key, lyrics_key("KESARIYA", "arijit singh, Pritam"));
        assert_ne!(key, lyrics_key("Kesariya", "Someone Else"));
    }

    #[test]
    fn titles_and_artists_match_loosely_but_not_wrongly() {
        assert!(titles_match(
            "Kesariya (From \"Brahmastra\")",
            "",
            "Kesariya",
            ""
        ));
        assert!(titles_match("Señorita", "", "Senorita", ""));
        assert!(!titles_match("Love", "", "Lovely", ""));
        assert!(!titles_match("Song", "", "Song (Instrumental)", ""));
        // LRCLIB stores some songs under their YouTube title (seen for Ozuna).
        assert!(titles_match(
            "Ozuna - Coméntale Feat. Akon (Video Oficial)",
            "Ozuna",
            "Coméntale",
            "Ozuna"
        ));
        assert!(artists_match("Arijit Singh", "Pritam, Arijit Singh"));
        assert!(artists_match(
            "Sai Abhyankkar & Sai Smriti",
            "Sai Abhyankkar"
        ));
        assert!(!artists_match("Arijit Singh", "Shreya Ghoshal"));
        // Composer credited first, lyrics filed under the singer (seen on LRCLIB).
        assert!(artists_match("Mithoon, Arijit Singh", "Arijit Singh"));
        assert!(artists_match("Anirudh Ravichander, Dhanush", "Dhanush"));
        assert!(artists_match(
            "Anirudh Ravichander, Dhanush",
            "Anirudh Ravichander/ Dhanush"
        ));
        assert!(!artists_match(
            "Mithoon, Arijit Singh",
            "Shreya Ghoshal, Sonu Nigam"
        ));
    }

    #[test]
    fn credits_split_into_artists() {
        assert_eq!(
            credited_artists("Pritam, Arijit Singh & Amitabh Bhattacharya feat. Someone"),
            vec!["Pritam", "Arijit Singh", "Amitabh Bhattacharya", "Someone"]
        );
        assert_eq!(credited_artists("Lil Nas X"), vec!["Lil Nas X"]);
        assert_eq!(credited_artists("Coldplay - Topic"), vec!["Coldplay"]);
    }

    #[test]
    fn base_titles_drop_a_dash_subtitle() {
        assert_eq!(
            base_title("Neon Rivers - The Midnight Mix", "Someone"),
            "Neon Rivers"
        );
        assert_eq!(
            base_title("Neon Rivers? – Soup Version", "Someone"),
            "Neon Rivers?"
        );
        // Nothing to drop, or nothing before the dash: the clean title.
        assert_eq!(base_title("Hold On", "Justin Bieber"), "Hold On");
        assert_eq!(
            base_title("- Intro", "Someone"),
            clean_title("- Intro", "Someone")
        );
        // The main title matches the plain-titled entry; the full one doesn't.
        assert!(titles_match(
            "Neon Rivers",
            "Someone",
            &base_title("Neon Rivers - The Midnight Mix Of Love", "Someone"),
            "Someone"
        ));
        assert!(!titles_match(
            "Neon Rivers",
            "Someone",
            "Neon Rivers - The Midnight Mix Of Love",
            "Someone"
        ));
    }
}
