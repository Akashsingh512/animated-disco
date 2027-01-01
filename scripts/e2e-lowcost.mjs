// End-to-end test of Low-cost mode against the MOCK Anthropic API (no spending).
// 1) node scripts/mock-anthropic.mjs
// 2) ANTHROPIC_API_KEY=mock-key ANTHROPIC_BASE_URL=http://localhost:4010 npx next start -p 3124
// 3) APP_URL=http://localhost:3124 node scripts/e2e-lowcost.mjs
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const APP = process.env.APP_URL ?? "http://localhost:3124";
const OUT = "test-output";
mkdirSync(OUT, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const fail = (m) => { console.error("FAIL:", m); process.exitCode = 1; };

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  if (existsSync(base))
    for (const d of readdirSync(base).filter((d) => d.startsWith("chromium-")).sort().reverse())
      for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"]) if (existsSync(path.join(base, d, sub))) return path.join(base, d, sub);
  return existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined;
}

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1100 }, acceptDownloads: true });
page.setDefaultTimeout(60_000);
page.on("pageerror", (e) => log("PAGE ERROR", e.message));
page.on("console", (m) => { if (m.type() === "error") log("browser error", m.text().slice(0, 200)); });

try {
  await page.goto(APP);
  await page.getByTestId("video-input").setInputFiles("test-assets/sample.mp4");
  await page.getByTestId("video-info").waitFor({ timeout: 120_000 });
  await page.getByTestId("logo-input").setInputFiles("test-assets/logo.png");
  await page.getByTestId("music-input").setInputFiles("test-assets/music.mp3");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="skill-select"] option').length > 1);
  await page.getByTestId("skill-select").selectOption("real-estate-promo");
  log("uploaded; switching to Low-cost mode");
  await page.getByRole("tab", { name: "Low-cost AI mode" }).click();
  await page.getByTestId("lowcost-panel").waitFor({ timeout: 10_000 });
  await page.getByTestId("limit-input").fill("0.5");
  await page.getByTestId("limit-save").click();

  // --- first edit: estimate (transcribes automatically), then run
  await page.getByTestId("ai-instruction").fill("make a 20s reel from the best parts");
  log("requesting estimate (will transcribe first)");
  const poll = setInterval(async () => { try { log("  status:", (await page.locator('[data-testid="busy"], [data-testid="lowcost-panel"] .hint').allInnerTexts()).join(" / ").slice(0, 200)); } catch {} }, 10_000);
  await page.getByTestId("ai-estimate").click();
  await page.getByTestId("ai-estimate-result").waitFor({ timeout: 900_000 });
  clearInterval(poll);
  log("estimate:", await page.getByTestId("ai-estimate-result").textContent());
  await page.getByTestId("ai-run").click();
  await page.getByTestId("plan").waitFor({ timeout: 60_000 });
  log("plan:", (await page.getByTestId("plan").innerText()).replace(/\n/g, " | "));
  const planText = await page.getByTestId("plan").innerText();
  if (!/went outside the video/.test(planText)) fail("expected validation warning for the out-of-range segment");
  if (!/cost \$/.test(await page.getByTestId("plan-cost").innerText())) fail("expected actual cost shown");
  if (!/\$0\.0\d+ of \$0\.500/.test(await page.getByTestId("spend").innerText())) fail("spend display not updated: " + (await page.getByTestId("spend").innerText()));

  // --- revision in plain words
  await page.getByTestId("ai-instruction").fill("no hook title and make it shorter");
  await page.getByTestId("ai-estimate").click();
  await page.getByTestId("ai-estimate-result").waitFor({ timeout: 60_000 });
  await page.getByTestId("ai-run").click();
  await page.waitForFunction(() => document.querySelector('[data-testid="plan"]')?.textContent?.includes("Applied your change"), null, { timeout: 60_000 });
  log("revised plan:", (await page.getByTestId("plan").innerText()).replace(/\n/g, " | "));
  if ((await page.getByTestId("hook-text").inputValue()) !== "") fail("hook title should be cleared by the revision");

  // --- render (no watermark in Low-cost mode)
  await page.getByTestId("quality").selectOption("480p");
  await page.getByTestId("export").click();
  await page.getByTestId("result").waitFor({ timeout: 900_000 });
  const dl = page.waitForEvent("download");
  await page.getByTestId("download").click();
  const file = `${OUT}/e2e-lowcost.mp4`;
  await (await dl).saveAs(file);
  await page.screenshot({ path: `${OUT}/e2e-lowcost.png`, fullPage: true });
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", file], { encoding: "utf8" }));
  const v = probe.streams.find((s) => s.codec_type === "video");
  const d = parseFloat(probe.format.duration);
  log("output:", `${v.width}x${v.height}`, `${d.toFixed(2)}s`);
  if (v.width !== 480 || v.height !== 854) fail("expected 9:16 480x854");
  if (!(d > 3 && d < 20)) fail(`expected a short reel, got ${d}s`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "1", "-i", file, "-frames:v", "1", `${OUT}/e2e-lowcost-frame.png`]);

  // --- what was sent to Claude: transcript + small frames only
  const reqFiles = readdirSync(OUT).filter((f) => f.startsWith("mock-request-")).sort();
  const sent = JSON.parse(readFileSync(path.join(OUT, reqFiles[0]), "utf8"));
  const blocks = sent.messages[0].content;
  const images = blocks.filter((b) => b.type === "image");
  log(`sent to Claude: ${images.length} images, ${blocks.filter((b) => b.type === "text").length} text blocks, model ${sent.model}, effort ${sent.output_config?.effort}`);
  if (images.length !== 6) fail("expected 6 frames sent");
  if (!JSON.stringify(sent).includes("balcony")) fail("transcript not sent");
  if (!sent.system.includes("Real estate promo")) fail("skill instructions not in system prompt");

  // --- daily limit enforced by the server
  await page.getByTestId("limit-input").fill("0");
  await page.getByTestId("limit-save").click();
  await page.getByTestId("ai-instruction").fill("make it square");
  await page.getByTestId("ai-estimate").click();
  await page.getByTestId("ai-estimate-result").waitFor({ timeout: 60_000 });
  await page.getByTestId("ai-run").click();
  await page.getByTestId("ai-error").waitFor({ timeout: 30_000 });
  const limitErr = await page.getByTestId("ai-error").innerText();
  log("limit error:", limitErr);
  if (!/Daily spending limit reached/.test(limitErr)) fail("expected daily limit error");

  if (!process.exitCode) log("E2E LOW-COST MODE: PASS");
} catch (e) {
  await page.screenshot({ path: `${OUT}/e2e-lowcost-failure.png`, fullPage: true }).catch(() => {});
  fail(e.message);
} finally {
  await browser.close();
}
