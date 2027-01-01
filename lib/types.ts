// Shared types used by the browser app, the render pipeline and the server API.

export type Aspect = "9:16" | "1:1" | "16:9" | "original";
export type LogoPosition = "top-right" | "top-left" | "bottom-right" | "bottom-left";
export type CaptionStyle = "bold-center" | "bottom-subtitle" | "none";
export type Quality = "480p" | "720p" | "1080p";

/** A time range in SOURCE video seconds. */
export interface Segment {
  start: number;
  end: number;
}

/** One word with timings (source seconds) from Whisper. */
export interface Word {
  text: string;
  start: number;
  end: number;
}

/** One caption line the user can edit (source seconds). */
export interface Caption {
  id: string;
  start: number;
  end: number;
  text: string;
}

export interface VideoInfo {
  duration: number;
  width: number; // display width (after rotation)
  height: number; // display height (after rotation)
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
}

/** Everything the renderer needs, independent of Free / Low-cost mode. */
export interface EditSettings {
  keep: Segment[]; // source ranges to keep, chronological, non-overlapping
  aspect: Aspect;
  cropFocusX: number; // 0..1, horizontal focus when cropping
  quality: Quality;
  captions: Caption[];
  captionStyle: CaptionStyle;
  uppercaseCaptions: boolean;
  hookText: string; // optional big title for the first seconds ("" = none)
  logoPosition: LogoPosition;
  logoScale: number; // fraction of output width, e.g. 0.18
  musicVolume: number; // 0..1
  watermark: boolean;
}

export interface SilenceOptions {
  noiseDb: number; // e.g. -30
  minSilence: number; // seconds of quiet to count as silence, e.g. 0.6
  padding: number; // seconds of audio kept either side of speech, e.g. 0.15
}

export const LIMITS = {
  maxDurationSec: 5 * 60,
  maxSizeBytes: 500 * 1024 * 1024,
} as const;
