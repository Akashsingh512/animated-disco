import type { Aspect, EditSettings, Quality, Segment, VideoInfo } from "./types";
import { buildAss } from "./captions";
import { totalDuration } from "./segments";

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export function outputSize(aspect: Aspect, quality: Quality, info: Pick<VideoInfo, "width" | "height">) {
  const q = quality === "480p" ? 480 : quality === "720p" ? 720 : 1080;
  if (aspect === "original") {
    const short = Math.min(info.width, info.height);
    const s = Math.min(1, q / short); // never upscale
    return { width: even(info.width * s), height: even(info.height * s) };
  }
  if (aspect === "9:16") return { width: even(q), height: even((q * 16) / 9) };
  if (aspect === "1:1") return { width: even(q), height: even(q) };
  return { width: even((q * 16) / 9), height: even(q) }; // 16:9
}

/** Integer crop rectangle (in display pixels) that gives the target aspect. */
export function cropRect(info: Pick<VideoInfo, "width" | "height">, outW: number, outH: number, focusX: number) {
  const ar = outW / outH;
  let cw = info.width;
  let ch = info.height;
  if (cw / ch > ar) cw = ch * ar;
  else ch = cw / ar;
  cw = even(Math.min(cw, info.width) - 1);
  ch = even(Math.min(ch, info.height) - 1);
  const fx = Math.min(1, Math.max(0, focusX));
  const x = Math.round((info.width - cw) * fx);
  const y = Math.round((info.height - ch) / 2);
  return { w: cw, h: ch, x, y };
}

function selectExpr(keep: Segment[]): string {
  return keep.map((k) => `between(t,${k.start.toFixed(3)},${k.end.toFixed(3)})`).join("+");
}

export interface RenderInputs {
  videoPath: string; // path inside the ffmpeg FS
  logoPath?: string;
  musicPath?: string;
  assPath: string; // where the .ass file will be written
  fontsDir: string;
  outPath: string;
}

export interface RenderJob {
  args: string[];
  ass: string | null; // content to write to inputs.assPath (null = no subtitles filter)
  outputDuration: number;
  width: number;
  height: number;
}

export function buildRenderJob(info: VideoInfo, s: EditSettings, io: RenderInputs, fontName = "Anton"): RenderJob {
  const keep = s.keep.length ? s.keep : [{ start: 0, end: info.duration }];
  const fullLength = keep.length === 1 && keep[0].start <= 0.01 && keep[0].end >= info.duration - 0.01;
  const outputDuration = totalDuration(keep);
  const { width, height } = outputSize(s.aspect, s.quality, info);
  const fps = Math.min(30, Math.max(1, Math.round(info.fps || 30)));

  const args: string[] = ["-i", io.videoPath];
  let idx = 1;
  let logoIdx = -1;
  let musicIdx = -1;
  if (io.logoPath) {
    args.push("-i", io.logoPath);
    logoIdx = idx++;
  }
  if (io.musicPath && s.musicVolume > 0) {
    args.push("-stream_loop", "-1", "-i", io.musicPath);
    musicIdx = idx++;
  }

  const f: string[] = [];
  // ---- video: constant frame rate -> cut -> crop -> scale
  const vChain: string[] = [`fps=${fps}`];
  if (!fullLength) vChain.push(`select='${selectExpr(keep)}'`, `setpts=N/${fps}/TB`);
  if (s.aspect !== "original") {
    const c = cropRect(info, width, height, s.cropFocusX);
    vChain.push(`crop=${c.w}:${c.h}:${c.x}:${c.y}`);
  }
  vChain.push(`scale=${width}:${height}:flags=bicubic`, "setsar=1", "format=yuv420p");
  f.push(`[0:v]${vChain.join(",")}[vbase]`);
  let vLabel = "vbase";

  // ---- captions / hook / watermark via libass
  const ass =
    s.captionStyle !== "none" && s.captions.length > 0 || s.hookText.trim() || s.watermark
      ? buildAss({
          width,
          height,
          captions: s.captions,
          keep,
          style: s.captionStyle,
          uppercase: s.uppercaseCaptions,
          hookText: s.hookText,
          watermark: s.watermark,
          outputDuration,
          fontName,
        })
      : null;
  if (ass) {
    f.push(`[${vLabel}]subtitles=filename=${io.assPath}:fontsdir=${io.fontsDir}[vsub]`);
    vLabel = "vsub";
  }

  // ---- logo overlay
  if (logoIdx >= 0) {
    const lw = even(width * Math.min(0.5, Math.max(0.05, s.logoScale)));
    const m = Math.round(Math.min(width, height) * 0.04);
    const pos = {
      "top-right": [`W-w-${m}`, `${m}`],
      "top-left": [`${m}`, `${m}`],
      "bottom-right": [`W-w-${m}`, `H-h-${m}`],
      "bottom-left": [`${m}`, `H-h-${m}`],
    }[s.logoPosition];
    f.push(`[${logoIdx}:v]scale=${lw}:-2,format=rgba[logo]`);
    f.push(`[${vLabel}][logo]overlay=${pos[0]}:${pos[1]}:format=auto[vlogo]`);
    vLabel = "vlogo";
  }

  // ---- audio
  let aLabel: string | null = null;
  if (info.hasAudio) {
    const aChain = ["aresample=48000", "asetnsamples=n=480:p=0"];
    if (!fullLength) aChain.push(`aselect='${selectExpr(keep)}'`, "asetpts=N/SR/TB");
    f.push(`[0:a]${aChain.join(",")}[aspeech]`);
    aLabel = "aspeech";
  }
  if (musicIdx >= 0) {
    const fadeStart = Math.max(0, outputDuration - 1.5).toFixed(2);
    f.push(
      `[${musicIdx}:a]aresample=48000,atrim=0:${outputDuration.toFixed(3)},volume=${s.musicVolume.toFixed(2)},afade=t=out:st=${fadeStart}:d=1.5[music]`,
    );
    if (aLabel) {
      f.push(`[${aLabel}][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]`);
      aLabel = "amix";
    } else aLabel = "music";
  }

  args.push("-filter_complex", f.join(";"), "-map", `[${vLabel}]`);
  if (aLabel) args.push("-map", `[${aLabel}]`, "-c:a", "aac", "-b:a", "128k");
  else args.push("-an");
  args.push(
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
    "-r", String(fps), "-t", outputDuration.toFixed(3), "-movflags", "+faststart", io.outPath,
  );
  return { args, ass, outputDuration, width, height };
}
