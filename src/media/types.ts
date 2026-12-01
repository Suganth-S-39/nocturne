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

/** Background tones and the lyric colour picked from a cover, as #RRGGBB. */
export interface AlbumColors {
  deep: string;
  base: string;
  mid: string;
  glow: string;
  text: string;
}

/** The current song's cover (src-tauri/src/art/mod.rs). */
export interface AlbumArt {
  trackKey: string;
  /** `null`: no cover (or an unreadable one); the stage uses Dusk. */
  colors: AlbumColors | null;
  /** The cover, 64 px square, as a PNG data URL. */
  artDataUrl: string | null;
  /** Dims the cover (in linear light) for the "Album art" background. */
  artDim: number;
}

export interface MediaState {
  track: TrackInfo | null;
  playback: PlaybackState | null;
  sources: SourceInfo[];
  /** Kept until the next song's cover arrives (no flash of Dusk between). */
  album: AlbumArt | null;
}

export const MEDIA_EVENTS = {
  track: "track://changed",
  playback: "playback://state",
  sources: "sources://list",
  album: "palette://album",
} as const;
