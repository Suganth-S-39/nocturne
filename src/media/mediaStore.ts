// Live media state from the Rust media thread. Subscribes to its events, then
// fetches a snapshot to catch up on anything sent before the window loaded.
// A tiny observable, so React (via useSyncExternalStore) and the playback
// clock can both follow it.

import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  MEDIA_EVENTS,
  type AlbumArt,
  type MediaState,
  type PlaybackState,
  type SourceInfo,
  type TrackInfo,
} from "./types";

type Listener = () => void;
type PlaybackListener = (playback: PlaybackState | null) => void;

class MediaStore {
  private state: MediaState = { track: null, playback: null, sources: [], album: null };
  private readonly listeners = new Set<Listener>();
  private readonly playbackListeners = new Set<PlaybackListener>();
  private started = false;

  readonly getState = (): MediaState => this.state;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Called with every playback update (on change and once a second while playing). */
  onPlayback(listener: PlaybackListener): () => void {
    this.playbackListeners.add(listener);
    return () => this.playbackListeners.delete(listener);
  }

  /** Starts following the media thread. Runs once for the app's lifetime. */
  async start(): Promise<void> {
    if (this.started || !isTauri()) return;
    this.started = true;
    const received = new Set<keyof MediaState>();
    await Promise.all([
      listen<TrackInfo | null>(MEDIA_EVENTS.track, (event) => {
        received.add("track");
        this.set({ track: event.payload });
      }),
      listen<PlaybackState | null>(MEDIA_EVENTS.playback, (event) => {
        received.add("playback");
        this.set({ playback: event.payload });
      }),
      listen<SourceInfo[]>(MEDIA_EVENTS.sources, (event) => {
        received.add("sources");
        this.set({ sources: event.payload });
      }),
      listen<AlbumArt | null>(MEDIA_EVENTS.album, (event) => {
        received.add("album");
        this.set({ album: event.payload });
      }),
    ]);
    const snapshot = await invoke<MediaState>("media_get_state");
    // Anything that already arrived as an event is newer than the snapshot.
    const patch: Partial<MediaState> = {};
    if (!received.has("track")) patch.track = snapshot.track;
    if (!received.has("playback")) patch.playback = snapshot.playback;
    if (!received.has("sources")) patch.sources = snapshot.sources;
    if (!received.has("album")) patch.album = snapshot.album;
    this.set(patch);
  }

  /** Keeps a source active even while another plays; `null` unpins. */
  pin(sourceAppId: string | null): Promise<void> {
    return invoke("media_pin_source", { sourceAppId });
  }

  /** Asks the media thread to re-read and re-send everything. */
  resync(): Promise<void> {
    return invoke("media_resync");
  }

  private set(patch: Partial<MediaState>): void {
    this.state = { ...this.state, ...patch };
    if ("playback" in patch) {
      for (const listener of this.playbackListeners) listener(this.state.playback);
    }
    for (const listener of this.listeners) listener();
  }
}

export const mediaStore = new MediaStore();

/** The latest media state; re-renders on every media event. */
export function useMediaState(): MediaState {
  return useSyncExternalStore(mediaStore.subscribe, mediaStore.getState);
}
