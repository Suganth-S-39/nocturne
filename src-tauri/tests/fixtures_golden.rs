//! Golden files for the LRC parser. Every lyrics file in the repo's
//! `fixtures/` folder is parsed and compared with its JSON twin in
//! `fixtures/parsed/`. The dev simulator (Ctrl+Shift+D) plays those JSON
//! files, so it shows exactly what the real parser produces, even when the
//! frontend runs in a plain browser. After an intended parser change,
//! regenerate them with `UPDATE_GOLDEN=1 cargo test --test fixtures_golden`
//! and review the diff.

use std::fs;
use std::path::{Path, PathBuf};

use nocturne_lib::lyrics::lrc;
use serde_json::{Value, json};

fn fixtures_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures")
}

/// What the simulator needs from one fixture file.
fn golden(name: &str, text: &str) -> Value {
    let lines = lrc::parse(text);
    let synced = lrc::is_synced(&lines);
    json!({
        "name": name,
        "title": tag(text, "ti"),
        "artist": tag(text, "ar"),
        "synced": synced,
        "lines": if synced { serde_json::to_value(&lines).unwrap() } else { json!([]) },
        "plain": if synced { Value::Null } else { Value::String(lrc::plain_text(text)) },
    })
}

/// The value of a metadata tag such as `[ti:Title]`.
fn tag(text: &str, key: &str) -> Value {
    let prefix = format!("[{key}:");
    text.lines()
        .find_map(|line| line.trim().strip_prefix(&prefix)?.strip_suffix(']'))
        .map_or(Value::Null, |value| Value::String(value.trim().to_owned()))
}

#[test]
fn fixtures_match_their_golden_json() {
    let dir = fixtures_dir();
    let update = std::env::var_os("UPDATE_GOLDEN").is_some();
    let mut paths: Vec<PathBuf> = fs::read_dir(&dir)
        .expect("fixtures/ exists")
        .map(|entry| entry.unwrap().path())
        .filter(|path| {
            matches!(
                path.extension().and_then(|e| e.to_str()),
                Some("lrc" | "txt")
            )
        })
        .collect();
    paths.sort();
    assert!(
        paths.len() >= 6,
        "expected the fixture files in {}",
        dir.display()
    );

    for path in paths {
        let name = path.file_stem().unwrap().to_str().unwrap();
        let actual = golden(name, &fs::read_to_string(&path).unwrap());
        let golden_path = dir.join("parsed").join(format!("{name}.json"));
        if update {
            fs::create_dir_all(golden_path.parent().unwrap()).unwrap();
            let pretty = serde_json::to_string_pretty(&actual).unwrap();
            fs::write(&golden_path, pretty + "\n").unwrap();
            continue;
        }
        let expected: Value = fs::read_to_string(&golden_path)
            .map(|text| serde_json::from_str(&text).expect("golden file is JSON"))
            .unwrap_or_else(|_| {
                panic!(
                    "{} is missing; run UPDATE_GOLDEN=1 cargo test --test fixtures_golden",
                    golden_path.display()
                )
            });
        assert_eq!(
            actual, expected,
            "{name}: the parser's output changed. If that's intended, regenerate with \
             UPDATE_GOLDEN=1 cargo test --test fixtures_golden"
        );
    }
}
