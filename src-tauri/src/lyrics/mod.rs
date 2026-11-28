//! Lyrics pipeline (PROMPT.md §5–6): find time-stamped lyrics for the playing
//! song, keep them, and hand them to the frontend.
//!
//! For each song: your own dropped `.lrc` file (`overrides`), then the local
//! cache (`cache`, SQLite), then LRCLIB (`lrclib`, the lookup ladder).
//! `normalize` cleans titles and artists for matching and builds the lyrics
//! key; `lrc` parses LRC text. `service` runs it all off the UI thread and
//! emits `lyrics://loaded` (`payload`); `commands` are the Tauri commands.
//! Word timing is estimated in the frontend (DECISIONS.md D-024).

pub mod cache;
pub mod commands;
pub mod lrc;
pub mod lrclib;
pub mod normalize;
pub mod overrides;
pub mod payload;
pub mod service;
