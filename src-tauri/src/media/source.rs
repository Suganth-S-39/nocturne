//! Which app a media session belongs to, and what kind of track it plays.
//!
//! Only Spotify (desktop or Microsoft Store) and the installed YouTube Music
//! app are supported; browser tabs and other players are ignored
//! (DECISIONS.md D-016). Ads and half-loaded metadata are recognised so the
//! lyrics view can stay idle instead of looking up nonsense.

use serde::Serialize;
use sha1::{Digest, Sha1};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    Spotify,
    Ytm,
}

impl SourceKind {
    /// Name to show when Windows can't resolve the app's own display name.
    pub fn fallback_name(self) -> &'static str {
        match self {
            SourceKind::Spotify => "Spotify",
            SourceKind::Ytm => "YouTube Music",
        }
    }
}

/// Classifies a session by its app id (AUMID) and the name Windows shows for
/// it. Returns `None` for unsupported apps, including browser tabs, which
/// report only `Chrome` / `MSEdge`.
pub fn classify(aumid: &str, display_name: Option<&str>) -> Option<SourceKind> {
    let id = aumid.to_ascii_lowercase();
    // The desktop installer registers "Spotify.exe"; the Store app uses its
    // package family name.
    if id == "spotify.exe" || id.starts_with("spotifyab.spotifymusic_") {
        return Some(SourceKind::Spotify);
    }
    // The installed web app: Windows knows it as "YouTube Music". Its Chrome
    // app id also contains the YouTube Music extension id prefix.
    let named = display_name.is_some_and(|name| name.trim().eq_ignore_ascii_case("YouTube Music"));
    if named || (id.contains("_crx_") && id.contains("cinhimbnkk")) {
        return Some(SourceKind::Ytm);
    }
    None
}

/// What a settled track is, as far as lyrics are concerned.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TrackCategory {
    /// A song: look its lyrics up.
    Music,
    /// An ad: show the quiet idle state.
    Ad,
    /// Title or artist missing (Spotify right after launch): wait for more.
    Incomplete,
}

/// Longest "track" still treated as an ad (probe report, finding F).
pub const MAX_AD_DURATION_MS: i64 = 30_000;

pub fn categorize(
    kind: SourceKind,
    title: &str,
    artist: &str,
    duration_ms: Option<i64>,
) -> TrackCategory {
    let (title, artist) = (title.trim(), artist.trim());
    // PROMPT.md §4.1: Spotify's ads.
    if kind == SourceKind::Spotify
        && (title.eq_ignore_ascii_case("Advertisement") || artist.eq_ignore_ascii_case("Spotify"))
    {
        return TrackCategory::Ad;
    }
    if title.is_empty() || artist.is_empty() {
        return TrackCategory::Incomplete;
    }
    // YouTube Music's ads arrive as short tracks with the advertiser as artist.
    if duration_ms.is_some_and(|d| d > 0 && d <= MAX_AD_DURATION_MS) {
        return TrackCategory::Ad;
    }
    TrackCategory::Music
}

/// Provisional track key: SHA-1 (first 8 bytes, hex) of the lower-cased title
/// and artist. Phase 2 replaces it with the normalised key of PROMPT.md §5.2.
/// Duration is left out on purpose: players refine it a few seconds into a
/// track (probe report, finding D), which would change the key.
pub fn provisional_track_key(title: &str, artist: &str) -> String {
    let text = format!(
        "{}|{}",
        title.trim().to_lowercase(),
        artist.trim().to_lowercase()
    );
    Sha1::digest(text.as_bytes())
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spotify_desktop_and_store_are_recognised() {
        assert_eq!(classify("Spotify.exe", None), Some(SourceKind::Spotify));
        assert_eq!(
            classify(
                "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
                Some("Spotify")
            ),
            Some(SourceKind::Spotify)
        );
    }

    #[test]
    fn installed_youtube_music_is_recognised() {
        // Seen in the probe recording.
        assert_eq!(
            classify(
                "Chrome._crx_cinhimbnkkghhklpknlkffjgod",
                Some("YouTube Music")
            ),
            Some(SourceKind::Ytm)
        );
        // Name lookup failed, app id still matches.
        assert_eq!(
            classify("Chrome._crx_cinhimbnkkghhklpknlkffjgod", None),
            Some(SourceKind::Ytm)
        );
        // Installed from Edge, or a desktop client that registers the same name.
        assert_eq!(
            classify("MSEdge._crx_abcdef", Some(" youtube music ")),
            Some(SourceKind::Ytm)
        );
    }

    #[test]
    fn browser_tabs_and_other_apps_are_ignored() {
        assert_eq!(classify("Chrome", Some("Google Chrome")), None);
        assert_eq!(classify("MSEdge", Some("Microsoft Edge")), None);
        assert_eq!(classify("Chrome._crx_someotherapp", Some("Some App")), None);
        assert_eq!(classify("vlc.exe", None), None);
        assert_eq!(classify("", None), None);
    }

    #[test]
    fn songs_are_music() {
        let c = categorize(SourceKind::Spotify, "Song", "Artist", Some(237_000));
        assert_eq!(c, TrackCategory::Music);
        // Duration not known yet: still music.
        assert_eq!(
            categorize(SourceKind::Ytm, "Song", "Artist", None),
            TrackCategory::Music
        );
        assert_eq!(
            categorize(SourceKind::Ytm, "Song", "Artist", Some(0)),
            TrackCategory::Music
        );
        assert_eq!(
            categorize(SourceKind::Ytm, "Song", "Artist", Some(30_001)),
            TrackCategory::Music
        );
    }

    #[test]
    fn ads_are_recognised() {
        assert_eq!(
            categorize(SourceKind::Spotify, "Advertisement", "", None),
            TrackCategory::Ad
        );
        assert_eq!(
            categorize(SourceKind::Spotify, "Listen ad-free", "Spotify", None),
            TrackCategory::Ad
        );
        // A 20 s YouTube Music spot, like the one in the probe recording.
        assert_eq!(
            categorize(
                SourceKind::Ytm,
                "Some 20Sec Spot",
                "Advertiser",
                Some(20_021)
            ),
            TrackCategory::Ad
        );
        // "Spotify" as artist is only an ad marker on Spotify itself.
        assert_eq!(
            categorize(SourceKind::Ytm, "Song", "Spotify", Some(200_000)),
            TrackCategory::Music
        );
    }

    #[test]
    fn missing_title_or_artist_is_incomplete() {
        // Spotify right after launch: title, no artist.
        assert_eq!(
            categorize(SourceKind::Spotify, "Song", "  ", None),
            TrackCategory::Incomplete
        );
        assert_eq!(
            categorize(SourceKind::Ytm, "", "Artist", Some(200_000)),
            TrackCategory::Incomplete
        );
    }

    #[test]
    fn track_key_is_stable_and_case_insensitive() {
        let key = provisional_track_key("Neon Rivers", "Some Artist");
        assert_eq!(key.len(), 16);
        assert!(key.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(key, provisional_track_key("  neon rivers ", "SOME ARTIST"));
        assert_ne!(key, provisional_track_key("Neon Rivers", "Other Artist"));
    }
}
