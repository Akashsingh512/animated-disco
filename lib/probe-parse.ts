import type { VideoInfo } from "./types";

/** Parse `ffmpeg -i <file>` log output into VideoInfo (handles phone rotation metadata). */
export function parseProbe(lines: string[], sizeBytes: number): VideoInfo {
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
