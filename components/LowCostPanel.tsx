"use client";
import type { Aspect, Caption, CaptionStyle, LogoPosition, Segment, VideoInfo } from "@/lib/types";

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
  ensureTranscript: () => Promise<Caption[]>;
  onApply: (p: AppliedPlan) => void;
  onClearPlan: () => void;
  planActive: boolean;
}

// Placeholder — implemented in step 3 (Low-cost mode).
export default function LowCostPanel(_props: Props) {
  return (
    <section>
      <h2>AI edit</h2>
      <p className="hint">Low-cost AI mode is not built yet.</p>
    </section>
  );
}
