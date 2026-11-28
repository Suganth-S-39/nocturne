//! Chooses which session drives the lyrics (PROMPT.md §4.1, with the
//! supported sources narrowed to Spotify and the YouTube Music app):
//! pinned > playing (most recently started) > the current choice > Spotify >
//! YouTube Music. Keeping the current choice when nothing plays avoids
//! flipping between two paused apps (Windows' own "current session" flipped
//! 14 times in the probe recording).

use super::source::SourceKind;

#[derive(Clone, Debug)]
pub struct Candidate {
    pub id: String,
    pub kind: SourceKind,
    pub playing: bool,
    /// When this session last started playing (Unix ms).
    pub playing_since_ms: Option<i64>,
}

pub fn pick<'a>(
    candidates: &'a [Candidate],
    pinned: Option<&str>,
    current: Option<&str>,
) -> Option<&'a Candidate> {
    let by_id = |id: &str| candidates.iter().find(|c| c.id == id);
    if let Some(c) = pinned.and_then(by_id) {
        return Some(c);
    }
    if let Some(c) = candidates
        .iter()
        .filter(|c| c.playing)
        .max_by_key(|c| c.playing_since_ms.unwrap_or(i64::MIN))
    {
        return Some(c);
    }
    if let Some(c) = current.and_then(by_id) {
        return Some(c);
    }
    let of_kind = |kind| candidates.iter().find(|c| c.kind == kind);
    of_kind(SourceKind::Spotify).or_else(|| of_kind(SourceKind::Ytm))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(id: &str, kind: SourceKind, playing_since: Option<i64>) -> Candidate {
        Candidate {
            id: id.into(),
            kind,
            playing: playing_since.is_some(),
            playing_since_ms: playing_since,
        }
    }

    fn pick_id(cands: &[Candidate], pinned: Option<&str>, current: Option<&str>) -> Option<String> {
        pick(cands, pinned, current).map(|c| c.id.clone())
    }

    #[test]
    fn pinned_source_wins_even_when_paused() {
        let cands = [
            c("spotify", SourceKind::Spotify, Some(10)),
            c("ytm", SourceKind::Ytm, None),
        ];
        assert_eq!(pick_id(&cands, Some("ytm"), None).as_deref(), Some("ytm"));
    }

    #[test]
    fn a_missing_pin_falls_through() {
        let cands = [c("ytm", SourceKind::Ytm, None)];
        assert_eq!(
            pick_id(&cands, Some("spotify"), None).as_deref(),
            Some("ytm")
        );
    }

    #[test]
    fn playing_beats_paused_and_newest_playing_wins() {
        let cands = [
            c("spotify", SourceKind::Spotify, None),
            c("ytm", SourceKind::Ytm, Some(5)),
        ];
        assert_eq!(
            pick_id(&cands, None, Some("spotify")).as_deref(),
            Some("ytm")
        );
        let both = [
            c("spotify", SourceKind::Spotify, Some(9)),
            c("ytm", SourceKind::Ytm, Some(5)),
        ];
        assert_eq!(
            pick_id(&both, None, Some("ytm")).as_deref(),
            Some("spotify")
        );
    }

    #[test]
    fn nothing_playing_keeps_the_current_choice() {
        let cands = [
            c("spotify", SourceKind::Spotify, None),
            c("ytm", SourceKind::Ytm, None),
        ];
        assert_eq!(pick_id(&cands, None, Some("ytm")).as_deref(), Some("ytm"));
    }

    #[test]
    fn otherwise_spotify_before_youtube_music() {
        let cands = [
            c("ytm", SourceKind::Ytm, None),
            c("spotify", SourceKind::Spotify, None),
        ];
        assert_eq!(pick_id(&cands, None, None).as_deref(), Some("spotify"));
        assert_eq!(
            pick_id(&cands[..1], None, Some("gone")).as_deref(),
            Some("ytm")
        );
        assert_eq!(pick_id(&[], None, None), None);
    }
}
