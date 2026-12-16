/**
 * Fixed-window rate limits for the public chatbot.
 *
 * Why: POST /api/chat is public and every turn costs ~2 Claude calls plus a
 * Voyage embedding; a script looping it could run up an unbounded bill and
 * flood the client's inbox with fake leads (Dec 15 2026 security audit).
 *
 * Counters live in Mongo (collection `rate_limits`, TTL-expired) so they hold
 * across serverless instances. Without MONGODB_URI (local dev / demo) they
 * fall back to process memory. If Mongo errors, the limiter lets the request
 * through rather than taking the chatbot down — the limits are a cost guard,
 * not an auth check.
 */
import { getDb, isMongoConfigured } from "../db/mongodb";

export interface Limit {
  /** Counter name, e.g. "ip-10m:1.2.3.4". */
  key: string;
  /** Max hits per window. */
  max: number;
  /** Window length in seconds. */
  windowSec: number;
}

export interface LimitResult {
  ok: boolean;
  /** The first limit that was exceeded. */
  exceeded?: Limit;
  retryAfterSec?: number;
}

const COLLECTION = "rate_limits";
const memory = new Map<string, { count: number; expiresAt: number }>();
let indexReady: Promise<unknown> | null = null;

function windowStart(nowMs: number, windowSec: number): number {
  return Math.floor(nowMs / (windowSec * 1000)) * windowSec * 1000;
}

async function hitMongo(id: string, expiresAt: Date): Promise<number> {
  const db = await getDb();
  if (!indexReady) {
    indexReady = db
      .collection(COLLECTION)
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      .catch(() => (indexReady = null));
  }
  const doc = await db
    .collection<{ _id: string; count: number; expiresAt: Date }>(COLLECTION)
    .findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true, returnDocument: "after" }
    );
  return doc?.count ?? 1;
}

function hitMemory(id: string, expiresAt: number): number {
  const now = Date.now();
  const cur = memory.get(id);
  if (!cur || cur.expiresAt <= now) {
    memory.set(id, { count: 1, expiresAt });
    if (memory.size > 10_000) for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
    return 1;
  }
  cur.count += 1;
  return cur.count;
}

/** Count one hit against every limit; ok=false if any is over its max. */
export async function checkLimits(limits: Limit[]): Promise<LimitResult> {
  const now = Date.now();
  for (const l of limits) {
    const start = windowStart(now, l.windowSec);
    const end = start + l.windowSec * 1000;
    const id = `${l.key}@${start}`;
    let count: number;
    try {
      count = isMongoConfigured() ? await hitMongo(id, new Date(end)) : hitMemory(id, end);
    } catch (e) {
      console.error("[rateLimit] counter failed, allowing request", e);
      continue;
    }
    if (count > l.max) {
      return { ok: false, exceeded: l, retryAfterSec: Math.max(1, Math.ceil((end - now) / 1000)) };
    }
  }
  return { ok: true };
}

/** Best-effort client IP (Vercel sets x-forwarded-for / x-real-ip). */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "unknown";
  return headers.get("x-real-ip")?.trim() || "unknown";
}

/** Positive integer from env, else the default. */
export function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
