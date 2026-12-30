/**
 * THE SITE'S QUESTIONS, read from the strategy app, where they are written:
 *   GET {STRATEGY_APP_URL}/api/accounts/<id>/site-object
 *   Authorization: Bearer {STRATEGY_READ_KEY}
 * Kept a few minutes in memory, and the last good copy in the store, so the
 * Visitors page still works while strategy is down. The page always says which
 * of these it is looking at.
 */
import type { AnswerKind, SiteLine, SiteObject, SitePart } from "./entropy";
import type { VisitorStore } from "./store";

export interface SiteObjectRead {
  object: SiteObject | null;
  /** live: just read (or minutes ago) · copy: strategy didn't answer · missing: nothing to show */
  from: "live" | "copy" | "missing";
  fetchedAt: number | null;
  /** In plain words, what is missing or went wrong. */
  problem: string | null;
}

const FRESH_MS = 3 * 60_000;
const WAIT_MS = 4_000;

export function siteObjectReader(deps: {
  store: Pick<VisitorStore, "getObjectCopy" | "setObjectCopy">;
  env: { STRATEGY_APP_URL?: string; STRATEGY_READ_KEY?: string };
  fetch: typeof fetch;
  now(): number;
}): (accountId: string) => Promise<SiteObjectRead> {
  const recent = new Map<string, { object: SiteObject; fetchedAt: number }>();

  return async (accountId) => {
    const known = recent.get(accountId);
    if (known && deps.now() - known.fetchedAt < FRESH_MS) return { ...known, from: "live", problem: null };

    const read = await readFromStrategy(accountId, deps);
    if ("object" in read) {
      const copy = { object: read.object, fetchedAt: deps.now() };
      recent.set(accountId, copy);
      await deps.store.setObjectCopy(accountId, copy).catch(() => undefined); // only a spare
      return { ...copy, from: "live", problem: null };
    }
    const copy = await deps.store.getObjectCopy(accountId).catch(() => null);
    return copy ? { ...copy, from: "copy", problem: read.problem } : { object: null, fetchedAt: null, from: "missing", problem: read.problem };
  };
}

async function readFromStrategy(
  accountId: string,
  deps: { env: { STRATEGY_APP_URL?: string; STRATEGY_READ_KEY?: string }; fetch: typeof fetch }
): Promise<{ object: SiteObject } | { problem: string }> {
  const { STRATEGY_APP_URL, STRATEGY_READ_KEY } = deps.env;
  const unset = Object.entries({ STRATEGY_APP_URL, STRATEGY_READ_KEY }).filter(([, value]) => !value).map(([name]) => name);
  if (unset.length > 0) return { problem: `${unset.join(" and ")} ${unset.length > 1 ? "aren't" : "isn't"} set in this app` };
  try {
    const answer = await deps.fetch(`${STRATEGY_APP_URL!.replace(/\/$/, "")}/api/accounts/${encodeURIComponent(accountId)}/site-object`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${STRATEGY_READ_KEY}` },
      signal: AbortSignal.timeout(WAIT_MS),
    });
    if (!answer.ok) return { problem: whyNot(answer.status) };
    const object = readSiteObject(((await answer.json()) as { siteObject?: unknown } | null)?.siteObject);
    return object ? { object } : { problem: "the strategy app answered with something else than a list of questions" };
  } catch {
    return { problem: "the strategy app can't be reached right now" };
  }
}

function whyNot(status: number): string {
  if (status === 401) return "the strategy app doesn't accept STRATEGY_READ_KEY";
  if (status === 404) return "the strategy app doesn't have a list of questions for this account";
  if (status === 503) return "STRATEGY_READ_KEY isn't set in the strategy app";
  return `the strategy app answered with an error (${status})`;
}

// ── only the shape we know gets in ──

const ANSWER_KINDS: readonly AnswerKind[] = ["facts", "proof", "agent"];

export function readSiteObject(raw: unknown): SiteObject | null {
  const { owner, situations } = (raw ?? {}) as { owner?: unknown; situations?: unknown };
  if (!Array.isArray(situations)) return null;
  const ownerPart = readPart(owner);
  const parts = situations.map(readPart);
  if (!ownerPart || ownerPart.situationId !== null || parts.some((part) => part === null || part.situationId === null)) return null;
  return { owner: ownerPart, situations: parts as SitePart[] };
}

function readPart(raw: unknown): SitePart | null {
  const part = (raw ?? {}) as Partial<SitePart>;
  if (typeof part.title !== "string" || !Array.isArray(part.lines)) return null;
  const lines = part.lines.map(readLine);
  if (lines.some((line) => line === null)) return null;
  return {
    situationId: typeof part.situationId === "string" ? part.situationId : null,
    title: part.title,
    parentId: typeof part.parentId === "string" ? part.parentId : null,
    lines: lines as SiteLine[],
    gaps: {
      noContent: texts(part.gaps?.noContent), onlyBehindEmail: texts(part.gaps?.onlyBehindEmail),
      missing: part.gaps?.missing === "proof" || part.gaps?.missing === "agent" ? part.gaps.missing : null,
    },
  };
}

function readLine(raw: unknown): SiteLine | null {
  const line = (raw ?? {}) as Partial<SiteLine>;
  const kind = ANSWER_KINDS.find((known) => known === line.kind);
  if (typeof line.questionId !== "string" || typeof line.text !== "string" || !kind) return null;
  return {
    questionId: line.questionId, text: line.text, publicText: typeof line.publicText === "string" ? line.publicText : line.text, kind,
    itemIds: texts(line.itemIds), gatedItemIds: texts(line.gatedItemIds), alsoAsked: texts(line.alsoAsked),
  };
}

function texts(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((one): one is string => typeof one === "string") : [];
}
