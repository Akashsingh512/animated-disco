// Node test: run the real silence-detect -> keep-segments -> buildRenderJob
// pipeline against NATIVE ffmpeg to validate the filter graph we send to ffmpeg.wasm.
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { parseSilenceLog, keepFromSilences, totalDuration, sourceToOutput, mapRange } from "../../lib/segments";
import { buildRenderJob } from "../../lib/render-args";
import type { EditSettings, VideoInfo } from "../../lib/types";

const assert = (c: unknown, m: string) => { if (!c) { console.error("FAIL:", m); process.exit(1); } else console.log("ok -", m); };

// unit checks
const keepT = [{ start: 1, end: 3 }, { start: 5, end: 6 }];
assert(sourceToOutput(2, keepT) === 1, "sourceToOutput inside first range");
assert(sourceToOutput(4, keepT) === null, "sourceToOutput in cut gap is null");
assert(Math.abs((sourceToOutput(5.5, keepT) ?? 0) - 2.5) < 1e-9, "sourceToOutput in second range");
assert(mapRange(2.5, 5.5, keepT).length === 2, "caption spanning a cut maps to 2 ranges");

const cwd = "test-assets";
const r = spawnSync("ffmpeg", ["-hide_banner", "-i", "sample.mp4", "-vn", "-af", "silencedetect=noise=-30dB:d=0.6", "-f", "null", "-"], { cwd, encoding: "utf8" });
const silences = parseSilenceLog(r.stderr.split(/\r?\n/), 39.25);
console.log("silences:", silences.length, silences.slice(0, 3));
assert(silences.length >= 5, "detected the 2.5s pauses");
const keep = keepFromSilences(silences, 39.25, { noiseDb: -30, minSilence: 0.6, padding: 0.15 });
console.log("keep:", keep, "total", totalDuration(keep));
assert(totalDuration(keep) < 30, "silence removal shortens video substantially");

const info: VideoInfo = { duration: 39.25, width: 1920, height: 1080, fps: 30, hasAudio: true, sizeBytes: 0 };
const s: EditSettings = {
  keep, aspect: "9:16", cropFocusX: 0.5, quality: "480p",
  captions: [{ id: "a", start: 0.2, end: 2.5, text: "Hi everyone, welcome" }, { id: "b", start: 4, end: 7, text: "This is the living room" }],
  captionStyle: "bold-center", uppercaseCaptions: true, hookText: "Apartment tour", logoPosition: "top-right",
  logoScale: 0.2, musicVolume: 0.2, watermark: true,
};
const job = buildRenderJob(info, s, { videoPath: "sample.mp4", logoPath: "logo.png", musicPath: "music.mp3", assPath: "subs.ass", fontsDir: "../public/fonts", outPath: "../test-output/native.mp4" });
writeFileSync("test-assets/subs.ass", job.ass ?? "");
console.log("filter_complex:", job.args[job.args.indexOf("-filter_complex") + 1]);
execFileSync("ffmpeg", ["-v", "error", "-y", ...job.args], { cwd, stdio: "inherit" });
const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", "test-output/native.mp4"], { encoding: "utf8" });
const p = JSON.parse(probe);
const v = p.streams.find((x: any) => x.codec_type === "video");
assert(v.width === 480 && v.height === 854, `output is 9:16 480x854 (got ${v.width}x${v.height})`);
assert(p.streams.some((x: any) => x.codec_type === "audio"), "output has audio");
const d = parseFloat(p.format.duration);
assert(Math.abs(d - job.outputDuration) < 0.3, `duration ${d} ≈ expected ${job.outputDuration}`);
execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "1", "-i", "test-output/native.mp4", "-frames:v", "1", "test-output/native-frame.png"]);
console.log("ALL NATIVE RENDER TESTS PASSED");
