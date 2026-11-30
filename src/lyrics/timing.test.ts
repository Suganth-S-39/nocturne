// Tests for the lyrics timing model (PROMPT.md §7) and locate().
import { describe, expect, it } from "vitest";
import {
  GAP_MIN_MS,
  LINE_EXTRA_MS,
  SYLLABLE_MS,
  buildLyricsDoc,
  locate,
  timeSynced,
  timeUnsynced,
} from "./timing";
import type { LrcLine, LyricsPayload } from "./types";

const line = (startMs: number, text: string): LrcLine => ({
  startMs,
  text,
  words: null,
  endMs: null,
});

function payload(lines: LrcLine[], extra: Partial<LyricsPayload> = {}): LyricsPayload {
  return {
    trackKey: "t",
    lyricsKey: "k",
    status: "found",
    source: "lrclib",
    synced: true,
    lines,
    plain: null,
    offsetMs: 0,
    offsetSource: null,
    lrclibId: 1,
    message: null,
    ...extra,
  };
}

// The demo fixture (fixtures/demo-neon-rivers.lrc), as the Rust parser returns it.
const DEMO: LrcLine[] = [
  line(4_000, "Neon rivers run beneath the rain"),
  line(8_200, "I count the stars to say your name"),
  line(12_500, "Hold the moment, let the city sleep"),
  line(16_800, "Every secret is a song to keep"),
  line(21_000, ""),
  line(30_000, "Silver tides are drifting through the glow"),
  line(34_100, "Echoes rising from the streets below"),
];

describe("timeSynced", () => {
  const lines = timeSynced(DEMO, 50_000);
  const lyrics = lines.filter((l) => l.kind === "lyric");

  it("keeps every lyric line, in order, starting on its timestamp", () => {
    expect(lyrics.map((l) => l.start)).toEqual([4_000, 8_200, 12_500, 16_800, 30_000, 34_100]);
  });

  it("sings a line for 350 ms a syllable plus 400 ms when there's room", () => {
    // I·count·the·stars·to·say·your·name = 8 syllables, window 4.3 s.
    const l = lyrics[1];
    expect(l.end - l.start).toBeCloseTo(8 * SYLLABLE_MS + LINE_EXTRA_MS, 6);
  });

  it("never runs into the next line", () => {
    for (const [i, l] of lyrics.entries()) {
      const next = lyrics[i + 1];
      if (next) expect(l.end).toBeLessThanOrEqual(next.start);
    }
  });

  it("times words in order, inside their line", () => {
    for (const l of lyrics) {
      expect(l.words[0].start).toBe(l.start);
      for (const [j, w] of l.words.entries()) {
        expect(w.end).toBeGreaterThan(w.start);
        expect(w.end).toBeLessThanOrEqual(l.end + 1e-9);
        if (j > 0) expect(w.start).toBeGreaterThanOrEqual(l.words[j - 1].end - 1e-9);
      }
    }
  });

  it("leaves a breath after a comma", () => {
    const hold = lyrics[2];
    const comma = hold.words.findIndex((w) => w.text === "moment,");
    expect(hold.words[comma + 1].start - hold.words[comma].end).toBeGreaterThan(0);
    const plain = hold.words[0];
    expect(hold.words[1].start - plain.end).toBeCloseTo(0, 6);
  });

  it("turns 5 s or more of silence into a gap line", () => {
    const gaps = lines.filter((l) => l.kind === "gap");
    expect(gaps).toHaveLength(1);
    expect(gaps[0].end).toBe(30_000);
    expect(gaps[0].end - gaps[0].start).toBeGreaterThanOrEqual(GAP_MIN_MS);
  });

  it("caps dense lines at their window", () => {
    const rap = timeSynced(
      [
        line(1_000, "Tick tock fast talk block to block we never stop the clock"),
        line(2_400, "next"),
      ],
      null,
    );
    expect(rap[0].end).toBe(2_400);
    expect(rap[0].words).toHaveLength(12);
  });

  it("treats ♪-only lines as breaks, not lyrics", () => {
    const lines = timeSynced(
      [line(1_000, "First line"), line(4_000, "♪"), line(20_000, "Second")],
      null,
    );
    expect(lines.map((l) => l.kind)).toEqual(["lyric", "gap", "lyric"]);
  });

  it("uses exact word tags when the LRC has them", () => {
    const exact: LrcLine = {
      startMs: 5_000,
      text: "Neon rivers",
      words: [
        { startMs: 5_000, text: "Neon" },
        { startMs: 5_400, text: "rivers" },
      ],
      endMs: 6_000,
    };
    const [l] = timeSynced([exact], null);
    expect(l.words.map((w) => [w.start, w.end])).toEqual([
      [5_000, 5_400],
      [5_400, 6_000],
    ]);
    expect(l.words[0].spaceAfter).toBe(true);
  });
});

describe("timeUnsynced", () => {
  it("spreads plain lyrics across the song, leaving room for an intro", () => {
    const plain =
      "Neon rivers run beneath the rain\nI count the stars\n\nHold the moment\nEvery secret";
    const lines = timeUnsynced(plain, 200_000);
    expect(lines).toHaveLength(4);
    expect(lines[0].start).toBe(16_000);
    expect(lines[3].end).toBeLessThanOrEqual(184_000 + 1e-6);
    for (const [i, l] of lines.entries()) {
      if (i > 0) expect(l.start).toBeGreaterThanOrEqual(lines[i - 1].end - 1e-6);
    }
  });
});

describe("buildLyricsDoc", () => {
  it("builds a document only for found lyrics", () => {
    expect(buildLyricsDoc(payload(DEMO, { status: "notFound", source: null }), null)).toBeNull();
    const doc = buildLyricsDoc(payload(DEMO, { offsetMs: -200 }), 50_000);
    expect(doc?.wordTiming).toBe("estimated");
    expect(doc?.offsetMs).toBe(-200);
  });

  it("reports exact word timing when every line has word tags", () => {
    const exact: LrcLine = {
      startMs: 0,
      text: "Hi",
      words: [{ startMs: 0, text: "Hi" }],
      endMs: 500,
    };
    expect(buildLyricsDoc(payload([exact]), null)?.wordTiming).toBe("exact");
  });

  it("handles unsynced payloads", () => {
    const doc = buildLyricsDoc(payload([], { synced: false, plain: "One\nTwo" }), 100_000);
    expect(doc?.synced).toBe(false);
    expect(doc?.lines).toHaveLength(2);
  });
});

describe("locate", () => {
  const lines = timeSynced(DEMO, 50_000);

  it("finds nothing before the first line", () => {
    expect(locate(lines, 3_999)).toEqual({ line: -1, word: -1 });
  });

  it("finds the line and word being sung", () => {
    expect(locate(lines, 4_000)).toEqual({ line: 0, word: 0 });
    const second = lines[1];
    const t = second.words[2].start + 1;
    expect(locate(lines, t)).toEqual({ line: 1, word: 2 });
  });

  it("lands on the gap line during a break", () => {
    const gapIndex = lines.findIndex((l) => l.kind === "gap");
    expect(locate(lines, 25_000).line).toBe(gapIndex);
  });
});
