//! Metadata debounce.
//!
//! Players announce a track change in pieces: Spotify sent the new timeline
//! ~310 ms before the new title and artist (probe report, finding C), and
//! sometimes fills fields in one at a time. A track therefore only counts once
//! its title and artist have stayed the same for [`SETTLE_MS`].

/// How long title + artist must stay unchanged before a track counts.
pub const SETTLE_MS: i64 = 400;

/// A track's identity as far as metadata goes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Identity {
    pub title: String,
    pub artist: String,
}

impl Identity {
    /// `None` when the player reports neither title nor artist (nothing loaded).
    pub fn from_metadata(title: &str, artist: &str) -> Option<Identity> {
        let (title, artist) = (title.trim(), artist.trim());
        (!title.is_empty() || !artist.is_empty()).then(|| Identity {
            title: title.to_owned(),
            artist: artist.to_owned(),
        })
    }
}

/// Result of feeding the settler.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Settled {
    /// Nothing new.
    No,
    /// The identity changed and has now been stable for [`SETTLE_MS`].
    /// `changed_at_ms` is when it first appeared.
    Yes {
        identity: Option<Identity>,
        changed_at_ms: i64,
    },
}

#[derive(Debug, Default)]
pub struct Settler {
    /// Latest identity seen, `None` = nothing loaded. Meaningless until `seen`.
    candidate: Option<Identity>,
    changed_at_ms: i64,
    /// Last identity reported as settled; `None` until the first settle.
    settled: Option<Option<Identity>>,
    seen: bool,
}

impl Settler {
    /// Feeds the identity read at `now_ms`.
    pub fn observe(&mut self, identity: Option<Identity>, now_ms: i64) -> Settled {
        if !self.seen || identity != self.candidate {
            self.candidate = identity;
            self.changed_at_ms = now_ms;
            self.seen = true;
        }
        self.poll(now_ms)
    }

    /// Settles a pending change once it's old enough (call on timeouts too).
    pub fn poll(&mut self, now_ms: i64) -> Settled {
        if !self.is_pending() || now_ms - self.changed_at_ms < SETTLE_MS {
            return Settled::No;
        }
        self.settled = Some(self.candidate.clone());
        Settled::Yes {
            identity: self.candidate.clone(),
            changed_at_ms: self.changed_at_ms,
        }
    }

    /// When the pending change will settle, if there is one.
    pub fn deadline_ms(&self) -> Option<i64> {
        self.is_pending().then_some(self.changed_at_ms + SETTLE_MS)
    }

    fn is_pending(&self) -> bool {
        self.seen && self.settled.as_ref() != Some(&self.candidate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(title: &str, artist: &str) -> Option<Identity> {
        Identity::from_metadata(title, artist)
    }

    #[test]
    fn empty_metadata_is_no_identity() {
        assert_eq!(Identity::from_metadata(" ", ""), None);
        assert!(Identity::from_metadata("Song", "").is_some());
    }

    #[test]
    fn settles_only_after_the_quiet_period() {
        let mut s = Settler::default();
        assert_eq!(s.observe(id("A", "X"), 1_000), Settled::No);
        assert_eq!(s.deadline_ms(), Some(1_400));
        assert_eq!(s.observe(id("A", "X"), 1_399), Settled::No);
        assert_eq!(
            s.observe(id("A", "X"), 1_400),
            Settled::Yes {
                identity: id("A", "X"),
                changed_at_ms: 1_000
            }
        );
        assert_eq!(s.deadline_ms(), None);
        // Already settled: nothing more to report.
        assert_eq!(s.poll(5_000), Settled::No);
    }

    #[test]
    fn a_change_restarts_the_timer() {
        let mut s = Settler::default();
        s.observe(id("A", "X"), 0);
        s.poll(400);
        // Title first, artist 300 ms later (pieces of one track change).
        assert_eq!(s.observe(id("B", "X"), 1_000), Settled::No);
        assert_eq!(s.observe(id("B", "Y"), 1_300), Settled::No);
        assert_eq!(s.poll(1_650), Settled::No);
        assert_eq!(
            s.poll(1_700),
            Settled::Yes {
                identity: id("B", "Y"),
                changed_at_ms: 1_300
            }
        );
    }

    #[test]
    fn a_flicker_back_to_the_settled_track_is_ignored() {
        let mut s = Settler::default();
        s.observe(id("A", "X"), 0);
        s.poll(400);
        s.observe(id("B", "Y"), 1_000);
        assert_eq!(s.observe(id("A", "X"), 1_100), Settled::No);
        assert_eq!(s.deadline_ms(), None);
        assert_eq!(s.poll(2_000), Settled::No);
    }

    #[test]
    fn clearing_the_metadata_settles_to_nothing() {
        let mut s = Settler::default();
        s.observe(id("A", "X"), 0);
        s.poll(400);
        s.observe(None, 1_000);
        assert_eq!(
            s.poll(1_400),
            Settled::Yes {
                identity: None,
                changed_at_ms: 1_000
            }
        );
    }
}
