"use client";
import type { Word } from "./types";

export const WHISPER_MODELS = [
  { id: "onnx-community/whisper-base_timestamped", label: "Whisper base (~80 MB, better)" },
  { id: "onnx-community/whisper-tiny_timestamped", label: "Whisper tiny (~40 MB, faster)" },
] as const;

export interface TranscribeResult {
  wordLevel: boolean;
  chunks: Word[];
  text: string;
}

let worker: Worker | null = null;

export function transcribe(
  audio: Float32Array,
  model: string,
  language: string | null,
  onStatus: (text: string) => void,
): Promise<TranscribeResult> {
  if (!worker) worker = new Worker(new URL("../workers/whisper.worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  return new Promise((resolve, reject) => {
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === "status") onStatus(m.text);
      else if (m.type === "download") onStatus(`Downloading ${m.file.split("/").pop()}: ${Math.round(m.progress)}%`);
      else if (m.type === "result") resolve({ wordLevel: m.wordLevel, chunks: m.chunks, text: m.text });
      else if (m.type === "error") reject(new Error(m.message));
    };
    w.onerror = (e) => reject(new Error(e.message || "Whisper worker crashed"));
    w.postMessage({ type: "transcribe", audio, model, language }, [audio.buffer]);
  });
}
