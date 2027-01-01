import { NextResponse } from "next/server";
import { MODEL_ID, PRICING } from "@/lib/pricing";
import { getStatus } from "@/lib/server/spend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Tells the browser whether Low-cost mode can be used. Never returns the key itself.
export async function GET() {
  return NextResponse.json({
    lowCostAvailable: Boolean(process.env.ANTHROPIC_API_KEY),
    model: MODEL_ID,
    pricing: PRICING,
    spend: await getStatus(),
  });
}
