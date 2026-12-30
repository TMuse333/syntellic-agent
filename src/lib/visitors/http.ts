/**
 * THE PUBLIC ENDPOINTS that client sites talk to: a page hit, "No thanks",
 * which notice to show, and a form lead from the site's own server.
 *
 * What counts as a good hit is decided by acceptHit() in journey.ts. This file
 * adds the size cap, the limits, the counting of what was dropped and the
 * answers. Everything outside comes in through `deps` (live.ts fills it in).
 * Spec: visitorJourney() §6.5 to §6.7.
 */
import { createHash } from "node:crypto";
import type { sendNotification } from "../notify/client";
import { safeEqual } from "../security/adminAuth";
import type { Limit } from "../security/rateLimit";
import { consentMode } from "./client";
import { acceptHit, leadFields, linkLead, visitRecord } from "./journey";
import type { LeadRef, PostRef, Site, Visit } from "./journey";
import { changeVisit, saveHit, utcDay } from "./store";
import type { DropReason, VisitorStore } from "./store";

export interface VisitDeps {
  store: VisitorStore;
  site(siteId: string): Promise<Site | null>;
  now(): number;
  /** A one-way code for this connection, new every day. */
  connection(headers: Headers): Promise<string>;
  /** False when any of these limits is over. */
  allow(limits: Limit[]): Promise<boolean>;
  /** The account's public posts. */
  posts(accountId: string): Promise<PostRef[]>;
  notify: typeof sendNotification;
  /** Runs after the answer has gone out. */
  later(work: () => Promise<void>): void;
}

/** Made on the way in, so a database that is down is caught here like any other failure. */
type Deps = () => Promise<VisitDeps>;

export const JOURNEY_LINKED_EVENT = "journey.linked";

const MAX_HIT_BYTES = 2_048;
const MAX_LEAD_BYTES = 4_096;
const DAY_SEC = 86_400;
const SITE_ID = /^st_[a-z0-9]{8,40}$/;
const VISIT_ID = /^s_[a-z0-9]{16,32}$/;
const LEAD_TYPES: readonly LeadRef["leadType"][] = ["website_form", "guide", "booking", "nurture"];

/** Any site may call these; whose hit is kept is decided by the Origin check, not by the browser. */
const OPEN = { "Access-Control-Allow-Origin": "*" };

// ── POST /api/visit ──

/** Always 204, so a sender learns nothing (§6.7). */
export async function handleHit(request: Request, deps: Deps): Promise<Response> {
  await quietly("hit", async () => recordHit(request, await deps()));
  return noContent();
}

async function recordHit(request: Request, deps: VisitDeps): Promise<void> {
  const { store } = deps;
  const { text, isTooBig } = await readBody(request, MAX_HIT_BYTES);
  const site = await siteNamedIn(text, deps);
  const drop = (why: DropReason) => (site ? store.countDrop(site.siteId, utcDay(deps.now()), why) : undefined);

  const connection = await deps.connection(request.headers);
  if (!(await deps.allow([{ key: `visit-conn:${connection}`, max: 60, windowSec: 60 }]))) return drop("too many");
  if (isTooBig) return drop("too big");

  const accepted = acceptHit(parsed(text), { site, ...sender(request) });
  if (!accepted.ok) return drop(accepted.why);
  if (!site) return;

  const { hit } = accepted;
  const isAllowed = await deps.allow([
    { key: `visit-one:${site.siteId}:${hit.visit}`, max: 200, windowSec: DAY_SEC },
    { key: `visit-site:${site.siteId}`, max: 20_000, windowSec: DAY_SEC },
  ]);
  if (!isAllowed) return drop("too many");

  // Without the list of posts the visit is still worth keeping; it only won't name the post.
  const posts = await deps.posts(site.accountId).catch(() => []);
  const isSaved = await saveHit(store, hit, { site, posts, now: deps.now }).catch((error) => {
    logFailure("hit", error);
    return false;
  });
  if (!isSaved) return drop("not saved");
}

function sender(request: Request): { origin: string | null; userAgent: string } {
  return { origin: request.headers.get("origin"), userAgent: request.headers.get("user-agent") ?? "" };
}

/** The script puts the site id first, so it can be read even from a body that was cut off or isn't JSON. */
async function siteNamedIn(text: string, deps: VisitDeps): Promise<Site | null> {
  const siteId = text.match(/"siteId"\s*:\s*"([^"]{1,60})"/)?.[1] ?? "";
  return SITE_ID.test(siteId) ? deps.site(siteId) : null;
}

// ── DELETE /api/visit ──

/** "No thanks": this browser's visits on this site go, unless a lead is attached. Always 204. */
export async function handleNoThanks(request: Request, live: Deps): Promise<Response> {
  await quietly("no thanks", async () => {
    const deps = await live();
    const connection = await deps.connection(request.headers);
    if (!(await deps.allow([{ key: `visit-conn:${connection}`, max: 60, windowSec: 60 }]))) return;
    const { text } = await readBody(request, MAX_HIT_BYTES);
    const site = await siteNamedIn(text, deps);
    const body = parsed(text);
    // The same checks as a hit: from this site's own pages, with a well-formed visitor id.
    const asHit = isObject(body) ? { visitor: body.visitor, visit: `s_${"0".repeat(16)}`, type: "leave", path: "/" } : null;
    const accepted = acceptHit(asHit, { site, ...sender(request) });
    if (accepted.ok) await deps.store.deleteVisitor(accepted.hit.siteId, accepted.hit.visitor);
  });
  return noContent();
}

/** What a browser asks before it sends a DELETE from another site. */
export function visitPreflight(): Response {
  return new Response(null, { status: 204, headers: { ...OPEN, "Access-Control-Allow-Methods": "POST, DELETE", "Access-Control-Max-Age": "86400" } });
}

// ── GET /api/visit/notice?site= ──

/** Tell them, ask them, or stay off. The place is used for this answer and never kept. */
export async function handleNotice(request: Request, live: Deps): Promise<Response> {
  let mode: "notice" | "ask" | "off" = "off";
  await quietly("notice", async () => {
    const deps = await live();
    const siteId = new URL(request.url).searchParams.get("site") ?? "";
    const site = SITE_ID.test(siteId) ? await deps.site(siteId) : null;
    if (!site) return;
    const origin = pageOrigin(request);
    if (!isFromSite(origin, site)) {
      // The script pasted on another domain stays off there, so this is the only place to count it.
      const connection = await deps.connection(request.headers);
      const isAllowed = origin !== null && (await deps.allow([{ key: `visit-conn:${connection}`, max: 60, windowSec: 60 }]));
      if (isAllowed) await deps.store.countDrop(site.siteId, utcDay(deps.now()), "wrong origin");
      return;
    }
    mode = consentMode({
      country: request.headers.get("x-vercel-ip-country"),
      region: request.headers.get("x-vercel-ip-country-region"),
      signal: request.headers.get("sec-gpc") === "1",
    });
  });
  return Response.json({ mode }, { headers: { ...OPEN, "Cache-Control": "no-store" } });
}

/** A browser leaves `Origin` out when it reads from its own site, such as this app's own /site pages. */
function pageOrigin(request: Request): string | null {
  const isOwnPage = request.headers.get("sec-fetch-site") === "same-origin";
  return request.headers.get("origin") ?? (isOwnPage ? new URL(request.url).origin : null);
}

/** acceptHit()'s own origin check, asked with a hit that is fine in every other way. */
function isFromSite(origin: string | null, site: Site): boolean {
  const hit = { visitor: `v_${"0".repeat(16)}`, visit: `s_${"0".repeat(16)}`, type: "leave", path: "/" };
  return acceptHit(hit, { site, origin, userAgent: "browser" }).ok;
}

// ── POST /api/visit/lead ──

/**
 * A client site's own server says: this visit became this lead.
 *   Authorization: Bearer <form secret>
 *   { siteId, visitId, name, contact, leadId?, leadType? }
 * Safe to call again: the first copy of a lead is kept, and `journey.linked`
 * goes out until notify has taken it once.
 */
export async function handleLead(request: Request, live: Deps): Promise<Response> {
  try {
    const deps = await live();
    const { store } = deps;
    const connection = await deps.connection(request.headers);
    if (!(await deps.allow([{ key: `visit-lead:${connection}`, max: 60, windowSec: 60 }]))) return Response.json({ error: "Too many requests" }, { status: 429 });
    const { text, isTooBig } = await readBody(request, MAX_LEAD_BYTES);
    if (isTooBig) return Response.json({ error: "Too long" }, { status: 413 });

    const site = await siteNamedIn(text, deps);
    const isRightSecret = secretMatches(request.headers.get("authorization"), site ? await store.getSecretHash(site.siteId) : null);
    if (!site || !isRightSecret) return Response.json({ error: "Wrong site or form secret" }, { status: 401 });

    const sent = readLead(parsed(text), site, deps.now());
    if (!sent) return Response.json({ error: "Needs visitId and contact" }, { status: 400 });

    // No visit to tie: they said no, or it's gone. Then nothing about them is kept here either.
    const named = await store.readVisit(site.siteId, sent.visitId);
    if (!named) return Response.json({ ok: true, linked: false });

    const lead = await store.addLead({ ...sent, siteId: site.siteId, reported: false });
    const journey = await tieVisits(named.visit, lead, store);
    if (!lead.reported) deps.later(() => reportLinked(lead, site, journey, deps));
    return Response.json({ ok: true, linked: true, leadId: lead.leadId });
  } catch (error) {
    logFailure("lead", error);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

/** Compared as hashes, in constant time, also when there is no such site. */
export function secretMatches(authorization: string | null, hash: string | null): boolean {
  const given = authorization?.match(/^Bearer (.+)$/i)?.[1].trim() ?? "";
  return safeEqual(hashSecret(given), hash ?? "0".repeat(64)) && given !== "" && hash !== null;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function readLead(raw: unknown, site: Site, now: number): LeadRef | null {
  if (!isObject(raw)) return null;
  const visitId = typeof raw.visitId === "string" && VISIT_ID.test(raw.visitId) ? raw.visitId : null;
  const contact = typeof raw.contact === "string" ? raw.contact.trim() : "";
  if (visitId === null || contact === "" || contact.length > 200) return null;
  const leadType = LEAD_TYPES.find((known) => known === raw.leadType) ?? "website_form";
  const ownId = typeof raw.leadId === "string" && /^[\w:.-]{1,100}$/.test(raw.leadId) ? raw.leadId : null;
  // Without an id of the site's own, the same form sent twice still makes one lead.
  const madeId = `lead_${hashSecret([site.siteId, visitId, leadType, contact.toLowerCase()].join("|")).slice(0, 24)}`;
  return {
    leadId: ownId ?? madeId, accountId: site.accountId, visitId, contact, leadType, createdAt: now,
    name: typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "",
  };
}

/** Ties the lead to the visit it names and that visitor's earlier ones. Answers with what `journey.linked` says. */
async function tieVisits(named: Visit, lead: LeadRef, store: VisitorStore): Promise<Record<string, unknown>> {
  const before = await store.visitsOf(named.siteId, named.visitor);
  for (const { siteId, visit } of before) {
    const isSaved = await changeVisit(store, { siteId, visit }, (current) => {
      if (!current) return null; // deleted in the meantime
      return linkLead(current.visit === named.visit ? [current] : [named, current], lead).find((v) => v.visit === visit) ?? null;
    });
    if (!isSaved) throw new Error("a visit could not be tied");
  }
  const theirs = before.filter((v) => v.startedAt <= lead.createdAt || v.visit === named.visit);
  const records = theirs.map((v) => visitRecord(v, { items: [], chat: [] }));
  const { entryKind, postId, visits, pages } = leadFields({ records, visits: theirs, visitId: named.visit, object: null });
  return { entryKind, postId, visits, pages };
}

/** Once per lead: notify drops repeats by the key, and a failed send is tried again on the next call. */
async function reportLinked(lead: LeadRef, site: Site, journey: Record<string, unknown>, deps: VisitDeps): Promise<void> {
  const sent = await deps.notify({
    accountId: lead.accountId,
    event: JOURNEY_LINKED_EVENT,
    visibility: "internal",
    data: { leadId: lead.leadId, siteId: site.siteId, ...journey },
    idempotencyKey: `${lead.accountId}:${lead.leadId}:journey`,
  });
  if (sent.ok) await deps.store.markReported(lead.accountId, lead.leadId);
}

// ── small helpers ──

function noContent(): Response {
  return new Response(null, { status: 204, headers: OPEN });
}

/** Reads no more than `max` bytes, whatever the sender claims. Also takes sendBeacon's text/plain. */
export async function readBody(request: Request, max: number): Promise<{ text: string; isTooBig: boolean }> {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    text += decoder.decode(value.subarray(0, Math.max(0, max - (size - value.byteLength))), { stream: true });
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return { text, isTooBig: true };
    }
  }
  return { text: text + decoder.decode(), isTooBig: false };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function quietly(what: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    logFailure(what, error);
  }
}

/** The kind of error only: a message from the database can hold what was being saved. */
function logFailure(what: string, error: unknown): void {
  console.error(`[visit] ${what} failed:`, error instanceof Error ? error.name : "unknown error");
}
