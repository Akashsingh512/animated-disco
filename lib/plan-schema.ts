import { z } from "zod";
import type { Segment } from "./types";
import { normalize, totalDuration } from "./segments";

/**
 * The JSON edit plan Claude must return (enforced with structured outputs).
 * Numeric ranges are checked in validatePlan() rather than in the schema,
 * because structured outputs only support a subset of JSON Schema.
 */
export const EditPlanSchema = z.object({
  summary: z.string().describe("One or two plain sentences telling the user what you did."),
  aspect: z.enum(["9:16", "1:1", "16:9", "original"]),
  segments: z
    .array(
      z.object({
        start: z.number().describe("Start time in seconds in the ORIGINAL video"),
        end: z.number().describe("End time in seconds in the ORIGINAL video"),
        reason: z.string().describe("Why this part is kept (a few words)"),
      }),
    )
    .describe("Parts of the original video to keep, in chronological order, non-overlapping."),
  removeSilences: z.boolean().describe("Also trim pauses inside the kept parts"),
  captions: z.object({
    enabled: z.boolean(),
    style: z.enum(["bold-center", "bottom-subtitle"]),
    uppercase: z.boolean(),
  }),
  hookText: z.string().describe("Short title shown for the first 3 seconds, or empty string for none"),
  musicVolume: z.number().describe("Background music volume from 0 (off) to 1; speech must stay clear, usually 0.05-0.2"),
  logoPosition: z.enum(["top-right", "top-left", "bottom-right", "bottom-left"]),
});

export type EditPlan = z.infer<typeof EditPlanSchema>;

export interface ValidatedPlan {
  plan: EditPlan;
  segments: Segment[];
  outputSeconds: number;
  warnings: string[];
}

/**
 * Semantic checks on top of the schema: times inside the video, sorted,
 * non-overlapping, minimum length, sane values. Throws if nothing usable remains.
 */
export function validatePlan(raw: unknown, duration: number, targetSeconds?: number): ValidatedPlan {
  const parsed = EditPlanSchema.safeParse(raw);
  if (!parsed.success) throw new Error("The AI returned a plan in the wrong format: " + parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join("; "));
  const plan = parsed.data;
  const warnings: string[] = [];

  const finite = plan.segments.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end));
  let outOfRange = 0;
  const clamped = finite.map((s) => {
    const start = Math.max(0, Math.min(s.start, s.end));
    const end = Math.min(duration, Math.max(s.start, s.end));
    if (start !== Math.min(s.start, s.end) || end !== Math.max(s.start, s.end)) outOfRange++;
    return { start, end };
  });
  if (outOfRange) warnings.push(`${outOfRange} part(s) went outside the video and were trimmed.`);
  const tooShort = clamped.filter((s) => s.end - s.start < 0.5).length;
  if (tooShort) warnings.push(`${tooShort} part(s) shorter than 0.5 s were dropped.`);
  const sorted = [...clamped].sort((a, b) => a.start - b.start);
  if (sorted.some((s, i) => i > 0 && s.start < sorted[i - 1].end - 0.1)) warnings.push("Some parts overlapped and were merged.");
  const segments = normalize(clamped, duration, 0.5);
  if (!segments.length) throw new Error("The AI plan did not contain any usable part of the video. Try rephrasing your request.");
  // Keep the plan itself clean too (it is sent back to Claude for revisions).
  plan.segments = finite
    .map((s, i) => ({ ...clamped[i], reason: s.reason.slice(0, 120) }))
    .filter((s) => s.end - s.start >= 0.5)
    .sort((a, b) => a.start - b.start);

  const outputSeconds = totalDuration(segments);
  if (targetSeconds && Math.abs(outputSeconds - targetSeconds) / targetSeconds > 0.25)
    warnings.push(`Result is ${outputSeconds.toFixed(0)} s, target was about ${targetSeconds} s.`);

  plan.musicVolume = Math.min(1, Math.max(0, Number.isFinite(plan.musicVolume) ? plan.musicVolume : 0.1));
  plan.hookText = plan.hookText.trim().slice(0, 60);
  plan.summary = plan.summary.trim().slice(0, 600);
  return { plan, segments, outputSeconds, warnings };
}

/** Pull "30s" / "30 sec" / "1 minute" out of the user's request, if present. */
export function targetFromInstruction(text: string): number | undefined {
  const m = /(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes)\b/i.exec(text);
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  return /^m/i.test(m[2]) ? n * 60 : n;
}
