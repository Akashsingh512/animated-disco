# AI Video Editor

A browser-based video editor for short social videos (reels, testimonials, property promos).

- **Free mode**: everything runs in the browser. No uploads, no paid APIs, no server-side rendering.
- **Low-cost mode**: you describe the edit in plain words. **Claude Haiku 5.5** gets only the timestamped transcript and 6 small frames and returns a JSON edit plan, which your browser then renders. Each edit typically costs **about $0.001–0.003**.

Built with Next.js + TypeScript, [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm) for rendering, and open-source [Whisper](https://github.com/openai/whisper) (via [transformers.js](https://github.com/huggingface/transformers.js)) for transcription.

---

## Features

| | Free | Low-cost |
|---|:-:|:-:|
| Upload video (≤ 5 min, ≤ 500 MB), logo, background music | ✅ | ✅ |
| Remove silences (adjustable threshold / minimum pause / padding) | ✅ | ✅ |
| Auto captions with Whisper in the browser, editable line by line | ✅ | ✅ |
| Crop to 9:16, 1:1, 16:9 (or keep original), with crop position | ✅ | ✅ |
| Logo overlay (position and size), background music (volume, fade-out) | ✅ | ✅ |
| Hook title for the first 3 seconds | ✅ | ✅ |
| Live preview (skips removed parts) and MP4 export/download | ✅ | ✅ |
| Small watermark | yes | **no** |
| "Make a 30s reel from the best parts": AI edit plan | — | ✅ |
| Change requests in plain words, undo | — | ✅ |
| Estimated cost before each edit, actual cost after | — | ✅ |
| Daily spending limit (enforced on the server) | — | ✅ |
| Editing styles ("skills") as separate files | ✅ (presets) | ✅ (presets and AI instructions) |

---

## Setup

Requirements: **Node.js 20+** (tested with Node 24) and a recent **Chrome or Edge** (tested in Chromium; see "Known limitations").

```bash
git clone https://github.com/Akashsingh512/animated-disco.git
cd animated-disco
npm install
npm run setup        # copies ffmpeg.wasm + ONNX Runtime files into public/ (see note)
npm run dev          # http://localhost:3000
```

> **Note:** npm 11 may block install scripts and print `allow-scripts` warnings. That's harmless. `npm run setup` does the one copy step this project needs. Run it again after upgrading `@ffmpeg/*` or `@huggingface/transformers`.

For a production build: `npm run build && npm start`.

### Enabling Low-cost mode (optional, paid)

Low-cost mode calls the Anthropic API, which is billed to **your** Anthropic account. Only enable it if you want that.

1. Create an API key in the [Anthropic Console](https://console.anthropic.com/).
2. Create a file named **`.env.local`** in the project folder. Never commit it; `.gitignore` already excludes it:
   ```
   ANTHROPIC_API_KEY=sk-ant-...
   DAILY_LIMIT_USD=0.50     # default daily limit (can be changed in the UI)
   HARD_CAP_USD=5.00        # the UI can never raise the limit above this
   ```
3. Restart the server. The **Low-cost AI mode** tab will now work.

The key is read only by the server route `app/api/plan/route.ts`. It is never sent to the browser or included in browser code.

---

## How to use

1. **Upload** a video, and optionally a logo (transparent PNG works best) and music.
2. Pick a **style** (talking-head reel, testimonial, real estate promo) to set sensible defaults.
3. **Free mode**: click *Detect silences*, then *Auto-caption*, fix any caption text, choose the format, then *Export MP4*.
4. **Low-cost mode**: type what you want, e.g. *"make a 30s reel from the best parts"*.
   - Click **Estimate cost**. If the video has no transcript yet, one is made first.
   - Click **Create AI edit**. You'll see the plan: the parts kept and why, the length, and any warnings.
   - Ask for changes ("make it shorter", "no hook title", "start with the kitchen"), check the preview, then export.

### What is sent to Claude (Low-cost mode only)

- the **timestamped transcript** text
- **6 small JPEG frames** (256 px wide)
- your request, the chosen style's instructions, and (for revisions) the current plan

Your video and audio files are **never uploaded**.

### Costs (Claude Haiku 5.5)

Prices are $0.10 per million input tokens and $0.50 per million output tokens (for prompts up to 100K tokens). A typical request is 5k–10k input tokens plus about 1.5k output tokens, so **about $0.001–0.003 per edit**. Before each edit the app shows an estimate (token counting is free) and the maximum possible cost. The server reserves that maximum against the daily limit before calling the API, then records the actual cost from the API's usage report in `data/spend.json`.

---

## Skills (editing styles)

Each style is a Markdown file in [`skills/`](skills/). **To add a style, add a file; no code changes are needed.**

```markdown
---
id: podcast-clip            # optional (defaults to the file name)
name: Podcast clip
description: One-line description shown in the UI.
defaults:
  aspect: "9:16"            # 9:16 | 1:1 | 16:9 | original
  targetSeconds: 45         # target length for AI edits
  captionStyle: bold-center # bold-center | bottom-subtitle | none
  uppercaseCaptions: true
  removeSilences: true
  musicVolume: 0.1          # 0..1
  logoPosition: top-right   # top-right | top-left | bottom-right | bottom-left
---
# Instructions for the AI editor
Plain-language editing rules: what to keep, what to cut, pacing, hook title, etc.
```

The front matter sets the presets in both modes. The text below it is added to Claude's instructions in Low-cost mode. Invalid files are skipped with a server-side log message.

Included: `talking-head-reel.md`, `testimonial.md`, `real-estate-promo.md`.

---

## Tests

```bash
npm test                 # unit tests + real render test with native ffmpeg (needs ffmpeg/ffprobe on PATH)

# Free mode end-to-end in headless Chromium (needs ffmpeg/ffprobe on PATH)
powershell -ExecutionPolicy Bypass -File scripts/make-sample.ps1   # Windows: builds test-assets/sample.mp4 (TTS speech with pauses), logo, music
# other OSes: put any short speech video at test-assets/sample.mp4 (the E2E checks words from the Windows sample)
npm run build && npx next start -p 3123
APP_URL=http://localhost:3123 npm run test:e2e

# Low-cost mode end-to-end against a LOCAL MOCK of the Anthropic API (costs nothing)
npm run mock:anthropic
ANTHROPIC_API_KEY=mock-key ANTHROPIC_BASE_URL=http://localhost:4010 npx next start -p 3124
APP_URL=http://localhost:3124 npm run test:e2e:lowcost
```

The E2E tests use `playwright-core` with an installed Chromium (set `CHROME_PATH` if it isn't found automatically).

Last results (Windows 11, Chromium, 39 s 1080p sample):

| Step | Result |
|---|---|
| Free | silences 39 s → 19 s; 14 caption lines with correct text; export 480×854 H.264/AAC 19.0 s; watermark, logo, hook and edited caption visible; no CDN requests. **PASS** |
| Low-cost (mock API) | estimate shown, plan applied (out-of-range segment caught), revision applied, 9:16 export, no watermark, 6 frames + transcript sent, daily limit blocks the call. **PASS** |
| Unit/native | segment maths, caption remapping, plan validation, cost maths, rotated phone video. **PASS** |

---

## Architecture

```
app/
  page.tsx                 -> components/Editor.tsx (all UI state)
  api/config/route.ts      -> is Low-cost mode configured? + today's spend
  api/skills/route.ts      -> lists skills/*.md
  api/plan/route.ts        -> estimate (dryRun) or Claude call + validation + spend tracking
  api/settings/route.ts    -> change daily limit (capped by HARD_CAP_USD)
components/
  Preview.tsx              -> live preview (CSS crop, overlays, skips cut parts)
  CaptionEditor.tsx        -> editable caption lines
  LowCostPanel.tsx         -> prompt, estimate, plan, revisions, budget
lib/
  ffmpeg-client.ts         -> ffmpeg.wasm wrapper (WORKERFS mount, silences, audio, frames, render)
  render-args.ts           -> builds the single ffmpeg command (cut -> crop -> scale -> subtitles -> logo; audio mix)
  captions.ts              -> Whisper words -> caption lines; .ass subtitle file (captions, hook, watermark)
  segments.ts              -> keep/cut maths, source<->output time mapping
  plan-schema.ts           -> Zod schema for the AI plan + validation
  pricing.ts               -> Haiku 5.5 prices, cost maths
  server/                  -> server-only: skills loader, prompt builder, spend store
workers/whisper.worker.ts  -> Whisper in a Web Worker (audio split at quiet points, word timestamps)
skills/                    -> editing styles
```

Rendering is one ffmpeg pass: `fps` → `select`/`aselect` (keep parts) → `crop` → `scale` → `subtitles` (libass, bundled OFL font) → `overlay` (logo). Music is looped, trimmed, faded out and mixed with `amix`.

---

## Licences (checked with `npm run licenses`)

82 production packages: 50 MIT, 13 BSD-3-Clause, 10 Apache-2.0, 3 ISC, plus:

| Component | Licence | Commercial use? |
|---|---|---|
| **`@ffmpeg/core` (ffmpeg.wasm core)** | **GPL-2.0-or-later** (built with `--enable-gpl --enable-libx264`) | ⚠️ **Needs attention.** See below. |
| `@img/sharp-*` (libvips, via `next` and `transformers.js`) | Apache-2.0 AND LGPL-3.0-or-later | OK. Only used on the server by Next image tooling, not shipped to browsers. LGPL allows commercial use. |
| `caniuse-lite` (via Next.js) | CC-BY-4.0 | OK (attribution, build-time data) |
| `fast-sha256` / `type-fest` | Unlicense / MIT-or-CC0 | OK |
| `@ffmpeg/ffmpeg`, `@ffmpeg/util` | MIT | OK |
| `@huggingface/transformers` | Apache-2.0 | OK |
| `onnxruntime-web` | MIT | OK |
| `@anthropic-ai/sdk` | Apache-2.0 | OK |
| Next.js, React, Zod, gray-matter | MIT | OK |
| Whisper model weights (OpenAI) | MIT | OK |
| ONNX conversions `onnx-community/whisper-*_timestamped` | no licence stated on the model card (derived from the MIT weights) | Probably OK, but unconfirmed. `onnx-community/whisper-base` is Apache-2.0 (no word timestamps; the app falls back to segment timestamps). |
| Anton font (`public/fonts`) | SIL OFL 1.1 | OK. You can't sell the font on its own. |

### The ffmpeg.wasm GPL issue

The standard `@ffmpeg/core` is built with x264 and `--enable-gpl`, so the `.wasm` file your site sends to every visitor is **GPL-2.0 software you are distributing**.

**Commercial use is allowed**, but you must comply with the GPL:
- offer the complete corresponding source of that core (the ffmpeg.wasm build scripts, FFmpeg and x264 sources at the matching versions) and include the licence text;
- do not add restrictions on users' rights for that component.

Whether your own app code must also be GPL is a grey area. Here the core runs as a separate program in a worker and gets command-line arguments, which is an argument for separation, but **get legal advice before a commercial launch.** H.264/AAC may also involve patent licensing in some countries.

Ways to remove the GPL dependency, if needed:
1. **Custom LGPL build of ffmpeg.wasm** (no `--enable-gpl`, no x264 or x265), and encode H.264 with the browser's built-in **WebCodecs `VideoEncoder`** plus an MIT MP4 muxer. Most robust, but a moderate amount of work.
2. LGPL core + **VP9/WebM output** (libvpx is BSD). Simple, but WebM is less convenient for Instagram/TikTok uploads.
3. LGPL core + OpenH264 (BSD source, but Cisco's patent cover applies only to Cisco's own binaries, which can't be loaded into wasm).

**None of these have been built yet.** This is a decision for you.

---

## What is still missing / known limitations

**Not verified yet**
- **No live call to the real Claude API has been made.** No API key was available, and spending money needs your approval. Low-cost mode was tested end to end against a local mock that follows the same request/response format (the real SDK is used). The first real request may need prompt tuning.
- Only tested in **headless Chromium on Windows**, with a generated 39 s sample. Not tested: Safari, Firefox, mobile browsers, a real phone video (rotation handling is unit-tested with native ffmpeg only), variable-frame-rate footage, or files near the 5 min / 500 MB limits.

**Performance**
- ffmpeg.wasm runs **single-threaded**. On the test PC a 19 s 480p export took 30–90 s, so expect roughly 2–5× the video length at 480p, longer at 720p/1080p. The multi-threaded core (`@ffmpeg/core-mt`) needs COOP/COEP headers and is not set up.
- Whisper downloads about 80 MB from Hugging Face the first time (cached afterwards). Transcription runs on the CPU (WASM); WebGPU is not enabled.
- The finished MP4 is held in browser memory; very long 1080p exports may fail on low-memory devices.

**Features**
- The AI can only keep parts **in their original order** (no reordering or B-roll).
- Music is at a fixed volume, with no automatic ducking under speech. Crop is a fixed position (no face tracking). There's one caption font and no word-by-word highlight.
- The watermark is added in the browser, so a technical user could remove it. It is not a licensing or anti-tamper measure.

**Before any public deployment** (nothing has been deployed)
- The API routes have **no login**. Anyone who can reach the server could spend up to the daily limit and raise it up to `HARD_CAP_USD`. Add authentication first.
- Spend tracking is a local JSON file for a single server process. Serverless or multi-instance hosting needs a database/KV store.
- Rate limiting per user is not implemented.

---

## Development notes

- The ffmpeg.wasm worker and core, and the ONNX Runtime wasm, are served from `/public` (copied by `npm run setup`), so no CDN is needed and the bundler never touches the ffmpeg worker.
- The uploaded video is mounted read-only with WORKERFS, so it is not copied into wasm memory.
- Whisper audio is split at the quietest point before each 28 s boundary and transcribed without overlap. This avoids duplicated words that overlapping chunks produced with word timestamps.
