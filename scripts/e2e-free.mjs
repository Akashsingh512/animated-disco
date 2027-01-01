// End-to-end test of Free mode in a real (headless) Chromium.
// Usage: start the app (`npm run build && npm start -- -p 3123`), then `node scripts/e2e-free.mjs`.
// Env: APP_URL (default http://localhost:3123), CHROME_PATH (optional).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";

const APP = process.env.APP_URL ?? "http://localhost:3123";
const OUT = "test-output";
mkdirSync(OUT, { recursive: true });

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  if (existsSync(base)) {
    for (const d of readdirSync(base).filter((d) => d.startsWith("chromium-")).sort().reverse()) {
      for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const p = path.join(base, d, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  if (existsSync("/opt/pw-browsers/chromium")) return "/opt/pw-browsers/chromium";
  return undefined;
}

const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const fail = (m) => { console.error("FAIL:", m); process.exitCode = 1; };

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
page.setDefaultTimeout(60_000);
// Prove nothing is loaded from public CDNs (ffmpeg core + ONNX runtime are self-hosted).
await page.route(/cdn\.jsdelivr\.net|unpkg\.com/, (route) => { log("BLOCKED CDN request", route.request().url()); route.abort(); });
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") log("browser", m.type(), m.text().slice(0, 300)); });
page.on("pageerror", (e) => log("PAGE ERROR", e.message));

try {
  await page.goto(APP);
  await page.getByTestId("video-input").setInputFiles("test-assets/sample.mp4");
  await page.getByTestId("video-info").waitFor({ timeout: 120_000 });
  log("video info:", await page.getByTestId("video-info").textContent());
  await page.getByTestId("logo-input").setInputFiles("test-assets/logo.png");
  await page.getByTestId("music-input").setInputFiles("test-assets/music.mp3");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="skill-select"] option').length > 1);
  await page.getByTestId("skill-select").selectOption("real-estate-promo");

  await page.getByTestId("detect-silences").click();
  await page.getByTestId("silence-result").waitFor({ timeout: 120_000 });
  log("silences:", await page.getByTestId("silence-result").textContent());

  await page.getByTestId("transcribe").click();
  await page.getByTestId("caption-list").waitFor({ timeout: 900_000 });
  const texts = await page.getByTestId("caption-text").evaluateAll((els) => els.map((e) => e.value));
  log(`captions (${texts.length}):`, texts.join(" | "));
  if (texts.length < 5) fail("expected at least 5 caption lines");
  const joined = texts.join(" ").toLowerCase();
  for (const w of ["apartment", "kitchen", "balcony"]) if (!joined.includes(w)) fail(`transcript missing word "${w}"`);
  const balcony = joined.split("balcony").length - 1;
  if (balcony !== 1) fail(`expected "balcony" exactly once (no duplicated chunks), got ${balcony}`);

  // user corrects a caption
  await page.getByTestId("caption-text").first().fill("Welcome to our NEW apartment tour");
  await page.getByTestId("hook-text").fill("City view apartment");
  await page.getByTestId("aspect-9:16").click();
  await page.getByTestId("quality").selectOption("480p");
  await page.screenshot({ path: `${OUT}/e2e-before-export.png` });

  await page.getByTestId("export").click();
  await page.getByTestId("result").waitFor({ timeout: 900_000 });
  log("render done");
  const dl = page.waitForEvent("download");
  await page.getByTestId("download").click();
  const file = `${OUT}/e2e-free.mp4`;
  await (await dl).saveAs(file);
  await page.screenshot({ path: `${OUT}/e2e-after-export.png` });

  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,width,height:format=duration", "-of", "json", file], { encoding: "utf8" }));
  const v = probe.streams.find((s) => s.codec_type === "video");
  const a = probe.streams.find((s) => s.codec_type === "audio");
  const d = parseFloat(probe.format.duration);
  log("output:", `${v?.codec_name} ${v?.width}x${v?.height}`, a?.codec_name, `${d.toFixed(2)}s`);
  if (v?.width !== 480 || v?.height !== 854) fail("expected 480x854");
  if (!a) fail("expected an audio stream");
  if (!(d > 10 && d < 30)) fail(`expected silences removed (10–30 s), got ${d}`);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "1.0", "-i", file, "-frames:v", "1", `${OUT}/e2e-frame-1s.png`]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", "6.0", "-i", file, "-frames:v", "1", `${OUT}/e2e-frame-6s.png`]);
  if (!process.exitCode) log("E2E FREE MODE: PASS");
} catch (e) {
  await page.screenshot({ path: `${OUT}/e2e-failure.png` }).catch(() => {});
  fail(e.message);
} finally {
  await browser.close();
}
