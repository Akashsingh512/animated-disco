import { spawnSync, execFileSync } from "node:child_process";
import { parseProbe } from "../../lib/probe-parse";
const assert = (c: unknown, m: string) => { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); };
// landscape file stored with a 90° rotation flag = portrait phone video
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=2", "-f", "lavfi", "-i", "sine=duration=2", "-c:v", "libx264", "-c:a", "aac", "-shortest", "test-output/landscape.mp4"]);
execFileSync("ffmpeg", ["-v", "error", "-y", "-display_rotation:v:0", "90", "-i", "test-output/landscape.mp4", "-c", "copy", "test-output/rotated.mp4"]);
const log = (f: string) => spawnSync("ffmpeg", ["-hide_banner", "-i", f], { encoding: "utf8" }).stderr.split(/\r?\n/);
const a = parseProbe(log("test-output/landscape.mp4"), 1);
assert(a.width === 640 && a.height === 360 && a.hasAudio && Math.abs(a.duration - 2) < 0.1 && a.fps === 30, `landscape parsed ${a.width}x${a.height}`);
const r = parseProbe(log("test-output/rotated.mp4"), 1);
assert(r.width === 360 && r.height === 640, `rotated phone video reported as portrait (${r.width}x${r.height})`);
console.log("PROBE TESTS PASSED");
import { buildRenderJob } from "../../lib/render-args";
const job = buildRenderJob(r, { keep: [{ start: 0, end: 2 }], aspect: "9:16", cropFocusX: 0.5, quality: "480p", captions: [], captionStyle: "none", uppercaseCaptions: false, hookText: "", logoPosition: "top-right", logoScale: 0.2, musicVolume: 0, watermark: false },
  { videoPath: "test-output/rotated.mp4", assPath: "x.ass", fontsDir: ".", outPath: "test-output/rotated-out.mp4" });
execFileSync("ffmpeg", ["-v", "error", "-y", ...job.args]);
const o = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-select_streams", "v", "-of", "json", "test-output/rotated-out.mp4"], { encoding: "utf8" })).streams[0];
assert(o.width === 480 && o.height === 854, `rotated input renders to 9:16 480x854 (got ${o.width}x${o.height})`);
