// Auto-sync (DECISIONS D-055): while a song with timed lyrics plays and you
// haven't set its offset yourself, Nocturne listens to the audio (the Rust
// audio thread, started with `audio_listen`) and lines the lyrics up with the
// singing (align.ts). Two stages:
//
// 1. Lock-in: every 2 s it estimates the offset from everything heard so
//    far. Two confident estimates that agree set the song's offset, saved as
//    "auto", with a short notice. If it can't tell within ~80 s of singing,
//    the file's timing stays.
// 2. Following: it keeps listening for the rest of the song and re-checks
//    the last ~24 s every 3 s. Where the file drifts (a section timed early
//    or late), two agreeing readings nudge the lyrics there, and back again
//    afterwards. Those passing corrections aren't saved.
//
// Anything you set yourself wins and is kept: a manual offset (even a reset
// to 0) turns auto-sync off for that song.

import { useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { lyricsStore } from "../lyrics/lyricsStore";
import { mediaStore } from "../media/mediaStore";
import { settingsStore } from "../settings/settingsStore";
import { estimateOffset, type AudioFrame, type SyncEstimate } from "./align";

export type AutoSyncStatus =
  /** Turned off in the Screen panel. */
  | "off"
  /** Nothing to do: no song, or no timed lyrics. */
  | "idle"
  /** Working out the song's offset. */
  | "listening"
  /** The offset is set (or confirmed); following the rest of the song. */
  | "synced"
  /** No offset stood out; the file's timing stays, still following. */
  | "unsure"
  /** You set this song's offset yourself. */
  | "yours";

export interface AutoSyncState {
  status: AutoSyncStatus;
  trackKey: string | null;
  /** The latest estimate, confident or not (for the HUD). */
  estimate: SyncEstimate | null;
}

const LOCK_EVERY_MS = 2_000;
const FOLLOW_EVERY_MS = 3_000;
/** Lock-in keeps up to 90 s of measures (100 a second). */
const MAX_FRAMES = 9_000;
/** Give up locking in after this many measures without a confident answer. */
const GIVE_UP_FRAMES = 8_000;
/** Following looks at the last this-many ms of the song. */
const FOLLOW_WINDOW_MS = 24_000;
export const MIN_CONFIDENCE = 0.35;
/** Following needs a clearer answer, from less audio. */
const FOLLOW_CONFIDENCE = 0.45;
export const MIN_FIT = 0.08;
/** Two estimates this close count as agreeing. */
const AGREE_MS = 80;
/** Smaller corrections aren't worth a visible jump. */
const MIN_CHANGE_MS = 40;
const FOLLOW_MIN_CHANGE_MS = 150;

class AutoSync {
  private state: AutoSyncState = { status: "off", trackKey: null, estimate: null };
  private readonly listeners = new Set<() => void>();
  private frames: AudioFrame[] = [];
  private lastEstimateAt = 0;
  private previous: SyncEstimate | null = null;
  private listeningTo: string | null = null;
  private started = false;

  readonly getState = (): AutoSyncState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Starts following the player and the lyrics. Runs once. */
  async start(): Promise<void> {
    if (this.started || !isTauri()) return;
    this.started = true;
    await listen<{ trackKey: string; frames: AudioFrame[] }>("audio://frames", (event) => {
      this.onFrames(event.payload.trackKey, event.payload.frames);
    });
    const apply = () => this.apply();
    mediaStore.subscribe(apply);
    lyricsStore.subscribe(apply);
    settingsStore.subscribe(apply);
    apply();
  }

  /** Decides whether to listen, from the current song, lyrics and setting. */
  private apply(): void {
    const { track, playback } = mediaStore.getState();
    const { payload, doc } = lyricsStore.getState();
    const trackKey = track?.trackKey ?? null;
    if (trackKey !== this.state.trackKey) this.reset(trackKey);

    const ready =
      doc !== null &&
      payload !== null &&
      doc.synced &&
      doc.trackKey === trackKey &&
      payload.trackKey === trackKey;
    const following = this.state.status === "synced" || this.state.status === "unsure";
    let status: AutoSyncStatus;
    if (!settingsStore.getState().autoSync) status = "off";
    else if (!ready) status = "idle";
    else if (payload.offsetSource === "manual") status = "yours";
    else status = following ? this.state.status : "listening";

    const listening = status === "listening" || status === "synced" || status === "unsure";
    this.listenTo(listening && playback?.isPlaying === true ? trackKey : null);
    if (status !== this.state.status) this.set({ status });
  }

  private onFrames(trackKey: string, frames: AudioFrame[]): void {
    const { status } = this.state;
    if (trackKey !== this.state.trackKey) return;
    if (status !== "listening" && status !== "synced" && status !== "unsure") return;
    for (const frame of frames) this.frames.push(frame);
    if (this.frames.length > MAX_FRAMES) this.frames.splice(0, this.frames.length - MAX_FRAMES);
    const now = performance.now();
    const every = status === "listening" ? LOCK_EVERY_MS : FOLLOW_EVERY_MS;
    if (now - this.lastEstimateAt < every) return;
    this.lastEstimateAt = now;
    if (status === "listening") this.lockIn();
    else this.follow();
  }

  /** Stage 1: the song's offset, from everything heard so far. */
  private lockIn(): void {
    const { doc } = lyricsStore.getState();
    if (!doc || doc.trackKey !== this.state.trackKey) return;
    const estimate = estimateOffset(doc.lines, this.frames);
    if (!estimate) return; // not enough singing heard yet
    const confident = estimate.confidence >= MIN_CONFIDENCE && estimate.fit >= MIN_FIT;
    const previous = this.previous;
    this.previous = confident ? estimate : null;
    this.set({ estimate });
    report("lock-in", estimate, confident);

    if (confident && previous && Math.abs(previous.offsetMs - estimate.offsetMs) <= AGREE_MS) {
      const offset = Math.round((previous.offsetMs + estimate.offsetMs) / 2);
      if (Math.abs(offset - doc.offsetMs) >= MIN_CHANGE_MS) {
        lyricsStore.setOffset(offset, { auto: true });
      }
      this.toFollowing("synced");
    } else if (this.frames.length >= GIVE_UP_FRAMES) {
      this.toFollowing("unsure");
    }
  }

  /** Stage 2: passing corrections where a stretch of the file drifts. */
  private follow(): void {
    const { doc } = lyricsStore.getState();
    if (!doc || doc.trackKey !== this.state.trackKey || this.frames.length === 0) return;
    const latest = this.frames[this.frames.length - 1].pos;
    const recent = this.frames.filter(
      (f) => f.pos >= latest - FOLLOW_WINDOW_MS && f.pos <= latest + 1_000,
    );
    const estimate = estimateOffset(doc.lines, recent);
    if (!estimate) return;
    const confident = estimate.confidence >= FOLLOW_CONFIDENCE && estimate.fit >= MIN_FIT;
    const previous = this.previous;
    this.previous = confident ? estimate : null;
    this.set({ estimate });
    if (!confident || !previous || Math.abs(previous.offsetMs - estimate.offsetMs) > AGREE_MS) {
      return;
    }
    const offset = Math.round((previous.offsetMs + estimate.offsetMs) / 2);
    if (Math.abs(offset - doc.offsetMs) >= FOLLOW_MIN_CHANGE_MS) {
      report("follow (applied)", estimate, confident);
      lyricsStore.setOffset(offset, { auto: true, live: true });
    }
  }

  private toFollowing(status: "synced" | "unsure"): void {
    this.previous = null;
    this.set({ status });
  }

  private reset(trackKey: string | null): void {
    this.frames = [];
    this.previous = null;
    this.lastEstimateAt = 0;
    this.state = { status: "idle", trackKey, estimate: null };
  }

  private listenTo(trackKey: string | null): void {
    if (trackKey === this.listeningTo) return;
    this.listeningTo = trackKey;
    void (trackKey ? invoke("audio_listen", { trackKey }) : invoke("audio_stop"));
  }

  private set(patch: Partial<AutoSyncState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

/** Dev builds: every estimate in the `tauri dev` terminal, for tuning. */
function report(stage: string, estimate: SyncEstimate, confident: boolean): void {
  if (!import.meta.env.DEV) return;
  const message =
    `auto-sync ${stage}: ${estimate.offsetMs > 0 ? "+" : ""}${estimate.offsetMs} ms · ` +
    `confidence ${estimate.confidence.toFixed(2)} · fit ${estimate.fit.toFixed(3)} · ` +
    `rival ${estimate.rival.toFixed(3)} · singing ${(estimate.singingMs / 1000).toFixed(0)} s` +
    (confident ? " · confident" : "");
  void invoke("dev_log", { message });
}

export const autoSync = new AutoSync();

export function useAutoSync(): AutoSyncState {
  return useSyncExternalStore(autoSync.subscribe, autoSync.getState);
}
