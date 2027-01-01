import type { Segment, SilenceOptions } from "./types";

const EPS = 1e-6;

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Parse ffmpeg `silencedetect` log lines into silence ranges. */
export function parseSilenceLog(lines: string[], duration: number): Segment[] {
  const out: Segment[] = [];
  let open: number | null = null;
  for (const line of lines) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) {
      open = Math.max(0, parseFloat(s[1]));
      continue;
    }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e && open !== null) {
      out.push({ start: open, end: Math.min(duration, parseFloat(e[1])) });
      open = null;
    }
  }
  // silence that runs to the end of the file has no silence_end line
  if (open !== null && open < duration) out.push({ start: open, end: duration });
  return out;
}

/** Sort, clamp and merge overlapping/touching ranges; drop tiny ones. */
export function normalize(segs: Segment[], duration: number, minLen = 0.05): Segment[] {
  const sorted = segs
    .map((s) => ({ start: Math.max(0, Math.min(s.start, s.end)), end: Math.min(duration, Math.max(s.start, s.end)) }))
    .filter((s) => s.end - s.start > EPS)
    .sort((a, b) => a.start - b.start);
  const merged: Segment[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end + EPS) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged.filter((s) => s.end - s.start >= minLen).map((s) => ({ start: round3(s.start), end: round3(s.end) }));
}

/** Complement of silence ranges = the parts to keep, with padding around speech. */
export function keepFromSilences(silences: Segment[], duration: number, opts: SilenceOptions): Segment[] {
  const sil = normalize(silences, duration, 0);
  const keep: Segment[] = [];
  let cursor = 0;
  for (const s of sil) {
    if (s.start > cursor) keep.push({ start: cursor, end: s.start });
    cursor = s.end;
  }
  if (cursor < duration) keep.push({ start: cursor, end: duration });
  const padded = keep.map((k) => ({ start: k.start - opts.padding, end: k.end + opts.padding }));
  return normalize(padded, duration, 0.2);
}

/** Intersection of two sets of ranges (e.g. AI plan ∩ non-silent parts). */
export function intersect(a: Segment[], b: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const x of a) for (const y of b) {
    const start = Math.max(x.start, y.start);
    const end = Math.min(x.end, y.end);
    if (end - start > 0.05) out.push({ start, end });
  }
  return out.sort((p, q) => p.start - q.start);
}

export function totalDuration(segs: Segment[]): number {
  return round3(segs.reduce((sum, s) => sum + (s.end - s.start), 0));
}

/** Map a source time to output time. Returns null if the time is cut out. */
export function sourceToOutput(t: number, keep: Segment[]): number | null {
  let acc = 0;
  for (const k of keep) {
    if (t < k.start - EPS) return null;
    if (t <= k.end + EPS) return acc + (Math.min(t, k.end) - k.start);
    acc += k.end - k.start;
  }
  return null;
}

/**
 * Map a source range to one or more output ranges (a caption can span a cut).
 */
export function mapRange(start: number, end: number, keep: Segment[]): Segment[] {
  const out: Segment[] = [];
  let acc = 0;
  for (const k of keep) {
    const s = Math.max(start, k.start);
    const e = Math.min(end, k.end);
    if (e - s > 0.05) out.push({ start: acc + (s - k.start), end: acc + (e - k.start) });
    acc += k.end - k.start;
  }
  return out;
}

/** If `t` falls in a removed gap, return the start of the next kept part (for preview skipping). */
export function nextKeptTime(t: number, keep: Segment[]): number | null {
  for (const k of keep) {
    if (t < k.start - 0.02) return k.start;
    if (t <= k.end) return t; // inside a kept range
  }
  return null; // past the last kept range -> end
}
