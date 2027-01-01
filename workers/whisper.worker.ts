/// <reference lib="webworker" />
// Runs open-source Whisper (via transformers.js + ONNX Runtime Web) entirely in
// the browser. The model is downloaded once from Hugging Face and cached.
import { pipeline, env } from "@huggingface/transformers";
import { splitAtQuietPoints } from "../lib/audio-split";

env.allowLocalModels = false;
// Load the ONNX Runtime wasm from our own server (copied to /public/ort at install).
if (env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = new URL("/ort/", self.location.origin).href;

type Req = { type: "transcribe"; audio: Float32Array; model: string; language: string | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let asr: any = null;
let loadedModel = "";

const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (e: MessageEvent<Req>) => {
  const { audio, model, language } = e.data;
  try {
    if (!asr || loadedModel !== model) {
      post({ type: "status", text: "Downloading speech model (first time only)…" });
      asr = await pipeline("automatic-speech-recognition", model, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (p: { status: string; file?: string; progress?: number }) => {
          if (p.status === "progress" && p.file?.endsWith(".onnx")) post({ type: "download", file: p.file, progress: p.progress ?? 0 });
        },
      });
      loadedModel = model;
    }
    const windows = splitAtQuietPoints(audio);
    const opts = { task: "transcribe", ...(language ? { language } : {}) };
    let wordLevel = true;
    const chunks: { text: string; start: number; end: number }[] = [];
    const texts: string[] = [];
    for (let i = 0; i < windows.length; i++) {
      post({ type: "status", text: `Transcribing part ${i + 1} of ${windows.length}…` });
      const w = windows[i];
      const offset = w.start / 16000;
      const piece = audio.subarray(w.start, w.end);
      let out;
      if (wordLevel) {
        try {
          out = await asr(piece, { ...opts, return_timestamps: "word" });
        } catch (err) {
          console.warn("word timestamps failed, falling back to segment timestamps", err);
          wordLevel = false;
        }
      }
      if (!out) out = await asr(piece, { ...opts, return_timestamps: true });
      texts.push(out.text);
      for (const c of (out.chunks ?? []) as { text: string; timestamp: [number, number | null] }[]) {
        const start = offset + (c.timestamp[0] ?? 0);
        const end = offset + (c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 0.5);
        chunks.push({ text: c.text, start, end: Math.min(end, w.end / 16000) });
      }
    }
    const out = { text: texts.join(" ").trim() };
    post({ type: "result", wordLevel, chunks, text: out.text });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
