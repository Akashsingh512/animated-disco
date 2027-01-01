// Copies the ffmpeg.wasm core AND the @ffmpeg/ffmpeg worker files into public/
// so they are served from our own origin. Serving the worker ourselves avoids
// bundler problems with ffmpeg.wasm's internal `new Worker(...)` + dynamic import.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const coreSrc = join("node_modules", "@ffmpeg", "core", "dist", "esm");
const classSrc = join("node_modules", "@ffmpeg", "ffmpeg", "dist", "esm");
const dest = join("public", "ffmpeg");
if (!existsSync(coreSrc) || !existsSync(classSrc)) {
  console.warn("[copy-ffmpeg-core] @ffmpeg packages not installed yet, skipping");
  process.exit(0);
}
mkdirSync(join(dest, "class"), { recursive: true });
for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) cpSync(join(coreSrc, f), join(dest, f));
cpSync(classSrc, join(dest, "class"), { recursive: true, filter: (p) => !p.endsWith(".d.ts") });
console.log("[copy-ffmpeg-core] copied ffmpeg core + worker to public/ffmpeg");

// ONNX Runtime Web (used by transformers.js for Whisper): serve its wasm ourselves
// instead of loading it from the jsDelivr CDN at runtime.
const ortSrc = join("node_modules", "onnxruntime-web", "dist");
if (existsSync(ortSrc)) {
  mkdirSync(join("public", "ort"), { recursive: true });
  for (const v of ["", ".jsep", ".asyncify"])
    for (const ext of [".mjs", ".wasm"]) {
      const f = `ort-wasm-simd-threaded${v}${ext}`;
      if (existsSync(join(ortSrc, f))) cpSync(join(ortSrc, f), join("public", "ort", f));
    }
  console.log("[copy-ffmpeg-core] copied onnxruntime-web wasm to public/ort");
}
