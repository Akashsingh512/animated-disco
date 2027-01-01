"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Preview from "./Preview";
import CaptionEditor from "./CaptionEditor";
import LowCostPanel, { type AppliedPlan } from "./LowCostPanel";
import type { Aspect, Caption, CaptionStyle, EditSettings, LogoPosition, Quality, Segment, SilenceOptions, VideoInfo } from "@/lib/types";
import { LIMITS } from "@/lib/types";
import type { Skill } from "@/lib/skill-types";
import { intersect, keepFromSilences, totalDuration } from "@/lib/segments";
import { chunksToCaptions, wordsToCaptions } from "@/lib/captions";
import { WHISPER_MODELS } from "@/lib/whisper-client";

type Mode = "free" | "lowcost";
interface AppConfig {
  lowCostAvailable: boolean;
}

const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const secs = (s: number) => `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;

export default function Editor() {
  const [mode, setMode] = useState<Mode>("free");
  const [config, setConfig] = useState<AppConfig>({ lowCostAvailable: false });
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillId, setSkillId] = useState("");

  // media
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoPath, setVideoPath] = useState<string | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [musicFile, setMusicFile] = useState<File | null>(null);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);

  // edit settings
  const [silenceOpts, setSilenceOpts] = useState<SilenceOptions>({ noiseDb: -30, minSilence: 0.6, padding: 0.15 });
  const [silenceKeep, setSilenceKeep] = useState<Segment[] | null>(null);
  const [removeSilences, setRemoveSilences] = useState(true);
  const [planKeep, setPlanKeep] = useState<Segment[] | null>(null);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [whisperModel, setWhisperModel] = useState<string>(WHISPER_MODELS[0].id);
  const [language, setLanguage] = useState("english");
  const [aspect, setAspect] = useState<Aspect>("9:16");
  const [cropFocusX, setCropFocusX] = useState(0.5);
  const [quality, setQuality] = useState<Quality>("720p");
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>("bold-center");
  const [uppercase, setUppercase] = useState(true);
  const [hookText, setHookText] = useState("");
  const [logoPosition, setLogoPosition] = useState<LogoPosition>("top-right");
  const [logoScale, setLogoScale] = useState(0.18);
  const [musicVolume, setMusicVolume] = useState(0.12);

  // status
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; size: number; duration: number } | null>(null);

  useEffect(() => {
    fetch("/api/config").then((r) => (r.ok ? r.json() : null)).then((c) => c && setConfig(c)).catch(() => {});
    fetch("/api/skills").then((r) => r.json()).then((d) => setSkills(d.skills ?? [])).catch(() => {});
  }, []);

  const applySkill = useCallback(
    (id: string) => {
      setSkillId(id);
      const s = skills.find((k) => k.id === id);
      if (!s) return;
      const d = s.defaults;
      setAspect(d.aspect);
      setCaptionStyle(d.captionStyle);
      setUppercase(d.uppercaseCaptions);
      setRemoveSilences(d.removeSilences);
      setMusicVolume(d.musicVolume);
      setLogoPosition(d.logoPosition);
    },
    [skills],
  );

  const keep = useMemo<Segment[]>(() => {
    if (!info) return [];
    const base = planKeep ?? [{ start: 0, end: info.duration }];
    return removeSilences && silenceKeep ? intersect(base, silenceKeep) : base;
  }, [info, planKeep, removeSilences, silenceKeep]);

  const watermark = mode === "free";

  const settings: EditSettings = {
    keep, aspect, cropFocusX, quality, captions, captionStyle, uppercaseCaptions: uppercase, hookText,
    logoPosition, logoScale, musicVolume, watermark,
  };

  async function task<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    setError(null);
    setStatus("");
    try {
      return await fn();
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  async function onVideo(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > LIMITS.maxSizeBytes) {
      setError(`This file is ${mb(file.size)}. The limit is 500 MB.`);
      return;
    }
    await task("Reading video…", async () => {
      const ff = await import("@/lib/ffmpeg-client");
      const path = await ff.mountVideo(file);
      const vi = await ff.probe(path, file.size);
      if (vi.duration > LIMITS.maxDurationSec) throw new Error(`This video is ${secs(vi.duration)} long. The limit is 5 minutes.`);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoFile(file);
      setVideoUrl(URL.createObjectURL(file));
      setVideoPath(path);
      setInfo(vi);
      setSilenceKeep(null);
      setPlanKeep(null);
      setCaptions([]);
      setResult(null);
    });
  }

  function onAsset(kind: "logo" | "music", file: File | undefined) {
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) {
      setError(`${kind === "logo" ? "Logo" : "Music"} file is too large (max 50 MB).`);
      return;
    }
    const url = URL.createObjectURL(file);
    if (kind === "logo") {
      if (logoUrl) URL.revokeObjectURL(logoUrl);
      setLogoFile(file);
      setLogoUrl(url);
    } else {
      if (musicUrl) URL.revokeObjectURL(musicUrl);
      setMusicFile(file);
      setMusicUrl(url);
    }
  }

  const detectSilences = () =>
    task("Finding silences…", async () => {
      const ff = await import("@/lib/ffmpeg-client");
      const sil = await ff.detectSilences(videoPath!, info!.duration, silenceOpts);
      setSilenceKeep(keepFromSilences(sil, info!.duration, silenceOpts));
      setRemoveSilences(true);
    });

  const runTranscription = () =>
    task("Transcribing…", async () => {
      const ff = await import("@/lib/ffmpeg-client");
      const { transcribe } = await import("@/lib/whisper-client");
      setStatus("Extracting audio…");
      const audio = await ff.extractAudio16k(videoPath!);
      const res = await transcribe(audio, whisperModel, language || null, setStatus);
      const caps = res.wordLevel ? wordsToCaptions(res.chunks) : chunksToCaptions(res.chunks);
      setCaptions(caps);
      return caps;
    });

  const exportVideo = () =>
    task("Rendering…", async () => {
      setProgress(0);
      if (result) URL.revokeObjectURL(result.url);
      setResult(null);
      const ff = await import("@/lib/ffmpeg-client");
      const blob = await ff.render(videoPath!, info!, settings, logoFile, musicFile, setProgress);
      setResult({ url: URL.createObjectURL(blob), size: blob.size, duration: totalDuration(keep) });
    });

  const cancel = async () => {
    const ff = await import("@/lib/ffmpeg-client");
    ff.cancelFFmpeg();
    setBusy(null);
    setStatus("Cancelled.");
    if (videoFile) await onVideo(videoFile); // reload + remount
  };

  function applyPlan(p: AppliedPlan) {
    setPlanKeep(p.segments);
    setRemoveSilences(p.removeSilences && !!silenceKeep);
    if (p.removeSilences && !silenceKeep) void detectSilences();
    setAspect(p.aspect);
    setCaptionStyle(p.captionStyle);
    setUppercase(p.uppercase);
    setHookText(p.hookText);
    if (p.musicVolume !== null) setMusicVolume(p.musicVolume);
    if (p.logoPosition) setLogoPosition(p.logoPosition);
    setResult(null);
  }

  const disabled = !!busy;
  const filename = `${(videoFile?.name ?? "video").replace(/\.[^.]+$/, "")}-edited.mp4`;

  return (
    <div className="app">
      <header className="top">
        <h1>AI Video Editor</h1>
        <div className="modes" role="tablist">
          <button role="tab" aria-selected={mode === "free"} className={mode === "free" ? "on" : ""} onClick={() => setMode("free")}>
            Free mode
          </button>
          <button
            role="tab"
            aria-selected={mode === "lowcost"}
            className={mode === "lowcost" ? "on" : ""}
            onClick={() => setMode("lowcost")}
            title={config.lowCostAvailable ? "" : "Add ANTHROPIC_API_KEY to .env.local to enable"}
          >
            Low-cost AI mode
          </button>
        </div>
      </header>
      <p className="sub">
        {mode === "free"
          ? "Everything runs in your browser: no uploads, no paid APIs. Exports include a small watermark. Limits: 5 minutes, 500 MB."
          : "Describe the edit you want. Claude Haiku 5.5 sees only the timestamped transcript and a few small frames, then returns an edit plan that your browser renders. No watermark."}
      </p>

      {error && <div className="error" role="alert">{error}</div>}
      {busy && (
        <div className="busy" data-testid="busy">
          <span className="spinner" /> {busy} {status && <em>{status}</em>}
          {busy === "Rendering…" && <progress value={progress} max={1} />}
          {(busy === "Rendering…" || busy === "Transcribing…") && <button onClick={cancel}>Cancel</button>}
        </div>
      )}

      <div className="layout">
        <div className="controls">
          <section>
            <h2>1. Upload</h2>
            <label className="file">
              Video (MP4/MOV/WebM, ≤5 min, ≤500 MB)
              <input data-testid="video-input" type="file" accept="video/*" disabled={disabled} onChange={(e) => onVideo(e.target.files?.[0])} />
            </label>
            {info && (
              <p className="hint" data-testid="video-info">
                {videoFile?.name}: {secs(info.duration)}, {info.width}×{info.height}, {mb(info.sizeBytes)}
                {!info.hasAudio && " (no audio track)"}
              </p>
            )}
            <label className="file">
              Logo (PNG with transparency works best)
              <input data-testid="logo-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onAsset("logo", e.target.files?.[0])} />
            </label>
            <label className="file">
              Background music (MP3/WAV/M4A)
              <input data-testid="music-input" type="file" accept="audio/*" onChange={(e) => onAsset("music", e.target.files?.[0])} />
            </label>
          </section>

          <section>
            <h2>2. Style</h2>
            <select data-testid="skill-select" value={skillId} onChange={(e) => applySkill(e.target.value)}>
              <option value="">Custom (no preset)</option>
              {skills.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            {skillId && <p className="hint">{skills.find((s) => s.id === skillId)?.description}</p>}
          </section>

          {mode === "lowcost" && (
            <LowCostPanel
              enabled={config.lowCostAvailable}
              info={info}
              videoPath={videoPath}
              captions={captions}
              skillId={skillId}
              silenceKeep={silenceKeep}
              busy={disabled}
              hasMusic={!!musicFile}
              hasLogo={!!logoFile}
              ensureTranscript={async () => {
                if (captions.length || !info?.hasAudio) return captions;
                const caps = await runTranscription();
                if (!caps) throw new Error("Transcription failed, so there is nothing to send to the AI yet.");
                return caps;
              }}
              onApply={applyPlan}
              onClearPlan={() => setPlanKeep(null)}
              planActive={!!planKeep}
            />
          )}

          <section>
            <h2>3. Remove silences</h2>
            <div className="row">
              <label>Quiet below <input type="number" value={silenceOpts.noiseDb} step={1} onChange={(e) => setSilenceOpts({ ...silenceOpts, noiseDb: +e.target.value })} /> dB</label>
              <label>for at least <input type="number" value={silenceOpts.minSilence} step={0.1} min={0.2} onChange={(e) => setSilenceOpts({ ...silenceOpts, minSilence: +e.target.value })} /> s</label>
              <label>padding <input type="number" value={silenceOpts.padding} step={0.05} min={0} onChange={(e) => setSilenceOpts({ ...silenceOpts, padding: +e.target.value })} /> s</label>
            </div>
            <button data-testid="detect-silences" disabled={!info || disabled} onClick={detectSilences}>Detect silences</button>
            {silenceKeep && info && (
              <>
                <label className="check">
                  <input type="checkbox" checked={removeSilences} onChange={(e) => setRemoveSilences(e.target.checked)} /> Remove silences
                </label>
                <p className="hint" data-testid="silence-result">
                  {secs(info.duration)} → {secs(totalDuration(removeSilences ? intersect(planKeep ?? [{ start: 0, end: info.duration }], silenceKeep) : planKeep ?? [{ start: 0, end: info.duration }]))} ({silenceKeep.length} parts kept)
                </p>
              </>
            )}
          </section>

          <section>
            <h2>4. Captions</h2>
            <div className="row">
              <select value={whisperModel} onChange={(e) => setWhisperModel(e.target.value)}>
                {WHISPER_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="language">
                <option value="english">English</option>
                <option value="">Auto-detect language</option>
                <option value="hindi">Hindi</option>
                <option value="spanish">Spanish</option>
                <option value="french">French</option>
                <option value="german">German</option>
              </select>
            </div>
            <button data-testid="transcribe" disabled={!info || !info.hasAudio || disabled} onClick={runTranscription}>
              {captions.length ? "Re-transcribe" : "Auto-caption (Whisper, in your browser)"}
            </button>
            <div className="row">
              <label>Style
                <select data-testid="caption-style" value={captionStyle} onChange={(e) => setCaptionStyle(e.target.value as CaptionStyle)}>
                  <option value="bold-center">Bold, centre</option>
                  <option value="bottom-subtitle">Subtitle, bottom</option>
                  <option value="none">No captions</option>
                </select>
              </label>
              <label className="check"><input type="checkbox" checked={uppercase} onChange={(e) => setUppercase(e.target.checked)} /> UPPERCASE</label>
            </div>
            <label>Hook title (first 3 s, optional)
              <input data-testid="hook-text" type="text" value={hookText} maxLength={60} onChange={(e) => setHookText(e.target.value)} placeholder="e.g. CITY VIEW APARTMENT" />
            </label>
            <CaptionEditor captions={captions} onChange={setCaptions} keep={keep} />
          </section>

          <section>
            <h2>5. Format</h2>
            <div className="seg" role="group" aria-label="aspect ratio">
              {(["9:16", "1:1", "16:9", "original"] as Aspect[]).map((a) => (
                <button key={a} data-testid={`aspect-${a}`} className={aspect === a ? "on" : ""} onClick={() => setAspect(a)}>
                  {a === "original" ? "Original" : a}
                </button>
              ))}
            </div>
            {aspect !== "original" && (
              <label>Crop position (left ↔ right)
                <input type="range" min={0} max={1} step={0.01} value={cropFocusX} onChange={(e) => setCropFocusX(+e.target.value)} />
              </label>
            )}
            <label>Export quality
              <select data-testid="quality" value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
                <option value="480p">480p (fastest)</option>
                <option value="720p">720p (recommended)</option>
                <option value="1080p">1080p (slow in the browser)</option>
              </select>
            </label>
          </section>

          <section>
            <h2>6. Logo & music</h2>
            <div className="row">
              <label>Logo position
                <select value={logoPosition} onChange={(e) => setLogoPosition(e.target.value as LogoPosition)} disabled={!logoFile}>
                  <option value="top-right">Top right</option>
                  <option value="top-left">Top left</option>
                  <option value="bottom-right">Bottom right</option>
                  <option value="bottom-left">Bottom left</option>
                </select>
              </label>
              <label>Logo size
                <input type="range" min={0.08} max={0.4} step={0.01} value={logoScale} onChange={(e) => setLogoScale(+e.target.value)} disabled={!logoFile} />
              </label>
            </div>
            <label>Music volume {Math.round(musicVolume * 100)}%
              <input type="range" min={0} max={1} step={0.01} value={musicVolume} onChange={(e) => setMusicVolume(+e.target.value)} disabled={!musicFile} />
            </label>
          </section>
        </div>

        <aside className="side">
          {videoUrl && info ? (
            <Preview
              videoUrl={videoUrl} info={info} keep={keep} aspect={aspect} cropFocusX={cropFocusX}
              captions={captions} captionStyle={captionStyle} uppercase={uppercase} hookText={hookText}
              logoUrl={logoUrl} logoPosition={logoPosition} logoScale={logoScale}
              musicUrl={musicUrl} musicVolume={musicVolume} watermark={watermark}
            />
          ) : (
            <div className="empty">Upload a video to start.</div>
          )}
          <button className="primary" data-testid="export" disabled={!info || disabled || keep.length === 0} onClick={exportVideo}>
            Export MP4{info ? ` (${secs(totalDuration(keep))})` : ""}
          </button>
          {result && (
            <div className="result" data-testid="result">
              <h3>Exported video</h3>
              <video src={result.url} controls playsInline />
              <a className="primary" href={result.url} download={filename} data-testid="download">
                Download MP4 ({mb(result.size)})
              </a>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
