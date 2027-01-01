/**
 * Split 16 kHz mono audio into windows of at most `maxSec`, cutting at the
 * quietest 100 ms frame within the last `searchSec` of each window.
 * Whisper then runs on each window with no overlap, which avoids the duplicated
 * words that overlapping-chunk merging can produce with word timestamps.
 */
export function splitAtQuietPoints(audio: Float32Array, sampleRate = 16000, maxSec = 28, searchSec = 8): { start: number; end: number }[] {
  const frame = Math.round(sampleRate * 0.1);
  const maxLen = Math.round(maxSec * sampleRate);
  const search = Math.round(searchSec * sampleRate);
  const out: { start: number; end: number }[] = [];
  let pos = 0;
  while (pos < audio.length) {
    if (audio.length - pos <= maxLen) {
      out.push({ start: pos, end: audio.length });
      break;
    }
    let best = pos + maxLen;
    let bestEnergy = Infinity;
    for (let f = pos + maxLen - search; f + frame <= pos + maxLen; f += frame) {
      let e = 0;
      for (let i = f; i < f + frame; i++) e += audio[i] * audio[i];
      if (e < bestEnergy) {
        bestEnergy = e;
        best = f + Math.round(frame / 2);
      }
    }
    out.push({ start: pos, end: best });
    pos = best;
  }
  return out;
}
