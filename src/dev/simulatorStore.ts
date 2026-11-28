// Simulator state (dev builds, Ctrl+Shift+D; PROMPT.md §13): plays a test
// file from fixtures/ on its own clock, so styles can be designed and checked
// without music. While open, it drives the stage through stageOverride.
//
// The files arrive pre-parsed by the real Rust parser: fixtures/parsed/*.json
// are golden files kept in step by src-tauri/tests/fixtures_golden.rs. That
// also lets the stage run in a plain browser, outside the app.

import type { StageContent } from "../engine/director";
import type { Frame } from "../engine/frameLoop";
import { timeSynced, timeUnsynced } from "../lyrics/timing";
import type { LrcLine, LyricsDoc } from "../lyrics/types";
import type { StyleId } from "../scenes/ids";
import { NO_LYRICS_MESSAGE } from "../stage/content";
import { stageOverride } from "../stage/override";

export interface Fixture {
  name: string;
  title: string | null;
  artist: string | null;
  synced: boolean;
  lines: LrcLine[];
  plain: string | null;
}

const modules = import.meta.glob<Fixture>("../../fixtures/parsed/*.json", {
  eager: true,
  import: "default",
});

export const FIXTURES: Fixture[] = Object.values(modules).sort((a, b) =>
  a.name.localeCompare(b.name),
);

/** What the stage shows: the file's lyrics, the same as unsynced text, or nothing. */
export type SimMode = "lyrics" | "unsynced" | "noLyrics";
/** "file": the word tags in the file (if any); "estimated": ignore them. */
export type SimTiming = "file" | "estimated";

export interface SimState {
  open: boolean;
  fixture: string;
  style: StyleId;
  mode: SimMode;
  timing: SimTiming;
  playing: boolean;
  rate: number;
  sizeScale: number;
  /** Song position at `anchorNow` (performance.now() time base). */
  anchorMs: number;
  anchorNow: number;
}

class SimulatorStore {
  private state: SimState = {
    open: false,
    fixture: FIXTURES.find((f) => f.name === "demo-neon-rivers")?.name ?? FIXTURES[0]?.name ?? "",
    style: "driftWall",
    mode: "lyrics",
    timing: "file",
    playing: true,
    rate: 1,
    sizeScale: 1,
    anchorMs: 0,
    anchorNow: 0,
  };
  private content: StageContent = { kind: "blank" };
  private contentKey = "";
  private readonly listeners = new Set<() => void>();

  readonly getState = (): SimState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The song position at `now`; loops at the end of the file. */
  readonly positionAt = (now: number): number => {
    const { playing, anchorMs, anchorNow, rate } = this.state;
    const raw = playing ? anchorMs + (now - anchorNow) * rate : anchorMs;
    const duration = this.duration();
    return ((raw % duration) + duration) % duration;
  };

  private readonly framePosition = (frame: Frame): number => this.positionAt(frame.now);

  fixture(): Fixture | undefined {
    return FIXTURES.find((f) => f.name === this.state.fixture);
  }

  /** The file's length: its last line plus a few seconds (a minute for plain text). */
  duration(): number {
    const fixture = this.fixture();
    if (!fixture) return 30_000;
    if (!fixture.synced) return 60_000;
    const last = fixture.lines[fixture.lines.length - 1]?.startMs ?? 0;
    return Math.max(30_000, last + 8_000);
  }

  /** The first instrumental break in what's shown, if any. */
  firstGap(): { start: number; end: number } | null {
    const content = this.content;
    if (content.kind !== "lyrics") return null;
    return content.doc.lines.find((line) => line.kind === "gap") ?? null;
  }

  toggle(): void {
    this.set({ open: !this.state.open });
  }

  setFixture(fixture: string): void {
    this.set({ fixture, anchorMs: 0, anchorNow: performance.now() });
  }

  setStyle(style: StyleId): void {
    this.set({ style });
  }

  setMode(mode: SimMode): void {
    this.set({ mode });
  }

  setTiming(timing: SimTiming): void {
    this.set({ timing });
  }

  setPlaying(playing: boolean): void {
    const now = performance.now();
    this.set({ playing, anchorMs: this.positionAt(now), anchorNow: now });
  }

  setRate(rate: number): void {
    const now = performance.now();
    this.set({ rate, anchorMs: this.positionAt(now), anchorNow: now });
  }

  setSizeScale(sizeScale: number): void {
    this.set({ sizeScale });
  }

  seek(positionMs: number): void {
    this.set({ anchorMs: Math.max(0, positionMs), anchorNow: performance.now() });
  }

  private set(patch: Partial<SimState>): void {
    this.state = { ...this.state, ...patch };
    this.refreshContent();
    stageOverride.set(
      this.state.open
        ? {
            style: this.state.style,
            content: this.content,
            paused: !this.state.playing,
            position: this.framePosition,
            sizeScale: this.state.sizeScale,
          }
        : null,
    );
    for (const listener of this.listeners) listener();
  }

  /** Rebuilds the timed document only when the file, mode or timing changed. */
  private refreshContent(): void {
    const { fixture: name, mode, timing } = this.state;
    const key = `${name}|${mode}|${timing}`;
    if (key === this.contentKey) return;
    this.contentKey = key;
    const fixture = this.fixture();
    this.content = fixture ? contentFor(fixture, mode, timing, this.duration()) : { kind: "blank" };
  }
}

function contentFor(
  fixture: Fixture,
  mode: SimMode,
  timing: SimTiming,
  durationMs: number,
): StageContent {
  const meta = {
    title: fixture.title ?? fixture.name,
    artist: fixture.artist ?? "Test file",
  };
  if (mode === "noLyrics")
    return { kind: "message", meta: { ...meta, message: NO_LYRICS_MESSAGE } };
  const unsynced = mode === "unsynced" || !fixture.synced;
  const lyricLines = fixture.lines.filter((line) => line.text.trim() !== "");
  const plain = fixture.plain ?? lyricLines.map((line) => line.text).join("\n");
  const entries =
    timing === "estimated"
      ? fixture.lines.map((line) => ({ ...line, words: null, endMs: null }))
      : fixture.lines;
  const exact =
    !unsynced &&
    timing === "file" &&
    lyricLines.length > 0 &&
    lyricLines.every((line) => (line.words?.length ?? 0) > 0);
  const doc: LyricsDoc = {
    trackKey: `sim:${fixture.name}`,
    lyricsKey: `sim:${fixture.name}`,
    synced: !unsynced,
    wordTiming: exact ? "exact" : "estimated",
    offsetMs: 0,
    lines: unsynced ? timeUnsynced(plain, durationMs) : timeSynced(entries, durationMs),
    source: "local",
  };
  return { kind: "lyrics", doc, meta };
}

export const simulator = new SimulatorStore();
