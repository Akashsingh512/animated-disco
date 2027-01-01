import type { Caption, CaptionStyle, Segment, Word } from "./types";
import { mapRange } from "./segments";

let counter = 0;
export const newId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Group Whisper words into short caption lines that read well on a phone:
 * at most `maxWords` words / `maxDur` seconds; break on sentence punctuation
 * and on pauses.
 */
export function wordsToCaptions(words: Word[], maxWords = 5, maxDur = 2.6): Caption[] {
  const caps: Caption[] = [];
  let cur: Word[] = [];
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map((w) => w.text.trim()).join(" ").replace(/\s+([,.!?;:])/g, "$1").trim();
    if (text) caps.push({ id: newId(), start: cur[0].start, end: cur[cur.length - 1].end, text });
    cur = [];
  };
  for (const w of words) {
    if (!w.text.trim()) continue;
    const prev = cur[cur.length - 1];
    if (prev && (w.start - prev.end > 0.6 || w.end - cur[0].start > maxDur || cur.length >= maxWords)) flush();
    cur.push(w);
    if (/[.!?]$/.test(w.text.trim())) flush();
  }
  flush();
  return caps;
}

/** Whisper chunk-level output (no word timings) -> captions, splitting long chunks evenly. */
export function chunksToCaptions(chunks: { text: string; start: number; end: number }[], maxWords = 5): Caption[] {
  const caps: Caption[] = [];
  for (const c of chunks) {
    const words = c.text.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const parts = Math.ceil(words.length / maxWords);
    const dur = (c.end - c.start) / parts;
    for (let i = 0; i < parts; i++) {
      caps.push({
        id: newId(),
        start: c.start + i * dur,
        end: c.start + (i + 1) * dur,
        text: words.slice(i * maxWords, (i + 1) * maxWords).join(" "),
      });
    }
  }
  return caps;
}

/** Timestamped transcript text sent to Claude in Low-cost mode (compact = cheap). */
export function transcriptForLLM(captions: Caption[]): string {
  return captions.map((c) => `[${c.start.toFixed(1)}-${c.end.toFixed(1)}] ${c.text}`).join("\n");
}

// ---------- ASS subtitle generation (burned in by ffmpeg/libass) ----------

function assTime(t: number): string {
  const cs = Math.max(0, Math.round(t * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

function assEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\{/g, "(").replace(/\}/g, ")").replace(/\r?\n/g, "\\N");
}

export interface AssOptions {
  width: number;
  height: number;
  captions: Caption[]; // source timeline
  keep: Segment[]; // used to remap captions to the output timeline
  style: CaptionStyle;
  uppercase: boolean;
  hookText: string;
  watermark: boolean;
  outputDuration: number;
  fontName: string;
}

/** Build an .ass file with captions (remapped to output time), hook title and watermark. */
export function buildAss(o: AssOptions): string {
  const short = Math.min(o.width, o.height);
  const capSize = Math.round(o.style === "bold-center" ? short * 0.085 : short * 0.055);
  const capAlign = o.style === "bold-center" ? 5 : 2; // 5 = middle-center, 2 = bottom-center
  const capMarginV = o.style === "bold-center" ? 0 : Math.round(o.height * 0.08);
  const outline = Math.max(2, Math.round(capSize * 0.08));
  const wmSize = Math.max(14, Math.round(short * 0.03));
  const hookSize = Math.round(short * 0.09);
  // ASS colours are &HAABBGGRR
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${o.width}
PlayResY: ${o.height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,${o.fontName},${capSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,1,0,1,${outline},${Math.round(outline / 2)},${capAlign},${Math.round(o.width * 0.06)},${Math.round(o.width * 0.06)},${capMarginV},1
Style: Hook,${o.fontName},${hookSize},&H0000E5FF,&H0000E5FF,&H00000000,&H80000000,0,0,0,0,100,100,1,0,1,${Math.round(hookSize * 0.08)},0,8,${Math.round(o.width * 0.06)},${Math.round(o.width * 0.06)},${Math.round(o.height * 0.1)},1
Style: Watermark,${o.fontName},${wmSize},&H60FFFFFF,&H60FFFFFF,&H90000000,&H00000000,0,0,0,0,100,100,1,0,1,1,0,3,${Math.round(wmSize * 0.8)},${Math.round(wmSize * 0.8)},${Math.round(wmSize * 0.8)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const events: string[] = [];
  if (o.style !== "none") {
    for (const c of o.captions) {
      const text = o.uppercase ? c.text.toUpperCase() : c.text;
      for (const r of mapRange(c.start, c.end, o.keep)) {
        events.push(`Dialogue: 0,${assTime(r.start)},${assTime(r.end)},Caption,,0,0,0,,${assEscape(text)}`);
      }
    }
  }
  if (o.hookText.trim()) {
    const end = Math.min(3, o.outputDuration);
    events.push(`Dialogue: 1,${assTime(0)},${assTime(end)},Hook,,0,0,0,,${assEscape(o.hookText.trim().toUpperCase())}`);
  }
  if (o.watermark) {
    events.push(`Dialogue: 2,${assTime(0)},${assTime(o.outputDuration + 1)},Watermark,,0,0,0,,Made with AI Video Editor (free)`);
  }
  return header + events.join("\n") + "\n";
}
