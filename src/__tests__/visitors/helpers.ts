/** Shared by the visitor tests: a memory store with one site, and requests as a browser sends them. */
import type { VisitDeps } from "../../lib/visitors/http";
import { hashSecret } from "../../lib/visitors/http";
import type { Limit } from "../../lib/security/rateLimit";
import type { PostRef } from "../../lib/visitors/journey";
import { MemoryVisitorStore } from "../../lib/visitors/store";

export const SITE = { siteId: "st_k3f9x2m7q1ab", accountId: "rehearsal-realty", hosts: ["rehearsalrealty.ca"] };
export const SECRET = `fs_${"5".repeat(64)}`;
export const VISITOR = "v_aaaaaaaaaaaaaaaa";
export const VISIT = "s_bbbbbbbbbbbbbbbb";
export const POST: PostRef = { postId: "7c1e4b0a9d2f4e6f8a3b5c7d9e1f2a4b", title: "Is winter a bad time to sell?" };
export const T0 = Date.UTC(2027, 0, 4, 23, 12);
export const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148";

export interface Bench {
  store: MemoryVisitorStore;
  live: () => Promise<VisitDeps>;
  clock: { now: number };
  /** Limit names that are over. */
  over: Set<string>;
  limits: Limit[];
  told: Parameters<VisitDeps["notify"]>[0][];
  notify: { ok: boolean };
  /** Runs what was left for after the answer. */
  settle: () => Promise<void>;
}

export async function bench(): Promise<Bench> {
  const store = new MemoryVisitorStore();
  await store.addSite({ ...SITE, createdAt: T0, dropped: {} }, hashSecret(SECRET));
  const clock = { now: T0 };
  const over = new Set<string>();
  const limits: Limit[] = [];
  const told: Bench["told"] = [];
  const notify = { ok: true };
  const work: (() => Promise<void>)[] = [];
  const deps: VisitDeps = {
    store,
    site: (siteId) => store.getSite(siteId),
    now: () => clock.now,
    connection: async () => "code",
    allow: async (asked) => {
      limits.push(...asked);
      return !asked.some((limit) => over.has(limit.key.split(":")[0]));
    },
    posts: async () => [POST],
    notify: async (params) => {
      told.push(params);
      return { ok: notify.ok };
    },
    later: (one) => void work.push(one),
  };
  return {
    store, live: async () => deps, clock, over, limits, told, notify,
    settle: async () => {
      for (const one of work.splice(0)) await one();
    },
  };
}

export function request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`https://agent.example${path}`, {
    method,
    headers: { origin: "https://www.rehearsalrealty.ca", "user-agent": PHONE, ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

export function hit(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { siteId: SITE.siteId, visitor: VISITOR, visit: VISIT, type: "page", path: "/selling", title: "Selling", link: null, from: null, ...fields };
}
