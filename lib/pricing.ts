// Claude Haiku 5.5 list prices (USD per million tokens), Anthropic first-party API.
// Source: Anthropic pricing as of 2026-11. Prompts over 100K tokens cost more.
export const MODEL_ID = "claude-haiku-5-5";
export const PRICING = {
  inputPerM: 0.1,
  outputPerM: 0.5,
  longInputPerM: 0.5, // prompt > 100K tokens
  longOutputPerM: 2.5,
  longThreshold: 100_000,
} as const;

/** Output token budget per edit request (includes Claude's internal thinking). */
export const MAX_OUTPUT_TOKENS = 4096;
/** Typical output for one plan (JSON + low-effort thinking) — used for the estimate. */
export const TYPICAL_OUTPUT_TOKENS = 1500;

export function costUsd(inputTokens: number, outputTokens: number): number {
  const long = inputTokens > PRICING.longThreshold;
  const inRate = long ? PRICING.longInputPerM : PRICING.inputPerM;
  const outRate = long ? PRICING.longOutputPerM : PRICING.outputPerM;
  return (inputTokens * inRate + outputTokens * outRate) / 1_000_000;
}

export function formatUsd(n: number): string {
  if (n === 0) return "$0";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(n < 1 ? 3 : 2)}`;
}
