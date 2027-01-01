"use client";
import { useEffect, useRef, useState } from "react";
import type { Aspect, Caption, CaptionStyle, LogoPosition, Segment, VideoInfo } from "@/lib/types";
import type { EditPlan } from "@/lib/plan-schema";
import { formatUsd } from "@/lib/pricing";

export interface AppliedPlan {
  segments: Segment[];
  removeSilences: boolean;
  aspect: Aspect;
  captionStyle: CaptionStyle;
  uppercase: boolean;
  hookText: string;
  musicVolume: number | null;
  logoPosition: LogoPosition | null;
}

interface Props {
  enabled: boolean;
  info: VideoInfo | null;
  videoPath: string | null;
  captions: Caption[];
  skillId: string;
  silenceKeep: Segment[] | null;
  busy: boolean;
  hasMusic: boolean;
  hasLogo: boolean;
  ensureTranscript: () => Promise<Caption[]>;
  onApply: (p: AppliedPlan) => void;
  onClearPlan: () => void;
  planActive: boolean;
}

interface Spend { spentUsd: number; dailyLimitUsd: number; hardCapUsd: number; calls: number }
interface Estimate { inputTokens: number; estCostUsd: number; maxCostUsd: number; method: string }
interface Frame { time: number; base64: string; width: number; height: number }
interface HistoryItem { instruction: string; plan: EditPlan; segments: Segment[]; outputSeconds: number; warnings: string[]; costUsd: number }

const FRAME_COUNT = 6;

export default function LowCostPanel(p: Props) {
  const [spend, setSpend] = useState<Spend | null>(null);
  const [limitInput, setLimitInput] = useState("");
  const [instruction, setInstruction] = useState("");
  const [estimate, setEstimate] = useState<{ key: string; value: Estimate } | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frames = useRef<{ path: string; frames: Frame[] } | null>(null);
  const pending = useRef<object | null>(null);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) => {
      if (c.spend) {
        setSpend(c.spend);
        setLimitInput(String(c.spend.dailyLimitUsd));
      }
    }).catch(() => {});
  }, []);

  // New video -> forget the old plans and frames.
  useEffect(() => {
    setHistory([]);
    setEstimate(null);
    frames.current = null;
  }, [p.videoPath]);

  const current = p.planActive ? history[history.length - 1] : undefined;

  if (!p.enabled) {
    return (
      <section data-testid="lowcost-disabled">
        <h2>AI edit (Low-cost mode)</h2>
        <p className="hint">
          Not configured. Create a file named <code>.env.local</code> in the project folder with{" "}
          <code>ANTHROPIC_API_KEY=your-key</code>, then restart the server. The key stays on the server and is never sent to the browser.
        </p>
      </section>
    );
  }

  async function getFrames(): Promise<Frame[]> {
    if (frames.current?.path === p.videoPath) return frames.current.frames;
    const ff = await import("@/lib/ffmpeg-client");
    const d = p.info!.duration;
    const times = Array.from({ length: FRAME_COUNT }, (_, i) => ((i + 0.5) * d) / FRAME_COUNT);
    const f = await ff.extractFrames(p.videoPath!, times, 256);
    frames.current = { path: p.videoPath!, frames: f };
    return f;
  }

  async function buildBody(dryRun: boolean) {
    const transcript = await p.ensureTranscript();
    const fr = await getFrames();
    return {
      dryRun,
      skillId: p.skillId,
      instruction: instruction.trim(),
      duration: p.info!.duration,
      transcript: transcript.map((c) => ({ start: +c.start.toFixed(2), end: +c.end.toFixed(2), text: c.text })),
      silenceKeep: p.silenceKeep,
      frames: fr,
      previousPlan: current?.plan ?? null,
      history: current ? history.map((h) => h.instruction) : [],
      hasMusic: p.hasMusic,
      hasLogo: p.hasLogo,
    };
  }

  async function post(body: object) {
    const res = await fetch("/api/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (data.spend) setSpend(data.spend);
    if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { data });
    return data;
  }

  // The estimate stays valid while the request text, style and current plan are unchanged.
  const keyOf = () => JSON.stringify([instruction.trim(), p.skillId, current?.plan ?? null]);

  async function getEstimate() {
    setError(null);
    setWorking("Preparing transcript and frames…");
    try {
      const body = await buildBody(true);
      setWorking("Estimating cost…");
      const data = await post(body);
      pending.current = { ...body, dryRun: false };
      setEstimate({ key: keyOf(), value: data.estimate });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(null);
    }
  }

  async function run() {
    if (!pending.current) return;
    setError(null);
    setWorking("Asking Claude Haiku 5.5 for an edit plan…");
    try {
      const data = await post(pending.current);
      const item: HistoryItem = {
        instruction: instruction.trim(),
        plan: data.plan,
        segments: data.segments,
        outputSeconds: data.outputSeconds,
        warnings: data.warnings ?? [],
        costUsd: data.costUsd,
      };
      setHistory((h) => [...(p.planActive ? h : []), item]);
      apply(item);
      setInstruction("");
      setEstimate(null);
      pending.current = null;
    } catch (e) {
      const d = (e as { data?: { costUsd?: number } }).data;
      setError((e instanceof Error ? e.message : String(e)) + (d?.costUsd ? ` (this attempt cost ${formatUsd(d.costUsd)})` : ""));
    } finally {
      setWorking(null);
    }
  }

  function apply(h: HistoryItem) {
    const pl = h.plan;
    p.onApply({
      segments: h.segments,
      removeSilences: pl.removeSilences,
      aspect: pl.aspect,
      captionStyle: pl.captions.enabled ? pl.captions.style : "none",
      uppercase: pl.captions.uppercase,
      hookText: pl.hookText,
      musicVolume: p.hasMusic ? pl.musicVolume : null,
      logoPosition: p.hasLogo ? pl.logoPosition : null,
    });
  }

  async function saveLimit() {
    const v = parseFloat(limitInput);
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dailyLimitUsd: v }) });
    const data = await res.json();
    if (data.spend) {
      setSpend(data.spend);
      setLimitInput(String(data.spend.dailyLimitUsd));
    }
  }

  const estimateFresh = estimate && estimate.key === keyOf();
  const totalCost = history.reduce((s, h) => s + h.costUsd, 0);
  const disabled = p.busy || !!working || !p.info;

  return (
    <section data-testid="lowcost-panel">
      <h2>AI edit (Low-cost mode)</h2>
      {spend && (
        <div className="row" data-testid="spend">
          <span className="hint">
            Today: <span className="cost">{formatUsd(spend.spentUsd)}</span> of {formatUsd(spend.dailyLimitUsd)} daily limit ({spend.calls} edits)
          </span>
          <label className="check">
            Limit $
            <input type="number" min={0} max={spend.hardCapUsd} step={0.1} value={limitInput} onChange={(e) => setLimitInput(e.target.value)} data-testid="limit-input" />
            <button onClick={saveLimit} data-testid="limit-save">Save</button>
          </label>
        </div>
      )}

      {current && (
        <div className="plan" data-testid="plan">
          <strong>Current AI plan</strong>
          <span>{current.plan.summary}</span>
          <span>
            {current.segments.length} parts, {current.outputSeconds.toFixed(1)} s, {current.plan.aspect}
            {current.plan.hookText && <> · hook “{current.plan.hookText}”</>}
          </span>
          <ol>
            {current.plan.segments.map((s, i) => (
              <li key={i}>{s.start.toFixed(1)}–{s.end.toFixed(1)} s: {s.reason}</li>
            ))}
          </ol>
          {current.warnings.map((w, i) => <span key={i} className="warn">⚠ {w}</span>)}
          <span className="cost" data-testid="plan-cost">
            This edit cost {formatUsd(current.costUsd)} · session total {formatUsd(totalCost)}
          </span>
          <div className="row">
            <button onClick={() => { p.onClearPlan(); setHistory([]); }}>Remove AI plan</button>
            {history.length > 1 && (
              <button onClick={() => { const h = history.slice(0, -1); setHistory(h); apply(h[h.length - 1]); }}>Undo last change</button>
            )}
          </div>
        </div>
      )}

      <label>
        {current ? "Ask for changes in plain words" : "What do you want?"}
        <textarea
          data-testid="ai-instruction"
          rows={3}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder={current ? "e.g. make it shorter, start with the kitchen, no hook title" : "e.g. make a 30s reel from the best parts"}
        />
      </label>
      <p className="hint">
        Sent to Claude: the timestamped transcript{p.captions.length ? ` (${p.captions.length} lines)` : " (created automatically first)"} and {FRAME_COUNT} small frames. Your video is never uploaded.
      </p>
      {!estimateFresh ? (
        <button data-testid="ai-estimate" disabled={disabled || instruction.trim().length < 3} onClick={getEstimate}>
          Estimate cost
        </button>
      ) : (
        <div className="plan">
          <span data-testid="ai-estimate-result">
            Estimated cost: <span className="cost">{formatUsd(estimate.value.estCostUsd)}</span> (at most {formatUsd(estimate.value.maxCostUsd)}) · about{" "}
            {estimate.value.inputTokens.toLocaleString()} input tokens{estimate.value.method === "heuristic" ? " (rough estimate)" : ""}
          </span>
          <button className="primary" data-testid="ai-run" disabled={disabled} onClick={run}>
            {current ? "Apply change" : "Create AI edit"} (~{formatUsd(estimate.value.estCostUsd)})
          </button>
        </div>
      )}
      {working && <p className="hint"><span className="spinner" /> {working}</p>}
      {error && <p className="warn" role="alert" data-testid="ai-error">{error}</p>}
    </section>
  );
}
