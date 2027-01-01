"use client";
// Browser-only wrapper around ffmpeg.wasm. All video processing happens on the
// user's machine; nothing is uploaded to a server.
import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import type { EditSettings, SilenceOptions, VideoInfo } from "./types";
import { parseSilenceLog } from "./segments";
import { buildRenderJob } from "./render-args";

const VIDEO_DIR = "/in";
const FONTS_DIR = "/fonts";

let ffmpeg: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
let mountedName: string | null = null;
let logSink: ((line: string) => void) | null = null;

const abs = (p: string) => new URL(p, window.location.href).href;

export async function getFFmpeg(): Promise<FFmpeg> {
  if (ffmpeg?.loaded) return ffmpeg;
  if (loading) return loading;
  loading = (async () => {
    const ff = new FFmpeg();
    ff.on("log", ({ message }) => logSink?.(message));
    await ff.load({
      coreURL: abs("/ffmpeg/ffmpeg-core.js"),
      wasmURL: abs("/ffmpeg/ffmpeg-core.wasm"),
      classWorkerURL: abs("/ffmpeg/class/worker.js"),
    });
    const font = new Uint8Array(await (await fetch("/fonts/Anton-Regular.ttf")).arrayBuffer());
    await ff.createDir(FONTS_DIR);
    await ff.writeFile(`${FONTS_DIR}/Anton-Regular.ttf`, font);
    ffmpeg = ff;
    mountedName = null;
    return ff;
  })();
  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** Run ffmpeg and collect its log lines. */
async function run(args: string[], onLine?: (l: string) => void): Promise<{ code: number; lines: string[] }> {
  const ff = await getFFmpeg();
  const lines: string[] = [];
  logSink = (l) => {
    lines.push(l);
    onLine?.(l);
  };
  try {
    const code = await ff.exec(["-hide_banner", ...args]);
    return { code, lines };
  } finally {
    logSink = null;
  }
}

/**
 * Mount the video read-only via WORKERFS so large files (up to 500 MB) are read
 * lazily instead of being copied into wasm memory.
 */
export async function mountVideo(file: File): Promise<string> {
  const ff = await getFFmpeg();
  if (mountedName) {
    await ff.unmount(VIDEO_DIR).catch(() => {});
    await ff.deleteDir(VIDEO_DIR).catch(() => {});
  }
  await ff.createDir(VIDEO_DIR).catch(() => {});
  await ff.mount(FFFSType.WORKERFS, { files: [file] }, VIDEO_DIR);
  mountedName = file.name;
  return `${VIDEO_DIR}/${file.name}`;
}

/** Parse `ffmpeg -i` output (works with every core build; no ffprobe needed). */
export async function probe(path: string, sizeBytes: number): Promise<VideoInfo> {
  const { lines } = await run(["-i", path]);
  const text = lines.join("\n");
  const dur = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(text);
  const duration = dur ? +dur[1] * 3600 + +dur[2] * 60 + parseFloat(dur[3]) : 0;
  const vLine = lines.find((l) => /Stream #.*Video:/.test(l)) ?? "";
  const wh = /,\s*(\d{2,5})x(\d{2,5})[\s,\[]/.exec(vLine);
  let width = wh ? +wh[1] : 0;
  let height = wh ? +wh[2] : 0;
  const fpsM = /([\d.]+)\s*fps/.exec(vLine) ?? /([\d.]+)\s*tbr/.exec(vLine);
  const rot = /rotation of (-?[\d.]+) degrees/.exec(text) ?? /rotate\s*:\s*(-?\d+)/.exec(text);
  if (rot && Math.abs(Math.round(parseFloat(rot[1]))) % 180 === 90) [width, height] = [height, width];
  if (!duration || !width) throw new Error("Could not read this video file. Try an MP4 (H.264) or MOV file.");
  return {
    duration,
    width,
    height,
    fps: fpsM ? parseFloat(fpsM[1]) : 30,
    hasAudio: lines.some((l) => /Stream #.*Audio:/.test(l)),
    sizeBytes,
  };
}

export async function detectSilences(path: string, duration: number, o: SilenceOptions) {
  const { lines } = await run(["-i", path, "-vn", "-af", `silencedetect=noise=${o.noiseDb}dB:d=${o.minSilence}`, "-f", "null", "-"]);
  return parseSilenceLog(lines, duration);
}

/** 16 kHz mono float PCM for Whisper. */
export async function extractAudio16k(path: string): Promise<Float32Array> {
  const ff = await getFFmpeg();
  const out = "/audio16k.f32";
  const { code } = await run(["-i", path, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-y", out]);
  if (code !== 0) throw new Error("Could not extract audio (does the video have a sound track?)");
  const data = (await ff.readFile(out)) as Uint8Array;
  await ff.deleteFile(out);
  return new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4).slice();
}

/** A few small JPEG frames (base64) for Low-cost mode. */
export async function extractFrames(path: string, times: number[], width = 256) {
  const ff = await getFFmpeg();
  const frames: { time: number; base64: string; width: number; height: number }[] = [];
  for (let i = 0; i < times.length; i++) {
    const out = `/frame${i}.jpg`;
    const { code } = await run(["-ss", times[i].toFixed(2), "-i", path, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "6", "-y", out]);
    if (code !== 0) continue;
    const data = (await ff.readFile(out)) as Uint8Array;
    await ff.deleteFile(out);
    const bmp = await createImageBitmap(new Blob([data.slice()], { type: "image/jpeg" }));
    let bin = "";
    for (let j = 0; j < data.length; j += 0x8000) bin += String.fromCharCode(...data.subarray(j, j + 0x8000));
    frames.push({ time: times[i], base64: btoa(bin), width: bmp.width, height: bmp.height });
    bmp.close();
  }
  return frames;
}

async function writeUpload(name: string, file: File | null): Promise<string | undefined> {
  if (!file) return undefined;
  const ff = await getFFmpeg();
  const path = `/${name}`;
  await ff.writeFile(path, new Uint8Array(await file.arrayBuffer()));
  return path;
}

export async function render(
  videoPath: string,
  info: VideoInfo,
  settings: EditSettings,
  logo: File | null,
  music: File | null,
  onProgress: (fraction: number) => void,
): Promise<Blob> {
  const ff = await getFFmpeg();
  const logoExt = logo?.name.split(".").pop()?.toLowerCase() || "png";
  const musicExt = music?.name.split(".").pop()?.toLowerCase() || "mp3";
  const logoPath = await writeUpload(`logo.${logoExt}`, logo);
  const musicPath = await writeUpload(`music.${musicExt}`, music);
  const job = buildRenderJob(info, settings, {
    videoPath,
    logoPath,
    musicPath,
    assPath: "/subs.ass",
    fontsDir: FONTS_DIR,
    outPath: "/output.mp4",
  });
  if (job.ass) await ff.writeFile("/subs.ass", job.ass);
  const { code, lines } = await run(job.args, (l) => {
    const m = /time=(\d+):(\d+):([\d.]+)/.exec(l);
    if (m) onProgress(Math.min(1, (+m[1] * 3600 + +m[2] * 60 + parseFloat(m[3])) / job.outputDuration));
  });
  if (code !== 0) {
    console.error(lines.slice(-30).join("\n"));
    throw new Error("Rendering failed: " + (lines.filter((l) => /error|invalid/i.test(l)).slice(-2).join(" ") || `exit code ${code}`));
  }
  const data = (await ff.readFile("/output.mp4")) as Uint8Array;
  for (const p of ["/output.mp4", "/subs.ass", logoPath, musicPath]) if (p) await ff.deleteFile(p).catch(() => {});
  onProgress(1);
  return new Blob([data.slice()], { type: "video/mp4" });
}

/** Stop a running job (terminates the worker; next call reloads ffmpeg). */
export function cancelFFmpeg() {
  ffmpeg?.terminate();
  ffmpeg = null;
  mountedName = null;
}
