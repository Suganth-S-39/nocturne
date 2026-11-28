// What the stage shows for the live player: the song's lyrics, a message
// (still looking, none found, instrumental, an ad, offline) or the demo loop
// when nothing plays. Pure functions of the stores' state, so they're tested.

import type { StageContent } from "../engine/director";
import type { TrackMeta } from "../engine/scene";
import type { LyricsDoc, LyricsPayload } from "../lyrics/types";
import type { PlaybackState, TrackInfo } from "../media/types";

export function liveContent(
  track: TrackInfo | null,
  payload: LyricsPayload | null,
  doc: LyricsDoc | null,
): StageContent {
  if (!track) return { kind: "demo" };
  const meta: TrackMeta = { title: track.title, artist: track.artist };
  const mine = payload?.trackKey === track.trackKey ? payload : null;
  if (mine?.status === "found" && doc?.trackKey === mine.trackKey) {
    return { kind: "lyrics", doc, meta };
  }
  return { kind: "message", meta: { ...meta, message: statusMessage(track, mine) } };
}

/** Paused when the player says so (a stalled stream still counts as playing). */
export function isPaused(track: TrackInfo | null, playback: PlaybackState | null): boolean {
  return track !== null && playback !== null && !playback.isPlaying;
}

export const NO_LYRICS_MESSAGE = {
  title: "No lyrics found",
  hint: "Drop an .lrc file onto the window to add them.",
};

/** The message for a song without lyrics on screen. */
export function statusMessage(
  track: TrackInfo,
  payload: LyricsPayload | null,
): { title: string; hint?: string } {
  switch (payload?.status) {
    case undefined:
    case "loading":
      return { title: "Finding lyrics…" };
    case "skipped":
      return track.category === "ad"
        ? { title: "Ad playing", hint: "Lyrics come back with the next song." }
        : { title: "Waiting for the song's details…" };
    case "instrumental":
      return { title: "Instrumental", hint: "No words to show for this one." };
    case "error":
      return {
        title: "Couldn't reach the lyrics service",
        hint: `${payload.message ?? ""} Press resync to try again once you're online.`.trim(),
      };
    default:
      return NO_LYRICS_MESSAGE;
  }
}
