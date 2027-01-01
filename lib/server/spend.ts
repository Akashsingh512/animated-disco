import "server-only";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Daily spending limit, enforced on the SERVER (the browser cannot bypass it).
 * Spend is stored in data/spend.json (git-ignored). Single-process app: an
 * in-memory lock + reservations stop two simultaneous requests from both
 * slipping under the limit.
 */
const FILE = path.join(process.cwd(), "data", "spend.json");

interface Store {
  dailyLimitUsd?: number;
  days: Record<string, { usd: number; calls: number }>;
}

export const hardCapUsd = () => num(process.env.HARD_CAP_USD, 5);
const defaultLimit = () => Math.min(num(process.env.DAILY_LIMIT_USD, 0.5), hardCapUsd());
function num(v: string | undefined, d: number) {
  const n = v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) && n >= 0 ? n : d;
}
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

let lock: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = lock.then(fn, fn);
  lock = next.catch(() => {});
  return next;
}
let reserved = 0;

async function load(): Promise<Store> {
  try {
    return JSON.parse(await readFile(FILE, "utf8")) as Store;
  } catch {
    return { days: {} };
  }
}
async function save(s: Store) {
  await mkdir(path.dirname(FILE), { recursive: true });
  const tmp = FILE + ".tmp";
  await writeFile(tmp, JSON.stringify(s, null, 2));
  await rename(tmp, FILE);
}

export interface SpendStatus {
  date: string;
  spentUsd: number;
  calls: number;
  dailyLimitUsd: number;
  hardCapUsd: number;
}

function status(s: Store): SpendStatus {
  const d = s.days[today()] ?? { usd: 0, calls: 0 };
  return {
    date: today(),
    spentUsd: d.usd,
    calls: d.calls,
    dailyLimitUsd: Math.min(s.dailyLimitUsd ?? defaultLimit(), hardCapUsd()),
    hardCapUsd: hardCapUsd(),
  };
}

export const getStatus = () => withLock(async () => status(await load()));

export const setDailyLimit = (usd: number) =>
  withLock(async () => {
    if (!Number.isFinite(usd) || usd < 0) throw new Error("Limit must be a positive number");
    const s = await load();
    s.dailyLimitUsd = Math.min(usd, hardCapUsd());
    await save(s);
    return status(s);
  });

/** Reserve the worst-case cost before calling the API. Returns false if it would exceed the limit. */
export const reserve = (maxCostUsd: number) =>
  withLock(async () => {
    const st = status(await load());
    if (st.spentUsd + reserved + maxCostUsd > st.dailyLimitUsd) return { ok: false as const, status: st };
    reserved += maxCostUsd;
    return { ok: true as const, status: st };
  });

/** Release the reservation and record what the call actually cost. */
export const settle = (reservedUsd: number, actualUsd: number) =>
  withLock(async () => {
    reserved = Math.max(0, reserved - reservedUsd);
    const s = await load();
    const key = today();
    const d = s.days[key] ?? { usd: 0, calls: 0 };
    if (actualUsd > 0) {
      d.usd = Math.round((d.usd + actualUsd) * 1e6) / 1e6;
      d.calls += 1;
    }
    s.days[key] = d;
    await save(s);
    return status(s);
  });
