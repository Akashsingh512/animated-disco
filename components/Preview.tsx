"use client";
import { useEffect, useRef, useState } from "react";
import type { Aspect, Caption, CaptionStyle, LogoPosition, Segment, VideoInfo } from "@/lib/types";
import { nextKeptTime, sourceToOutput, totalDuration } from "@/lib/segments";
import { outputSize } from "@/lib/render-args";

interface Props {
  videoUrl: string;
  info: VideoInfo;
  keep: Segment[];
  aspect: Aspect;
  cropFocusX: number;
  captions: Caption[];
  captionStyle: CaptionStyle;
  uppercase: boolean;
  hookText: string;
  logoUrl: string | null;
  logoPosition: LogoPosition;
  logoScale: number;
  musicUrl: string | null;
  musicVolume: number;
  watermark: boolean;
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

/**
 * Live preview: plays the original file, skipping removed parts, with CSS crop and
 * overlays that mirror what ffmpeg will burn in. The exported MP4 is the source of truth.
 */
export default function Preview(p: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const [t, setT] = useState(0);
  const keepRef = useRef(p.keep);
  keepRef.current = p.keep;

  // rAF loop: skip cut-out gaps precisely (timeupdate fires only ~4x/s).
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && !v.paused) {
        const next = nextKeptTime(v.currentTime, keepRef.current);
        if (next === null) {
          v.pause();
          musicRef.current?.pause();
        } else if (next - v.currentTime > 0.05) v.currentTime = next;
      }
      if (v) setT(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (musicRef.current) musicRef.current.volume = Math.min(1, p.musicVolume);
  }, [p.musicVolume]);

  const onPlay = () => {
    const v = videoRef.current!;
    const next = nextKeptTime(v.currentTime, p.keep);
    if (next === null) v.currentTime = p.keep[0]?.start ?? 0;
    else if (next > v.currentTime) v.currentTime = next;
    const m = musicRef.current;
    if (m) {
      const out = sourceToOutput(v.currentTime, p.keep) ?? 0;
      if (m.duration) m.currentTime = out % m.duration;
      m.play().catch(() => {});
    }
  };
  const onPause = () => musicRef.current?.pause();

  const size = outputSize(p.aspect, "720p", p.info);
  const outT = sourceToOutput(t, p.keep);
  const cap = p.captionStyle === "none" ? undefined : p.captions.find((c) => t >= c.start && t <= c.end);
  const showHook = !!p.hookText.trim() && outT !== null && outT < 3;
  const logoPos: Record<LogoPosition, React.CSSProperties> = {
    "top-right": { top: "4%", right: "4%" },
    "top-left": { top: "4%", left: "4%" },
    "bottom-right": { bottom: "4%", right: "4%" },
    "bottom-left": { bottom: "4%", left: "4%" },
  };

  return (
    <div className="preview">
      <div className="frame" style={{ aspectRatio: `${size.width} / ${size.height}` }} data-testid="preview-frame">
        <video
          ref={videoRef}
          src={p.videoUrl}
          controls
          playsInline
          onPlay={onPlay}
          onPause={onPause}
          style={{
            objectFit: p.aspect === "original" ? "contain" : "cover",
            objectPosition: `${p.cropFocusX * 100}% 50%`,
          }}
        />
        {showHook && <div className="ov-hook">{p.hookText.toUpperCase()}</div>}
        {cap && (
          <div className={`ov-caption ${p.captionStyle}`}>{p.uppercase ? cap.text.toUpperCase() : cap.text}</div>
        )}
        {p.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="ov-logo" src={p.logoUrl} alt="logo" style={{ width: `${p.logoScale * 100}%`, ...logoPos[p.logoPosition] }} />
        )}
        {p.watermark && <div className="ov-watermark">Made with AI Video Editor (free)</div>}
      </div>
      {p.musicUrl && <audio ref={musicRef} src={p.musicUrl} loop />}
      <div className="preview-meta">
        <span>Source {fmt(t)} / {fmt(p.info.duration)}</span>
        <span>
          Output {outT === null ? "—" : fmt(outT)} / {fmt(totalDuration(p.keep))}
        </span>
        <span>{size.width}×{size.height} preview</span>
      </div>
    </div>
  );
}
