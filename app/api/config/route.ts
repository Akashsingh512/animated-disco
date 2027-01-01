import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Tells the browser whether Low-cost mode can be used. Never returns the key itself.
export async function GET() {
  return NextResponse.json({ lowCostAvailable: Boolean(process.env.ANTHROPIC_API_KEY) });
}
