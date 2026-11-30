//! LRCLIB client and the lookup ladder (PROMPT.md §5).
//!
//! LRCLIB (https://lrclib.net/docs) is a free, open database of synced
//! lyrics. Its etiquette, followed here: identify the app in the User-Agent,
//! send requests one at a time with a short pause between them, and honour
//! `Retry-After` on 429. Each request times out after 6 s; network and
//! server errors are retried twice with backoff.
//!
//! The ladder stops at the first well-timed synced result:
//!  1. exact `get` with album and length,  2. `get` without the album,
//!  3. `search` by title + artist (length within 3 s, closest wins),
//!  4. steps 1–3 again with the cleaned title and the primary artist,
//!  5. `get` and `search` with the main title, before a " - " subtitle
//!     ("Song - The Something Mix" is often filed as "Song"),
//!  6. a free-text `search`.
//!
//! Synced lyrics whose timing is broken (`quality`: lines nobody could sing,
//! or a pile-up in the last seconds) don't stop the ladder; they're used only
//! if nothing better turns up (DECISIONS.md D-066). Plain-only lyrics, then
//! an "instrumental" answer, are the last fallbacks (LRCLIB has mis-flagged
//! instrumentals).

use std::fmt;
use std::future::Future;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;

use super::{normalize, quality};

pub const BASE_URL: &str = "https://lrclib.net";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(6);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(4);
const RETRY_DELAYS: [Duration; 2] = [Duration::from_millis(500), Duration::from_millis(1_500)];
const MAX_RETRY_AFTER: Duration = Duration::from_secs(10);
/// LRCLIB asks for 200–500 ms between requests.
pub const PAUSE_BETWEEN_REQUESTS: Duration = Duration::from_millis(250);
/// Search results within this many seconds of the track's length qualify.
pub const DURATION_TOLERANCE_S: f64 = 3.0;

/// One LRCLIB lyrics record (fields we use).
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    pub id: i64,
    pub track_name: String,
    pub artist_name: String,
    pub album_name: Option<String>,
    /// Seconds.
    pub duration: Option<f64>,
    pub instrumental: bool,
    pub plain_lyrics: Option<String>,
    pub synced_lyrics: Option<String>,
}

impl Record {
    pub fn has_synced(&self) -> bool {
        self.synced_lyrics
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
    }

    pub fn has_plain(&self) -> bool {
        self.plain_lyrics
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty())
    }
}

/// What the player told us about the track.
#[derive(Clone, Debug, PartialEq)]
pub struct TrackQuery {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    Synced(Record),
    /// Only plain lyrics exist: shown unsynced.
    Plain(Record),
    Instrumental(Record),
    NotFound,
}

/// The result of a ladder run.
#[derive(Clone, Debug, PartialEq)]
pub struct Lookup {
    pub outcome: Outcome,
    /// `false` if some requests failed, so a better answer may exist: such
    /// results are shown but not cached.
    pub complete: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ApiError {
    /// No connection, DNS failure, timeout…
    Network(String),
    /// LRCLIB answered 5xx.
    Server(u16),
    /// LRCLIB answered 429 and asked us to wait.
    RateLimited { retry_after_ms: u64 },
    /// Anything else: a refused request or an unreadable answer.
    Unexpected(String),
}

impl ApiError {
    fn retry_delay(&self, attempt: usize) -> Option<Duration> {
        match self {
            ApiError::Network(_) | ApiError::Server(_) => Some(RETRY_DELAYS[attempt]),
            ApiError::RateLimited { retry_after_ms } => {
                let wait = Duration::from_millis(*retry_after_ms).min(MAX_RETRY_AFTER);
                Some(wait + wait.mul_f64(jitter_fraction() * 0.3))
            }
            ApiError::Unexpected(_) => None,
        }
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ApiError::Network(detail) => write!(f, "Couldn't reach LRCLIB ({detail})."),
            ApiError::Server(code) => write!(f, "LRCLIB is having trouble (HTTP {code})."),
            ApiError::RateLimited { .. } => write!(f, "LRCLIB asked us to slow down."),
            ApiError::Unexpected(detail) => write!(f, "Unexpected answer from LRCLIB ({detail})."),
        }
    }
}

/// One request to LRCLIB.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Request {
    Get {
        track: String,
        artist: String,
        album: Option<String>,
        duration_s: Option<u32>,
    },
    Search {
        track: String,
        artist: String,
    },
    Text {
        q: String,
    },
}

impl fmt::Display for Request {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Request::Get {
                track,
                artist,
                album,
                duration_s,
            } => {
                write!(f, "get \"{track}\" / \"{artist}\"")?;
                if let Some(album) = album {
                    write!(f, " / album \"{album}\"")?;
                }
                if let Some(d) = duration_s {
                    write!(f, " / {d} s")?;
                }
                Ok(())
            }
            Request::Search { track, artist } => write!(f, "search \"{track}\" / \"{artist}\""),
            Request::Text { q } => write!(f, "search q=\"{q}\""),
        }
    }
}

/// Sends one request. "Not found" is `Ok(vec![])`; `get` gives 0 or 1
/// record. A trait so tests can replace the network.
pub trait Api {
    fn send(&self, request: &Request)
    -> impl Future<Output = Result<Vec<Record>, ApiError>> + Send;
}

/// "Nocturne v0.1.0 (<repository>)". LRCLIB asks apps to identify
/// themselves; the link appears once `repository` is set in Cargo.toml.
pub fn user_agent(app_name: &str, version: &str) -> String {
    match env!("CARGO_PKG_REPOSITORY") {
        "" => format!("{app_name} v{version}"),
        repo => format!("{app_name} v{version} ({repo})"),
    }
}

/// The real LRCLIB over HTTPS.
pub struct Client {
    http: reqwest::Client,
    base: String,
}

impl Client {
    pub fn new(user_agent: &str) -> reqwest::Result<Client> {
        let http = reqwest::Client::builder()
            .user_agent(user_agent)
            .timeout(REQUEST_TIMEOUT)
            .connect_timeout(CONNECT_TIMEOUT)
            .build()?;
        Ok(Client {
            http,
            base: BASE_URL.to_owned(),
        })
    }

    async fn send_once(&self, request: &Request) -> Result<Vec<Record>, ApiError> {
        let (path, query) = match request {
            Request::Get {
                track,
                artist,
                album,
                duration_s,
            } => {
                let mut query = vec![
                    ("track_name", track.clone()),
                    ("artist_name", artist.clone()),
                ];
                if let Some(album) = album {
                    query.push(("album_name", album.clone()));
                }
                if let Some(d) = duration_s {
                    query.push(("duration", d.to_string()));
                }
                ("/api/get", query)
            }
            Request::Search { track, artist } => (
                "/api/search",
                vec![
                    ("track_name", track.clone()),
                    ("artist_name", artist.clone()),
                ],
            ),
            Request::Text { q } => ("/api/search", vec![("q", q.clone())]),
        };
        let response = self
            .http
            .get(format!("{}{path}", self.base))
            .query(&query)
            .send()
            .await
            .map_err(|e| ApiError::Network(describe(&e)))?;
        match response.status().as_u16() {
            200 => {
                let records = if matches!(request, Request::Get { .. }) {
                    response.json::<Record>().await.map(|r| vec![r])
                } else {
                    response.json::<Vec<Record>>().await
                };
                records.map_err(|e| ApiError::Unexpected(describe(&e)))
            }
            404 => Ok(Vec::new()),
            429 => {
                let seconds = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.trim().parse::<u64>().ok())
                    .unwrap_or(2);
                Err(ApiError::RateLimited {
                    retry_after_ms: seconds * 1_000,
                })
            }
            code if code >= 500 => Err(ApiError::Server(code)),
            code => Err(ApiError::Unexpected(format!("HTTP {code}"))),
        }
    }
}

impl Api for Client {
    async fn send(&self, request: &Request) -> Result<Vec<Record>, ApiError> {
        let mut attempt = 0;
        loop {
            match self.send_once(request).await {
                Err(error) if attempt < RETRY_DELAYS.len() => match error.retry_delay(attempt) {
                    Some(delay) => {
                        tokio::time::sleep(delay).await;
                        attempt += 1;
                    }
                    None => return Err(error),
                },
                result => return result,
            }
        }
    }
}

/// The requests to try, in order, without repeats.
pub fn ladder(track: &TrackQuery) -> Vec<Request> {
    let duration_s = track
        .duration_ms
        .map(|ms| ((ms + 500) / 1_000) as u32)
        .filter(|s| (1..=3_600).contains(s));
    let album = track.album.clone().filter(|a| !a.trim().is_empty());
    let clean_title = normalize::clean_title(&track.title, &track.artist);
    let primary = normalize::primary_artist(&track.artist);

    let mut list = Vec::new();
    let rounds = [
        (
            track.title.trim().to_owned(),
            track.artist.trim().to_owned(),
        ),
        (clean_title.clone(), primary.clone()),
    ];
    for (title, artist) in rounds {
        if title.is_empty() || artist.is_empty() {
            continue;
        }
        if let (Some(album), Some(d)) = (&album, duration_s) {
            push_unique(
                &mut list,
                Request::Get {
                    track: title.clone(),
                    artist: artist.clone(),
                    album: Some(album.clone()),
                    duration_s: Some(d),
                },
            );
        }
        if duration_s.is_some() {
            push_unique(
                &mut list,
                Request::Get {
                    track: title.clone(),
                    artist: artist.clone(),
                    album: None,
                    duration_s,
                },
            );
        }
        push_unique(
            &mut list,
            Request::Search {
                track: title,
                artist,
            },
        );
    }
    // The main title, without a " - " subtitle: the length check (3 s) keeps
    // other versions out.
    let base = normalize::base_title(&track.title, &track.artist);
    if !base.is_empty() && base != clean_title && !primary.is_empty() {
        if duration_s.is_some() {
            push_unique(
                &mut list,
                Request::Get {
                    track: base.clone(),
                    artist: primary.clone(),
                    album: None,
                    duration_s,
                },
            );
        }
        push_unique(
            &mut list,
            Request::Search {
                track: base,
                artist: primary.clone(),
            },
        );
    }
    if !clean_title.is_empty() {
        push_unique(
            &mut list,
            Request::Text {
                q: format!("{primary} {clean_title}").trim().to_owned(),
            },
        );
    }
    list
}

/// Runs the ladder against LRCLIB, pausing between requests as asked.
pub async fn find<A: Api>(
    api: &A,
    track: &TrackQuery,
    trace: &mut Vec<String>,
) -> Result<Lookup, ApiError> {
    find_with_pause(api, track, PAUSE_BETWEEN_REQUESTS, trace).await
}

/// [`find`] with a configurable pause (tests use zero).
pub async fn find_with_pause<A: Api>(
    api: &A,
    track: &TrackQuery,
    pause: Duration,
    trace: &mut Vec<String>,
) -> Result<Lookup, ApiError> {
    // Fallbacks, used only if no synced lyrics turn up (PROMPT.md §5 steps 6
    // and 7). An "instrumental" record isn't trusted to end the search: LRCLIB
    // has mis-flagged copies of popular songs that also have synced lyrics.
    // Synced lyrics with broken timing are kept too, ahead of the other
    // fallbacks, while the ladder looks for better-timed ones.
    let mut rough: Option<Record> = None;
    let mut plain: Option<Record> = None;
    let mut instrumental: Option<Record> = None;
    let mut error: Option<ApiError> = None;
    for (i, request) in ladder(track).iter().enumerate() {
        if i > 0 && !pause.is_zero() {
            tokio::time::sleep(pause).await;
        }
        match api.send(request).await {
            Ok(records) => {
                let choice = choose(&records, track, matches!(request, Request::Get { .. }));
                trace.push(format!(
                    "{request} -> {}",
                    describe_choice(&records, &choice, track)
                ));
                match choice {
                    Some(Outcome::Synced(r)) if timing_broken(&r, track) => {
                        rough.get_or_insert(r);
                    }
                    Some(Outcome::Synced(r)) => return Ok(definitive(Outcome::Synced(r))),
                    Some(Outcome::Plain(r)) => {
                        plain.get_or_insert(r);
                    }
                    Some(Outcome::Instrumental(r)) => {
                        instrumental.get_or_insert(r);
                    }
                    _ => {}
                }
            }
            Err(e) => {
                trace.push(format!("{request} -> {e}"));
                error = Some(e);
            }
        }
    }
    let fallback = rough
        .map(Outcome::Synced)
        .or(plain.map(Outcome::Plain))
        .or(instrumental.map(Outcome::Instrumental));
    match (fallback, error) {
        (Some(outcome), error) => Ok(Lookup {
            outcome,
            complete: error.is_none(),
        }),
        (None, Some(e)) => Err(e),
        (None, None) => Ok(definitive(Outcome::NotFound)),
    }
}

fn definitive(outcome: Outcome) -> Lookup {
    Lookup {
        outcome,
        complete: true,
    }
}

/// Picks the best record for the track: well-timed synced lyrics with the
/// closest length, then badly timed synced ones, then plain, then
/// instrumental. Search results must also name the song (its full or main
/// title).
fn choose(records: &[Record], track: &TrackQuery, from_get: bool) -> Option<Outcome> {
    let target = track.duration_ms.map(|ms| ms as f64 / 1_000.0);
    let distance = |r: &Record| match (target, r.duration) {
        (Some(t), Some(d)) => (t - d).abs(),
        _ => 0.0,
    };
    let base = normalize::base_title(&track.title, &track.artist);
    let fits = |r: &&Record| {
        let titled = |title: &str| {
            normalize::titles_match(&r.track_name, &r.artist_name, title, &track.artist)
        };
        let named = from_get
            || ((titled(&track.title) || titled(&base))
                && normalize::artists_match(&track.artist, &r.artist_name));
        named && distance(r) <= DURATION_TOLERANCE_S
    };
    let candidates: Vec<&Record> = records.iter().filter(fits).collect();
    let closest = |keep: &dyn Fn(&Record) -> bool| {
        candidates
            .iter()
            .filter(|r| keep(r))
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
            .map(|r| (*r).clone())
    };
    if let Some(r) = closest(&|r| r.has_synced() && !timing_broken(r, track)) {
        return Some(Outcome::Synced(r));
    }
    if let Some(r) = closest(&Record::has_synced) {
        return Some(Outcome::Synced(r));
    }
    if let Some(r) = closest(&Record::has_plain) {
        return Some(Outcome::Plain(r));
    }
    candidates
        .iter()
        .find(|r| r.instrumental)
        .map(|r| Outcome::Instrumental((*r).clone()))
}

/// Whether a record's synced lyrics are timed too badly to use while better
/// ones may exist, judged by the player's length (or LRCLIB's).
pub fn timing_broken(record: &Record, track: &TrackQuery) -> bool {
    let length = track
        .duration_ms
        .or_else(|| record.duration.map(|d| (d * 1_000.0).round() as i64));
    record
        .synced_lyrics
        .as_deref()
        .is_some_and(|text| quality::is_broken(text, length))
}

fn describe_choice(records: &[Record], choice: &Option<Outcome>, track: &TrackQuery) -> String {
    match choice {
        Some(Outcome::Synced(r)) if timing_broken(r, track) => {
            format!("synced lyrics (#{}) but badly timed: looking further", r.id)
        }
        Some(Outcome::Synced(r)) => format!("synced lyrics (#{})", r.id),
        Some(Outcome::Plain(r)) => format!("plain lyrics only (#{})", r.id),
        Some(Outcome::Instrumental(r)) => format!("instrumental (#{})", r.id),
        _ if records.is_empty() => "not found".into(),
        _ => format!("{} result(s), none match", records.len()),
    }
}

fn push_unique(list: &mut Vec<Request>, request: Request) {
    if !list.contains(&request) {
        list.push(request);
    }
}

fn describe(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "timed out".into()
    } else if error.is_connect() {
        "no connection".into()
    } else {
        error.to_string()
    }
}

/// 0..1 from the clock's nanoseconds: enough to spread out retries.
fn jitter_fraction() -> f64 {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    f64::from(nanos % 1_000) / 1_000.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    /// Answers from a table; anything else is "not found".
    #[derive(Default)]
    struct FakeApi {
        answers: HashMap<Request, Result<Vec<Record>, ApiError>>,
        calls: Mutex<Vec<Request>>,
    }

    impl Api for FakeApi {
        fn send(
            &self,
            request: &Request,
        ) -> impl Future<Output = Result<Vec<Record>, ApiError>> + Send {
            self.calls.lock().unwrap().push(request.clone());
            let answer = self.answers.get(request).cloned().unwrap_or(Ok(Vec::new()));
            async move { answer }
        }
    }

    fn track() -> TrackQuery {
        TrackQuery {
            title: "Kesariya (From \"Brahmastra\")".into(),
            artist: "Arijit Singh, Pritam".into(),
            album: Some("Brahmastra".into()),
            duration_ms: Some(268_400),
        }
    }

    fn record(id: i64, title: &str, duration: f64, synced: bool, plain: bool) -> Record {
        Record {
            id,
            track_name: title.into(),
            artist_name: "Arijit Singh".into(),
            album_name: None,
            duration: Some(duration),
            instrumental: false,
            plain_lyrics: plain.then(|| "words".into()),
            synced_lyrics: synced.then(|| "[00:01.00]words".into()),
        }
    }

    fn get(title: &str, artist: &str, album: Option<&str>) -> Request {
        Request::Get {
            track: title.into(),
            artist: artist.into(),
            album: album.map(Into::into),
            duration_s: Some(268),
        }
    }

    async fn run(api: &FakeApi, track: &TrackQuery) -> Result<Lookup, ApiError> {
        find_with_pause(api, track, Duration::ZERO, &mut Vec::new()).await
    }

    #[test]
    fn ladder_order_follows_the_spec() {
        let raw_title = "Kesariya (From \"Brahmastra\")";
        assert_eq!(
            ladder(&track()),
            vec![
                get(raw_title, "Arijit Singh, Pritam", Some("Brahmastra")),
                get(raw_title, "Arijit Singh, Pritam", None),
                Request::Search {
                    track: raw_title.into(),
                    artist: "Arijit Singh, Pritam".into()
                },
                get("Kesariya", "Arijit Singh", Some("Brahmastra")),
                get("Kesariya", "Arijit Singh", None),
                Request::Search {
                    track: "Kesariya".into(),
                    artist: "Arijit Singh".into()
                },
                Request::Text {
                    q: "Arijit Singh Kesariya".into()
                },
            ]
        );
    }

    #[test]
    fn clean_metadata_is_not_asked_twice_and_no_length_means_no_get() {
        let plain = TrackQuery {
            title: "Song".into(),
            artist: "Artist".into(),
            album: None,
            duration_ms: None,
        };
        assert_eq!(
            ladder(&plain),
            vec![
                Request::Search {
                    track: "Song".into(),
                    artist: "Artist".into()
                },
                Request::Text {
                    q: "Artist Song".into()
                },
            ]
        );
    }

    #[tokio::test]
    async fn stops_at_the_first_synced_result() {
        let mut api = FakeApi::default();
        let first = ladder(&track())[0].clone();
        api.answers
            .insert(first, Ok(vec![record(1, "Kesariya", 268.0, true, true)]));
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 1));
        assert!(lookup.complete);
        assert_eq!(api.calls.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn search_picks_the_named_synced_record_with_the_closest_length() {
        let mut api = FakeApi::default();
        let search = ladder(&track())[2].clone();
        api.answers.insert(
            search,
            Ok(vec![
                record(1, "Some Other Song", 268.0, true, true),
                record(2, "Kesariya", 268.0, false, true),
                record(3, "Kesariya", 275.0, true, true), // 6.6 s off
                record(4, "Kesariya (From \"Brahmastra\")", 266.0, true, true),
                record(5, "Kesariya", 270.0, true, true),
            ]),
        );
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 5));
    }

    #[tokio::test]
    async fn plain_lyrics_are_a_fallback_while_synced_ones_are_sought() {
        let mut api = FakeApi::default();
        let steps = ladder(&track());
        api.answers.insert(
            steps[0].clone(),
            Ok(vec![record(1, "Kesariya", 268.0, false, true)]),
        );
        api.answers.insert(
            steps[5].clone(),
            Ok(vec![record(2, "Kesariya", 268.0, true, true)]),
        );
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 2));

        let mut only_plain = FakeApi::default();
        only_plain.answers.insert(
            steps[0].clone(),
            Ok(vec![record(1, "Kesariya", 268.0, false, true)]),
        );
        let lookup = run(&only_plain, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Plain(ref r) if r.id == 1));
        assert!(lookup.complete);
        assert_eq!(only_plain.calls.lock().unwrap().len(), 7);
    }

    #[tokio::test]
    async fn instrumental_is_only_a_last_resort() {
        let steps = ladder(&track());
        let mut instrumental = record(1, "Kesariya", 268.0, false, false);
        instrumental.instrumental = true;

        // Nothing else anywhere: instrumental, after the whole ladder.
        let mut api = FakeApi::default();
        api.answers
            .insert(steps[1].clone(), Ok(vec![instrumental.clone()]));
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Instrumental(_)));
        assert_eq!(api.calls.lock().unwrap().len(), steps.len());

        // A mis-flagged instrumental (seen on LRCLIB for "Tum Hi Ho") must not
        // hide real synced lyrics further down the ladder.
        api.answers.insert(
            steps[2].clone(),
            Ok(vec![record(2, "Kesariya", 268.0, true, true)]),
        );
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 2));

        // Plain lyrics beat an instrumental answer.
        let mut plain_too = FakeApi::default();
        plain_too
            .answers
            .insert(steps[0].clone(), Ok(vec![instrumental]));
        plain_too.answers.insert(
            steps[4].clone(),
            Ok(vec![record(3, "Kesariya", 268.0, false, true)]),
        );
        let lookup = run(&plain_too, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Plain(ref r) if r.id == 3));
    }

    #[tokio::test]
    async fn nothing_anywhere_is_not_found() {
        let api = FakeApi::default();
        let lookup = run(&api, &track()).await.unwrap();
        assert_eq!(lookup.outcome, Outcome::NotFound);
        assert!(lookup.complete);
    }

    #[tokio::test]
    async fn errors_are_never_reported_as_not_found() {
        let mut api = FakeApi::default();
        api.answers.insert(
            ladder(&track())[3].clone(),
            Err(ApiError::Network("no connection".into())),
        );
        assert!(run(&api, &track()).await.is_err());

        // A plain fallback is still shown, but marked incomplete (not cached).
        let steps = ladder(&track());
        api.answers.insert(
            steps[0].clone(),
            Ok(vec![record(1, "Kesariya", 268.0, false, true)]),
        );
        let lookup = run(&api, &track()).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Plain(_)));
        assert!(!lookup.complete);
    }

    #[test]
    fn user_agent_names_the_app() {
        assert!(user_agent("Nocturne", "0.1.0").starts_with("Nocturne v0.1.0"));
    }

    /// A song with a " - " subtitle, like LRCLIB files under the plain title.
    fn subtitled() -> TrackQuery {
        TrackQuery {
            title: "Neon Rivers - The Midnight Mix Of Love".into(),
            artist: "Someone".into(),
            album: Some("Neon Rivers (The Midnight Mix Of Love)".into()),
            duration_ms: Some(259_300),
        }
    }

    /// Synced lyrics: well timed, or an unfinished sync piled into the end.
    fn synced(id: i64, title: &str, well_timed: bool) -> Record {
        let line = "one two three four five six";
        let lrc = if well_timed {
            format!("[00:04.80]{line}\n[00:11.00]{line}\n[04:13.00]{line}")
        } else {
            format!(
                "[00:20.00]{line}\n[04:16.40]{line}\n[04:16.70]{line}\n[04:17.10]{line}\n[04:17.40]{line}"
            )
        };
        Record {
            id,
            track_name: title.into(),
            artist_name: "Someone".into(),
            album_name: None,
            duration: Some(259.0),
            instrumental: false,
            plain_lyrics: Some("words".into()),
            synced_lyrics: Some(lrc),
        }
    }

    #[test]
    fn a_dash_subtitle_adds_a_main_title_round() {
        let steps = ladder(&subtitled());
        let main_get = Request::Get {
            track: "Neon Rivers".into(),
            artist: "Someone".into(),
            album: None,
            duration_s: Some(259),
        };
        let main_search = Request::Search {
            track: "Neon Rivers".into(),
            artist: "Someone".into(),
        };
        let at = |r: &Request| steps.iter().position(|s| s == r).unwrap();
        assert!(at(&main_get) < at(&main_search));
        // Before the free-text search, which stays last.
        assert!(matches!(steps.last(), Some(Request::Text { .. })));
        assert_eq!(at(&main_search), steps.len() - 2);
    }

    #[tokio::test]
    async fn badly_timed_lyrics_dont_stop_the_search() {
        let track = subtitled();
        let steps = ladder(&track);
        let mut api = FakeApi::default();
        // The exact match is badly timed (seen on LRCLIB)…
        api.answers
            .insert(steps[0].clone(), Ok(vec![synced(1, &track.title, false)]));
        // …while the plain-titled entries further down are fine.
        api.answers.insert(
            steps[steps.len() - 2].clone(),
            Ok(vec![
                synced(2, "Neon Rivers", false),
                synced(3, "Neon Rivers", true),
            ]),
        );
        let mut trace = Vec::new();
        let lookup = find_with_pause(&api, &track, Duration::ZERO, &mut trace)
            .await
            .unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 3));
        assert!(lookup.complete);
        assert!(trace[0].contains("badly timed"));
    }

    #[tokio::test]
    async fn badly_timed_lyrics_still_beat_plain_ones() {
        let track = subtitled();
        let steps = ladder(&track);
        let mut api = FakeApi::default();
        api.answers
            .insert(steps[0].clone(), Ok(vec![synced(1, &track.title, false)]));
        let mut plain = synced(2, "Neon Rivers", true);
        plain.synced_lyrics = None;
        api.answers.insert(steps[2].clone(), Ok(vec![plain]));
        let lookup = run(&api, &track).await.unwrap();
        assert!(matches!(lookup.outcome, Outcome::Synced(ref r) if r.id == 1));
        assert!(lookup.complete);
        assert_eq!(api.calls.lock().unwrap().len(), steps.len());
    }
}
