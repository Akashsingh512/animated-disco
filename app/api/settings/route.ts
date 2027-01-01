import { NextResponse } from "next/server";
import { z } from "zod";
import { setDailyLimit } from "@/lib/server/spend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ dailyLimitUsd: z.number().min(0).max(1000) });

/** Change the daily spending limit (capped server-side at HARD_CAP_USD). */
export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "dailyLimitUsd must be a number" }, { status: 400 });
  return NextResponse.json({ spend: await setDailyLimit(parsed.data.dailyLimitUsd) });
}
