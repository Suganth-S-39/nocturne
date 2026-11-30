// Lyrics for the playing track, from the Rust lyrics service. Builds the
// timed document (timing.ts) when lyrics arrive, and again if the song's
// length turns up later. Handles the per-song sync offset: nudging it,
// syncing a clicked line to "now", saving it. A tiny observable for React.

import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { mediaStore } from "../media/mediaStore";
import { buildLyricsDoc } from "./timing";
import { LYRICS_EVENTS, type LyricsDoc, type LyricsNotice, type LyricsPayload } from "./types";

export interface LyricsState {
  /** The latest payload. Compare its trackKey with the playing track's. */
  payload: LyricsPayload | null;
  /** The timed document, when lyrics were found. */
  doc: LyricsDoc | null;
  /** A short message to show, e.g. after dropping a file. */
  notice: (LyricsNotice & { at: number }) | null;
}

/** Matches the Rust side's clamp. */
const MAX_OFFSET_MS = 30_000;

class LyricsStore {
  private state: LyricsState = { payload: null, doc: null, notice: null };
  private readonly listeners = new Set<() => void>();
  private started = false;
  private durationMs: number | null = null;

  readonly getState = (): LyricsState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts following the lyrics service. Runs once for the app's lifetime. */
  async start(): Promise<void> {
    if (this.started || !isTauri()) return;
    this.started = true;
    let received = false;
    // Unsynced lyrics and the last line depend on the song's length, which a
    // player may report a moment after the track starts.
    mediaStore.subscribe(() => {
      const track = mediaStore.getState().track;
      const payload = this.state.payload;
      if (payload && track?.trackKey === payload.trackKey && track.durationMs !== this.durationMs) {
        this.accept(payload);
      }
    });
    await Promise.all([
      listen<LyricsPayload>(LYRICS_EVENTS.loaded, (event) => {
        received = true;
        this.accept(event.payload);
      }),
      listen<LyricsNotice>(LYRICS_EVENTS.notice, (event) => {
        this.set({ notice: { ...event.payload, at: Date.now() } });
      }),
    ]);
    const current = await invoke<LyricsPayload | null>("lyrics_get_current");
    if (!received && current) this.accept(current);
  }

  /** Moves the lyrics by `deltaMs` (+ = earlier). */
  nudge(deltaMs: number): void {
    if (this.state.doc) this.setOffset(this.state.doc.offsetMs + deltaMs);
  }

  resetOffset(): void {
    this.setOffset(0);
  }

  /** Sets the offset so that line `index` starts right now. */
  syncLineToNow(index: number, songPositionMs: number): void {
    const line = this.state.doc?.lines[index];
    if (line) this.setOffset(line.start - songPositionMs);
  }

  /**
   * Applies and saves the song's offset (+ = lyrics earlier). `auto`: chosen
   * by auto-sync; otherwise it's yours, and auto-sync leaves the song alone.
   * `live`: a passing correction while auto-sync follows the song (neither
   * saved nor announced).
   */
  setOffset(
    offsetMs: number,
    { auto = false, live = false }: { auto?: boolean; live?: boolean } = {},
  ): void {
    const { doc, payload } = this.state;
    if (!doc || !payload) return;
    const offset = Math.round(Math.min(MAX_OFFSET_MS, Math.max(-MAX_OFFSET_MS, offsetMs)));
    const signed = `${offset > 0 ? "+" : ""}${offset} ms`;
    const message = auto
      ? `Lyrics synced automatically (${signed})`
      : offset === 0
        ? "Sync offset reset"
        : `Sync offset ${signed} (lyrics ${offset > 0 ? "earlier" : "later"})`;
    const offsetSource = auto ? "auto" : "manual";
    if (live) {
      this.set({ doc: { ...doc, offsetMs: offset } });
      return;
    }
    this.set({
      doc: { ...doc, offsetMs: offset },
      payload: { ...payload, offsetMs: offset, offsetSource },
      notice: { message, isError: false, at: Date.now() },
    });
    void invoke("lyrics_set_offset", { lyricsKey: doc.lyricsKey, offsetMs: offset, auto });
  }

  /** Looks the song up again, skipping the cache. */
  refetch(): Promise<void> {
    return invoke("lyrics_refetch");
  }

  dismissNotice(): void {
    this.set({ notice: null });
  }

  /** A short notice at the top of the window (shown by the Toast). */
  showNotice(message: string, isError = false): void {
    this.set({ notice: { message, isError, at: Date.now() } });
  }

  private accept(payload: LyricsPayload): void {
    const track = mediaStore.getState().track;
    this.durationMs = track?.trackKey === payload.trackKey ? (track.durationMs ?? null) : null;
    this.set({ payload, doc: buildLyricsDoc(payload, this.durationMs) });
  }

  private set(patch: Partial<LyricsState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export const lyricsStore = new LyricsStore();

/** The latest lyrics state; re-renders when it changes. */
export function useLyricsState(): LyricsState {
  return useSyncExternalStore(lyricsStore.subscribe, lyricsStore.getState);
}
