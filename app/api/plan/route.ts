import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { EditPlanSchema, targetFromInstruction, validatePlan } from "@/lib/plan-schema";
import { MAX_OUTPUT_TOKENS, MODEL_ID, TYPICAL_OUTPUT_TOKENS, costUsd } from "@/lib/pricing";
import { PlanRequestSchema, buildMessages, buildSystem, heuristicTokens } from "@/lib/server/prompt";
import { getSkill } from "@/lib/server/skills";
import { getStatus, reserve, settle } from "@/lib/server/spend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const err = (status: number, message: string, extra: object = {}) => NextResponse.json({ error: message, ...extra }, { status });

/**
 * POST /api/plan
 *  - dryRun: true  -> returns the cost estimate only (token counting is free)
 *  - dryRun: false -> calls Claude Haiku 5.5, validates the JSON plan, records spend
 * The API key is read from the server environment and never sent to the browser.
 */
export async function POST(request: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return err(503, "Low-cost mode is not configured: set ANTHROPIC_API_KEY in .env.local and restart the server.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return err(400, "Invalid JSON");
  }
  const parsed = PlanRequestSchema.safeParse(body);
  if (!parsed.success) return err(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join("; "));
  const req = parsed.data;

  const skill = req.skillId ? await getSkill(req.skillId) : undefined;
  // Target length: explicit in the request ("30s reel") > style default. For a
  // revision only an explicit new length counts (the current plan already has one).
  const targetSeconds = targetFromInstruction(req.instruction) ?? (req.previousPlan ? undefined : skill?.defaults.targetSeconds);
  const system = buildSystem(skill);
  const messages = buildMessages(req, targetSeconds);
  const client = new Anthropic();

  // ---- estimate (free token-counting endpoint; heuristic fallback)
  let inputTokens: number;
  let estimateMethod: "count_tokens" | "heuristic" = "count_tokens";
  try {
    const counted = await client.messages.countTokens({ model: MODEL_ID, system, messages });
    inputTokens = counted.input_tokens + 250; // + structured-output schema overhead
  } catch (e) {
    console.warn("[plan] countTokens failed, using heuristic:", e instanceof Error ? e.message : e);
    inputTokens = heuristicTokens(system, messages);
    estimateMethod = "heuristic";
  }
  const estimate = {
    inputTokens,
    estOutputTokens: TYPICAL_OUTPUT_TOKENS,
    estCostUsd: costUsd(inputTokens, TYPICAL_OUTPUT_TOKENS),
    maxCostUsd: costUsd(inputTokens, MAX_OUTPUT_TOKENS),
    method: estimateMethod,
  };
  if (req.dryRun) return NextResponse.json({ estimate, spend: await getStatus() });

  // ---- daily limit (server-side): reserve worst case before calling
  const r = await reserve(estimate.maxCostUsd);
  if (!r.ok)
    return err(402, `Daily spending limit reached (${r.status.spentUsd.toFixed(4)} of ${r.status.dailyLimitUsd.toFixed(2)} USD used). Raise the limit or try tomorrow.`, { spend: r.status, estimate });

  let actual = 0;
  try {
    const response = await client.messages.parse({
      model: MODEL_ID,
      max_tokens: MAX_OUTPUT_TOKENS,
      system,
      messages,
      output_config: { effort: "low", format: zodOutputFormat(EditPlanSchema) },
    });
    const usage = response.usage;
    actual = costUsd(
      usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1,
      usage.output_tokens,
    );
    const spend = await settle(estimate.maxCostUsd, actual);
    const billing = { costUsd: actual, inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, spend };

    if (response.stop_reason === "refusal") return err(422, "The AI declined this request. Try rephrasing it.", billing);
    if (response.stop_reason === "max_tokens") return err(502, "The AI's answer was cut off. Try a simpler request.", billing);
    if (!response.parsed_output) return err(502, "The AI did not return a valid plan. Please try again.", billing);

    try {
      const v = validatePlan(response.parsed_output, req.duration, targetSeconds);
      return NextResponse.json({ ...v, estimate, ...billing });
    } catch (e) {
      return err(422, e instanceof Error ? e.message : "Invalid plan", billing);
    }
  } catch (e) {
    if (actual === 0) await settle(estimate.maxCostUsd, 0);
    if (e instanceof Anthropic.AuthenticationError) return err(401, "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.");
    if (e instanceof Anthropic.PermissionDeniedError) return err(403, "This API key cannot use Claude Haiku 5.5.");
    if (e instanceof Anthropic.RateLimitError) return err(429, "Anthropic rate limit reached. Wait a minute and try again.");
    if (e instanceof Anthropic.BadRequestError) return err(400, `Anthropic rejected the request: ${e.message}`);
    if (e instanceof Anthropic.APIError) return err(502, `Anthropic API error ${e.status ?? ""}: ${e.message}`);
    console.error("[plan]", e);
    return err(500, "Unexpected error while creating the plan.");
  }
}
