// The app's one playback clock, fed by the media store. The Debug HUD drives
// it for now; from Phase 3 the director ticks it every frame for the scenes.

import { mediaStore } from "../media/mediaStore";
import { PlaybackClock } from "./clock";

export const playbackClock = new PlaybackClock();

/** Feeds every playback update from the media thread into `playbackClock`. */
export function connectPlaybackClock(): () => void {
  return mediaStore.onPlayback((playback) => {
    const sample = playback && {
      trackKey: playback.trackKey,
      positionMs: playback.positionMs,
      sampledAtUnixMs: playback.sampledAtUnixMs,
      rate: playback.rate,
    };
    playbackClock.update(sample, Date.now(), performance.now());
  });
}
