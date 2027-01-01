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
