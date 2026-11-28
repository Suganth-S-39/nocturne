//! LRCLIB lookup tool: runs the app's lookup ladder for one song and prints
//! every request, the result and the first lines. No cache, no window: handy
//! to see why a song's lyrics aren't found.
//!
//! Usage (from `src-tauri/`):
//!   cargo run --bin lookup -- "Title" "Artist" [--album "Album"] [--duration 214]

use nocturne_lib::lyrics::lrc;
use nocturne_lib::lyrics::lrclib::{self, Outcome, TrackQuery};
use nocturne_lib::lyrics::normalize;

const USAGE: &str = "usage: lookup \"Title\" \"Artist\" [--album \"Album\"] [--duration SECONDS]";

#[tokio::main]
async fn main() {
    let query = match parse_args() {
        Ok(query) => query,
        Err(message) => {
            eprintln!("{message}\n{USAGE}");
            std::process::exit(2);
        }
    };
    println!("title          : {}", query.title);
    println!("artist         : {}", query.artist);
    println!(
        "clean title    : {}",
        normalize::clean_title(&query.title, &query.artist)
    );
    println!(
        "primary artist : {}",
        normalize::primary_artist(&query.artist)
    );
    println!(
        "lyrics key     : {}",
        normalize::lyrics_key(&query.title, &query.artist)
    );
    println!();

    let user_agent = lrclib::user_agent("Nocturne", env!("CARGO_PKG_VERSION"));
    let client = match lrclib::Client::new(&user_agent) {
        Ok(client) => client,
        Err(error) => {
            eprintln!("couldn't create the HTTP client: {error}");
            std::process::exit(1);
        }
    };
    let mut trace = Vec::new();
    let result = lrclib::find(&client, &query, &mut trace).await;
    for (i, line) in trace.iter().enumerate() {
        println!("{:>2}. {line}", i + 1);
    }
    println!();
    match result {
        Ok(lookup) => {
            let complete = if lookup.complete {
                ""
            } else {
                " (some requests failed)"
            };
            match lookup.outcome {
                Outcome::Synced(record) => {
                    let lines = lrc::parse(record.synced_lyrics.as_deref().unwrap_or_default());
                    println!(
                        "FOUND synced lyrics: LRCLIB #{} \"{}\" / \"{}\", {:?} s, {} lines{complete}",
                        record.id,
                        record.track_name,
                        record.artist_name,
                        record.duration,
                        lines.len()
                    );
                    for line in lines.iter().filter(|l| !l.text.is_empty()).take(6) {
                        println!("   [{:>6} ms] {}", line.start_ms, line.text);
                    }
                }
                Outcome::Plain(record) => println!(
                    "FOUND plain lyrics only (unsynced): LRCLIB #{} \"{}\"{complete}",
                    record.id, record.track_name
                ),
                Outcome::Instrumental(record) => {
                    println!(
                        "INSTRUMENTAL: LRCLIB #{} \"{}\"",
                        record.id, record.track_name
                    )
                }
                Outcome::NotFound => println!("NOT FOUND on LRCLIB"),
            }
        }
        Err(error) => println!("ERROR: {error}"),
    }
}

fn parse_args() -> Result<TrackQuery, String> {
    let mut positional = Vec::new();
    let mut album = None;
    let mut duration_ms = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--album" => album = Some(args.next().ok_or("--album needs a value")?),
            "--duration" => {
                let seconds: f64 = args
                    .next()
                    .ok_or("--duration needs a value")?
                    .parse()
                    .map_err(|_| "--duration must be a number of seconds")?;
                duration_ms = Some((seconds * 1_000.0).round() as i64);
            }
            "-h" | "--help" => return Err("LRCLIB lookup".into()),
            _ => positional.push(arg),
        }
    }
    match <[String; 2]>::try_from(positional) {
        Ok([title, artist]) => Ok(TrackQuery {
            title,
            artist,
            album,
            duration_ms,
        }),
        Err(_) => Err("give exactly a title and an artist".into()),
    }
}
