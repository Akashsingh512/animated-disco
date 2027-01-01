import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Skill } from "../skill-types";
import { EditPlanSchema } from "../plan-schema";

/** Request body for /api/plan — validated so a client can't send huge payloads. */
export const PlanRequestSchema = z.object({
  dryRun: z.boolean().default(false),
  skillId: z.string().max(80).default(""),
  instruction: z.string().trim().min(3, "Describe the edit you want").max(2000),
  duration: z.number().positive().max(60 * 60),
  transcript: z.array(z.object({ start: z.number(), end: z.number(), text: z.string().max(500) })).max(3000),
  silenceKeep: z.array(z.object({ start: z.number(), end: z.number() })).max(1000).nullable().default(null),
  frames: z
    .array(
      z.object({
        time: z.number(),
        base64: z.string().max(400_000),
        width: z.number().int().positive().max(1024),
        height: z.number().int().positive().max(1024),
      }),
    )
    .max(8)
    .default([]),
  previousPlan: EditPlanSchema.nullable().default(null),
  history: z.array(z.string().max(2000)).max(10).default([]),
  hasMusic: z.boolean().default(false),
  hasLogo: z.boolean().default(false),
});
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

const BASE_SYSTEM = `You are a professional short-form video editor. You never see the video itself: you get a timestamped transcript (seconds in the ORIGINAL video), a few small sampled frames, and the user's request. You return an edit plan as JSON, which the app renders with FFmpeg.

Rules for the plan:
- "segments" are the parts of the ORIGINAL video to keep, in chronological order, not overlapping. They cannot be reordered.
- Use only times that exist in the transcript or the listed non-silent parts. Start each segment at the start time of a transcript line and end it at the end time of a transcript line, so no sentence or word is cut in half.
- Each segment should be at least 1 second long.
- The total kept duration should be close to the requested or target length (within about 15%). If the material is too short, keep the best material and say so in "summary".
- Never change the meaning of what was said by stitching fragments together.
- Set "removeSilences" true to also trim pauses inside kept parts (recommended for talking videos).
- If no music was uploaded, set "musicVolume" to 0. If music was uploaded keep it well below the voice (usually 0.05-0.2) unless the user asks otherwise.
- "hookText" is a short, punchy title (2-6 words) for the first seconds, or "" for none.
- "summary" is one or two plain sentences for a non-technical user.
- When you are given a current plan and a change request, apply ONLY the requested change and return the full updated plan.`;

export function buildSystem(skill: Skill | undefined): string {
  if (!skill) return BASE_SYSTEM;
  const d = skill.defaults;
  return `${BASE_SYSTEM}

## Editing style: ${skill.name}
Defaults for this style (the user's request overrides them): aspect ${d.aspect}, target length ${d.targetSeconds} s, captions ${d.captionStyle}${d.uppercaseCaptions ? " uppercase" : ""}, remove silences ${d.removeSilences}, music volume ${d.musicVolume}, logo ${d.logoPosition}.

${skill.instructions}`;
}

const fmtRanges = (r: { start: number; end: number }[]) => r.map((s) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}]`).join(" ");

export function buildMessages(req: PlanRequest, targetSeconds: number | undefined): Anthropic.MessageParam[] {
  const content: Anthropic.ContentBlockParam[] = [];
  for (const f of req.frames) {
    content.push({ type: "text", text: `Frame at ${f.time.toFixed(1)} s:` });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.base64 } });
  }
  const lines = req.transcript.map((t) => `[${t.start.toFixed(1)}-${t.end.toFixed(1)}] ${t.text}`).join("\n");
  let text = `Video duration: ${req.duration.toFixed(1)} s
${targetSeconds ? `Target length: about ${targetSeconds} s\n` : ""}Logo uploaded: ${req.hasLogo ? "yes" : "no"}. Music uploaded: ${req.hasMusic ? "yes" : "no"}.
${req.silenceKeep?.length ? `Non-silent parts (detected): ${fmtRanges(req.silenceKeep)}\n` : ""}
Transcript (start-end in seconds):
${lines || "(no speech detected)"}
`;
  if (req.previousPlan) {
    if (req.history.length) text += `\nEarlier requests, in order:\n${req.history.map((h, i) => `${i + 1}. ${h}`).join("\n")}\n`;
    text += `\nCurrent plan:\n${JSON.stringify(req.previousPlan)}\n\nChange request: ${req.instruction}`;
  } else {
    text += `\nUser request: ${req.instruction}`;
  }
  content.push({ type: "text", text });
  return [{ role: "user", content }];
}

/** Rough token estimate used only if the (free) token-counting endpoint fails. */
export function heuristicTokens(system: string, messages: Anthropic.MessageParam[]): number {
  let chars = system.length;
  let imageTokens = 0;
  for (const m of messages)
    for (const b of m.content as Anthropic.ContentBlockParam[]) {
      if (b.type === "text") chars += b.text.length;
      if (b.type === "image") imageTokens += 200; // small frames ≈ w*h/750
    }
  return Math.ceil(chars / 3.5) + imageTokens + 300; // + schema/format overhead
}
