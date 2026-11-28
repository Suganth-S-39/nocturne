// Payloads from the Rust media thread (src-tauri/src/media/events.rs).
// Mirrored by hand: keep both files in sync.

export type SourceKind = "spotify" | "ytm";
export type TrackCategory = "music" | "ad" | "incomplete";
export type SyncQuality = "exact" | "interpolated" | "estimated";
export type SourceStatus = "playing" | "paused" | "idle";

export interface TrackInfo {
  trackKey: string;
  title: string;
  artist: string;
  album: string | null;
  durationMs: number | null;
  sourceAppId: string;
  sourceKind: SourceKind;
  category: TrackCategory;
  /** Album art as a data URL; filled in from Phase 7. */
  thumbnailDataUrl: string | null;
}

export interface PlaybackState {
  /** `null` when the active source has no track loaded. */
  trackKey: string | null;
  /** Position at `sampledAtUnixMs`. */
  positionMs: number;
  sampledAtUnixMs: number;
  /** The player's own status ("playing" even while stalled). */
  isPlaying: boolean;
  /** How fast the position advances: 0 while paused or stalled. */
  rate: number;
  quality: SyncQuality;
  stalled: boolean;
  /** When the player last confirmed the position (Unix ms). */
  lastSnapshotUnixMs: number | null;
}

export interface SourceInfo {
  sourceAppId: string;
  kind: SourceKind;
  displayName: string;
  status: SourceStatus;
  isActive: boolean;
  isPinned: boolean;
}

export interface MediaState {
  track: TrackInfo | null;
  playback: PlaybackState | null;
  sources: SourceInfo[];
}

export const MEDIA_EVENTS = {
  track: "track://changed",
  playback: "playback://state",
  sources: "sources://list",
} as const;
