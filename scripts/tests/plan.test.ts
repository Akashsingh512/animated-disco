import { validatePlan, targetFromInstruction } from "../../lib/plan-schema";
import { costUsd } from "../../lib/pricing";
const assert = (c: unknown, m: string) => { if (!c) { console.error("FAIL:", m); process.exit(1); } console.log("ok -", m); };
const base = { summary: "x", aspect: "9:16", removeSilences: true, captions: { enabled: true, style: "bold-center", uppercase: true }, hookText: "  Hi  ", musicVolume: 3, logoPosition: "top-right" };
const v = validatePlan({ ...base, segments: [{ start: 12, end: 10, reason: "" }, { start: 11, end: 14, reason: "" }, { start: 30, end: 30.2, reason: "" }, { start: 35, end: 80, reason: "" }] }, 40, 10);
assert(v.segments.length === 2 && v.segments[0].start === 10 && v.segments[0].end === 14, "reversed+overlapping merged to 10-14");
assert(v.segments[1].end === 40, "clamped to duration");
assert(v.warnings.some((w) => /outside/.test(w)), "out-of-range warning");
assert(v.plan.musicVolume === 1 && v.plan.hookText === "Hi", "values sanitised");
let threw = false; try { validatePlan({ ...base, segments: [{ start: 50, end: 60, reason: "" }] }, 40); } catch { threw = true; }
assert(threw, "plan with no usable segment is rejected");
threw = false; try { validatePlan({ ...base, aspect: "4:3", segments: [] }, 40); } catch { threw = true; }
assert(threw, "wrong schema rejected");
assert(targetFromInstruction("make a 30s reel") === 30 && targetFromInstruction("1 minute video") === 60 && targetFromInstruction("best parts") === undefined, "target parsing");
assert(Math.abs(costUsd(5000, 1500) - 0.00125) < 1e-9, "cost: 5k in + 1.5k out = $0.00125");
console.log("PLAN TESTS PASSED");
const touching = validatePlan({ ...base, segments: [{ start: 1, end: 2, reason: "a" }, { start: 2, end: 3, reason: "b" }, { start: 990, end: 999, reason: "bad" }] }, 40);
if (touching.warnings.some((w) => /overlap/.test(w))) { console.error("FAIL: touching segments should not warn"); process.exit(1); }
if (touching.plan.segments.length !== 2) { console.error("FAIL: out-of-range segment should be removed from the plan sent back"); process.exit(1); }
console.log("ok - touching segments: no warning; cleaned plan has 2 segments");
