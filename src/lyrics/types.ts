// Lyrics types. The payloads mirror the Rust lyrics service
// (src-tauri/src/lyrics/payload.rs and lrc.rs) by hand: keep them in sync.
// LyricsDoc / Line / Word are the timed document every scene reads
// (PROMPT.md §7).

export type LyricsStatus = "loading" | "found" | "notFound" | "instrumental" | "error" | "skipped";
export type LyricsSource = "lrclib" | "local" | "cache";

export interface LrcWord {
  startMs: number;
  text: string;
}

export interface LrcLine {
  startMs: number;
  /** Empty for a gap marker. */
  text: string;
  /** Exact word timing, when the LRC had word tags. */
  words: LrcWord[] | null;
  /** When the last word ends, if the LRC says so. */
  endMs: number | null;
}

export interface LyricsPayload {
  /** The playing track (matches TrackInfo.trackKey). */
  trackKey: string;
  /** The song in the cache and in your own .lrc files. */
  lyricsKey: string;
  status: LyricsStatus;
  source: LyricsSource | null;
  /** true: `lines` are timed. false: `plain` holds untimed text. */
  synced: boolean;
  lines: LrcLine[];
  plain: string | null;
  /** Your sync offset for this song, ms (+ = lyrics earlier). */
  offsetMs: number;
  /** Who set it: auto-sync, you, or nobody yet. */
  offsetSource: "auto" | "manual" | null;
  lrclibId: number | null;
  message: string | null;
}

export interface LyricsNotice {
  message: string;
  isError: boolean;
}

export const LYRICS_EVENTS = {
  loaded: "lyrics://loaded",
  notice: "lyrics://notice",
} as const;

/** One word, timed in song milliseconds (PROMPT.md §7). */
export interface Word {
  /** Display text, punctuation kept. */
  text: string;
  start: number;
  end: number;
  /** 0..1: drives size/weight variation in the scenes. */
  emphasis: number;
  /** Icon id from the word-icon map (Phase 5). */
  icon?: string;
  /** Whether a space follows in the original text (none in Japanese/Chinese). */
  spaceAfter: boolean;
}

export interface Line {
  start: number;
  end: number;
  text: string;
  words: Word[];
  /** "gap" = an instrumental break of 5 s or more. */
  kind: "lyric" | "gap";
}

export interface LyricsDoc {
  trackKey: string;
  lyricsKey: string;
  synced: boolean;
  wordTiming: "exact" | "estimated";
  /** Your sync offset, ms: lyrics time = song position + offsetMs. */
  offsetMs: number;
  lines: Line[];
  source: LyricsSource;
}
