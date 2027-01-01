import { NextResponse } from "next/server";
import { loadSkills } from "@/lib/server/skills";

export const dynamic = "force-dynamic";

export async function GET() {
  const skills = await loadSkills();
  return NextResponse.json({ skills });
}
