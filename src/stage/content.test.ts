// Tests for what the stage shows for each player / lyrics state.
import { describe, expect, it } from "vitest";
import { sameShow } from "../engine/director";
import type { LyricsDoc, LyricsPayload } from "../lyrics/types";
import type { PlaybackState, TrackInfo } from "../media/types";
import { isPaused, liveContent } from "./content";

const track: TrackInfo = {
  trackKey: "t1",
  title: "Neon Rivers",
  artist: "Nocturne",
  album: null,
  durationMs: 200_000,
  sourceAppId: "app",
  sourceKind: "spotify",
  category: "music",
  thumbnailDataUrl: null,
};

function payload(status: LyricsPayload["status"], trackKey = "t1"): LyricsPayload {
  return {
    trackKey,
    lyricsKey: "k",
    status,
    source: status === "found" ? "lrclib" : null,
    synced: true,
    lines: [],
    plain: null,
    offsetMs: 0,
    offsetSource: null,
    lrclibId: null,
    message: null,
  };
}

const doc: LyricsDoc = {
  trackKey: "t1",
  lyricsKey: "k",
  synced: true,
  wordTiming: "estimated",
  offsetMs: 0,
  lines: [],
  source: "lrclib",
};

describe("liveContent", () => {
  it("loops the demo while nothing plays", () => {
    expect(liveContent(null, null, null)).toEqual({ kind: "demo" });
  });

  it("shows the lyrics once they're found for this track", () => {
    const content = liveContent(track, payload("found"), doc);
    expect(content).toEqual({
      kind: "lyrics",
      doc,
      meta: { title: "Neon Rivers", artist: "Nocturne" },
    });
  });

  it("shows a message otherwise", () => {
    const messageFor = (p: LyricsPayload | null) => {
      const content = liveContent(track, p, null);
      return content.kind === "message" ? content.meta.message?.title : content.kind;
    };
    expect(messageFor(null)).toBe("Finding lyrics…");
    expect(messageFor(payload("notFound"))).toBe("No lyrics found");
    expect(messageFor(payload("instrumental"))).toBe("Instrumental");
    expect(messageFor(payload("error"))).toBe("Couldn't reach the lyrics service");
    // Lyrics of the previous song don't count.
    expect(messageFor(payload("found", "old"))).toBe("Finding lyrics…");
  });
});

describe("isPaused", () => {
  const playback = (isPlaying: boolean): PlaybackState => ({
    trackKey: "t1",
    positionMs: 0,
    sampledAtUnixMs: 0,
    isPlaying,
    rate: isPlaying ? 1 : 0,
    quality: "exact",
    stalled: false,
    lastSnapshotUnixMs: null,
  });

  it("follows the player's own status", () => {
    expect(isPaused(track, playback(false))).toBe(true);
    expect(isPaused(track, playback(true))).toBe(false);
    expect(isPaused(null, null)).toBe(false);
  });
});

describe("sameShow", () => {
  it("ignores an offset change but not new lines or a new title", () => {
    const meta = { title: "A", artist: "B" };
    const a = { kind: "lyrics" as const, doc, meta };
    expect(sameShow(a, { ...a, doc: { ...doc, offsetMs: 300 } })).toBe(true);
    expect(sameShow(a, { ...a, doc: { ...doc, lines: [] } })).toBe(false);
    expect(sameShow(a, { ...a, meta: { ...meta, title: "C" } })).toBe(false);
    expect(sameShow({ kind: "demo" }, { kind: "demo" })).toBe(true);
    expect(sameShow({ kind: "demo" }, { kind: "blank" })).toBe(false);
  });
});
