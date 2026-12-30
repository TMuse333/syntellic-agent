/**
 * THE VISITOR JOURNEY: from one hit to a visit, from a visit to its raw record,
 * and from the records to the counts on the Visitors page.
 *
 * Pure: no network, no clock, no database. Times are ms since 1970. Nothing
 * passed in is ever changed. Rule numbers refer to the visitorJourney() spec, §7.1.
 */
import { LINK_LABELS, bareHost, cleanPath, isHexId, readLabels, webAddress } from "./client";
import type { LinkTag } from "./client";
import type { EntropyObject } from "./entropy";

// ── types ──

export interface Site { siteId: string; accountId: string; hosts: string[] }
export type HitType = "page" | "leave" | "tap" | "form_sent";
export type Tap = "call" | "email" | "booking" | "chat_open" | "step" | "guide";
export interface Hit {
  siteId: string; visitor: string; visit: string; type: HitType;
  path: string; title: string; link: LinkTag | null; from: string | null;
  seconds: number | null; tap: Tap | null;
  /** The action step or guide a tap was on. */
  ref: string | null;
  device: "phone" | "computer";
}

/** One of this account's public posts. */
export interface PostRef { postId: string; title: string }
export type EntryKind = "post_link" | "post_said" | "tagged" | "referrer" | "unknown";
export interface Entry {
  kind: EntryKind; postId: string | null; postTitle: string | null;
  place: string | null; source: string | null;
}

export interface PageView { path: string; title: string; at: number; seconds: number }
export interface Visit {
  visit: string; visitor: string; siteId: string; accountId: string;
  startedAt: number; lastAt: number; device: "phone" | "computer"; entry: Entry;
  landing: { path: string; link: LinkTag | null; from: string | null };
  pages: PageView[];
  /** Pages past the first 100: counted, not kept. */
  morePages: number;
  taps: { tap: Tap; at: number; ref: string | null }[]; formSentAt: number | null;
  conversationIds: string[]; leadId: string | null; expiresAt: number;
}

export interface LeadRef {
  leadId: string; accountId: string; visitId: string; name: string;
  contact: string; leadType: "booking" | "nurture" | "website_form" | "guide"; createdAt: number;
}

/** An item in the content library, or a plain page with a subject. */
export interface ItemRef {
  id: string; title: string; subject: string | null; path: string | null;
  situationId: string | null; gated: boolean;
  kind: "post" | "blog" | "listing" | "guide" | "faq" | "video" | "page";
}

export interface ChatEvent {
  conversationId: string; at: number;
  event: "chat_start" | "entry_post" | "topic_matched" | "content_served" | "listing_matched" |
    "booking_offered" | "booking_made" | "lead_captured" | "unanswered_question";
  itemId: string | null; subject: string | null; situationId: string | null; question: string | null;
}

export interface VisitRecord {
  visit: string; visitor: string; startedAt: number; lastAt: number;
  device: "phone" | "computer"; entry: Entry; landing: string; leadId: string | null;
  pages: { at: number; path: string; title: string; seconds: number; itemId: string | null; subject: string | null }[];
  morePages: number; seconds: number;
  subjects: { subject: string; views: number; seconds: number }[];
  taps: { tap: Tap; at: number; ref: string | null }[]; formSentAt: number | null;
  chat: null | {
    conversations: number; subjects: string[]; situations: { situationId: string; at: number }[];
    unanswered: { question: string; at: number }[]; offers: number;
    shown: { at: number; itemId: string; title: string; subject: string | null; openedAt: number | null }[];
    result: "booking" | "contact" | null;
  };
}

export interface VisitorStats {
  visits: number; people: number; returning: number; onePage: number;
  pages: number; seconds: number; forms: number; leads: number; lastHitAt: number | null;
  taps: Record<Tap, number>;
  sources: { label: string; people: number }[];
  posts: { postId: string; title: string; people: number; leads: number }[];
  topPages: { path: string; title: string; views: number; seconds: number }[];
  search: { path: string; title: string; subject: string | null; visits: number }[];
  subjects: { subject: string; people: number; views: number; seconds: number; shown: number; leads: number }[];
  chat: {
    chats: number; offers: number; bookings: number; contacts: number; shown: number; opened: number;
    subjects: { subject: string; visits: number }[];
    items: { itemId: string; title: string; shown: number; opened: number }[];
    unanswered: { question: string; at: number }[];
  };
}

type RecordPage = VisitRecord["pages"][number];
type RecordChat = NonNullable<VisitRecord["chat"]>;

// ── limits ──

const DAY_MS = 86_400_000;
const KEEP_MS = 90 * DAY_MS;
const KEEP_WITH_LEAD_MS = 365 * DAY_MS;
const DOUBLE_FIRE_MS = 2_000;
const MAX_PAGES = 100;
const MAX_TAPS = 50;
const MAX_SECONDS = 1_800;
const MAX_CHARS = { path: 200, title: 120, label: 100, from: 100, ref: 40 } as const;

const HIT_TYPES: readonly HitType[] = ["page", "leave", "tap", "form_sent"];
const TAPS: readonly Tap[] = ["call", "email", "booking", "chat_open", "step", "guide"];
const BOT = /bot|crawl|spider|headless|preview/i;
const PHONE = /mobi|iphone|android/i;

// ── small helpers, shared with entropy.ts ──

/** Hex ids match whatever their dashes and case; any other id only as written (rule 19). */
export function idKey(id: string): string {
  return isHexId(id) ? id.replace(/-/g, "").toLowerCase() : id;
}

export function aToZ(a: string, b: string): number {
  return a.localeCompare(b, "en");
}

export function byTime(a: { at: number }, b: { at: number }): number {
  return a.at - b.at;
}

export function unique<T>(list: T[]): T[] {
  return [...new Set(list)];
}

function sum(numbers: number[]): number {
  return numbers.reduce((total, n) => total + n, 0);
}

function isPresent<T>(value: T | null): value is T {
  return value !== null;
}

/** The host itself, or any host under it. A look-alike ending isn't one. */
function isUnder(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** The `<id>` of a post's own page, `/p/<id>`. */
function postPageId(path: string): string | null {
  return withoutTrailingSlash(path).match(/^\/p\/([^/]+)$/)?.[1] ?? null;
}

// ── acceptHit: what gets in ──

type Refusal = "unknown site" | "wrong origin" | "bot" | "bad shape";

export function acceptHit(
  raw: unknown,
  ctx: { site: Site | null; origin: string | null; userAgent: string }
): { ok: true; hit: Hit } | { ok: false; why: Refusal } {
  const refuse = (why: Refusal) => ({ ok: false as const, why });
  if (!ctx.site) return refuse("unknown site");
  if (!isFromSite(ctx.origin, ctx.site)) return refuse("wrong origin");
  if (!ctx.userAgent.trim() || BOT.test(ctx.userAgent)) return refuse("bot");
  const hit = readHit(raw, ctx.site.siteId, PHONE.test(ctx.userAgent) ? "phone" : "computer");
  return hit ? { ok: true, hit } : refuse("bad shape");
}

function isFromSite(origin: string | null, site: Site): boolean {
  const address = origin === null ? null : webAddress(origin);
  return address !== null && isOwnHost(address.hostname, site.hosts);
}

function isOwnHost(host: string, hosts: string[]): boolean {
  return hosts.some((own) => bareHost(own) === bareHost(host));
}

/** Only the known fields, each checked and cut to length. Null when the shape is wrong (rule 13). */
function readHit(raw: unknown, siteId: string, device: Hit["device"]): Hit | null {
  if (!isPlainObject(raw)) return null;
  const { visitor, visit, path } = raw;
  const type = HIT_TYPES.find((known) => known === raw.type);
  if (typeof visitor !== "string" || !/^v_[a-z0-9]{16,32}$/.test(visitor)) return null;
  if (typeof visit !== "string" || !/^s_[a-z0-9]{16,32}$/.test(visit)) return null;
  if (typeof path !== "string" || !/^\/(?!\/)/.test(path)) return null;
  if (!type) return null;

  const tap = type === "tap" ? TAPS.find((known) => known === raw.tap) ?? null : null;
  const ref = tap === "step" || tap === "guide" ? readRef(raw.ref) : null;
  if (type === "tap" && !tap) return null;
  if (tap === "step" && !ref) return null; // a step that doesn't say which one tells us nothing

  return {
    siteId, visitor, visit, type,
    path: cleanPath(path).slice(0, MAX_CHARS.path), // cleaned first, so half a phone number never stays (rule 15)
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_CHARS.title) : "",
    link: readLink(raw.link),
    from: readFrom(raw.from),
    seconds: type === "leave" ? readSeconds(raw.seconds) : null,
    tap, ref, device,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === "[object Object]";
}

function readRef(ref: unknown): string | null {
  return typeof ref === "string" && ref !== "" ? ref.slice(0, MAX_CHARS.ref) : null;
}

function readLink(link: unknown): LinkTag | null {
  if (!isPlainObject(link)) return null;
  const labels = readLabels((label) => link[label]);
  if (!labels) return null;
  for (const label of LINK_LABELS) {
    const value = labels[label];
    if (value !== undefined) labels[label] = value.slice(0, MAX_CHARS.label);
  }
  return labels;
}

function readFrom(from: unknown): string | null {
  if (typeof from !== "string") return null;
  return bareHost(from).slice(0, MAX_CHARS.from) || null;
}

function readSeconds(seconds: unknown): number {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.min(Math.floor(seconds), MAX_SECONDS);
}

// ── readEntry: how they came in, and how sure we are ──

export function readEntry(input: {
  path: string;
  link: LinkTag | null;
  from: string | null;
  posts: PostRef[];
  hosts: string[];
}): Entry {
  const { path, link, posts } = input;
  const place = link?.medium || null;
  const source = link?.source || null;

  // The link's own label first, then the page they landed on (rules 20 to 22).
  const post = findPost(link?.content ?? null, posts) ?? findPost(postPageId(path), posts);
  if (post) return { kind: "post_link", postId: post.postId, postTitle: post.title, place, source };
  if (place || source || link?.campaign) return { kind: "tagged", postId: null, postTitle: null, place, source };

  const from = input.from && !isOwnHost(input.from, input.hosts) ? bareHost(input.from) : null;
  if (from) return { kind: "referrer", postId: null, postTitle: null, place: null, source: siteName(from) };
  return { kind: "unknown", postId: null, postTitle: null, place: null, source: null };
}

function findPost(id: string | null, posts: PostRef[]): PostRef | null {
  if (!id) return null;
  return posts.find((post) => idKey(post.postId) === idKey(id)) ?? null;
}

function siteName(host: string): string {
  if (isUnder(host, "instagram.com")) return "instagram";
  if (isUnder(host, "facebook.com") || isUnder(host, "fb.com")) return "facebook";
  // Exactly Google's search page: google.ca, google.com, google.co.uk. Not mail.google.com (rule 24).
  if (/^google\.(?:[a-z]{2,3}|com?\.[a-z]{2})$/.test(host)) return "google";
  return host;
}

/** Did a search engine send them? (rule 50) */
export function isFromSearch(entry: Entry): boolean {
  if (entry.kind !== "referrer" || !entry.source) return false;
  return entry.source === "google" || isUnder(entry.source, "bing.com") || isUnder(entry.source, "duckduckgo.com");
}

// ── applyHit: a visit fills in hit by hit ──

export function applyHit(visit: Visit | null, hit: Hit, ctx: { now: number; site: Site; posts: PostRef[] }): Visit {
  const before = visit ?? startVisit(hit, ctx);
  if (!isSameVisit(before, hit)) return before;

  const isNewPage = hit.type === "page" && !isDoubleFire(before, hit, ctx.now);
  const isFull = before.pages.length >= MAX_PAGES;
  let pages = before.pages;
  if (isNewPage && !isFull) pages = [...pages, { path: hit.path, title: hit.title, at: ctx.now, seconds: 0 }];
  if (hit.type === "leave") pages = withSeconds(pages, hit.path, hit.seconds ?? 0);

  return {
    ...before,
    entry: entryAfter(before, hit, ctx.posts),
    pages,
    morePages: before.morePages + (isNewPage && isFull ? 1 : 0),
    taps: withTap(before.taps, hit, ctx.now),
    formSentAt: before.formSentAt ?? (hit.type === "form_sent" ? ctx.now : null),
    lastAt: ctx.now,
    expiresAt: Math.max(before.expiresAt, ctx.now + KEEP_MS),
  };
}

/** The visit as it stands before its first hit is noted (rule 26). */
function startVisit(hit: Hit, ctx: { now: number; site: Site; posts: PostRef[] }): Visit {
  const landing = { path: hit.path, link: hit.link, from: hit.from };
  return {
    visit: hit.visit, visitor: hit.visitor, siteId: hit.siteId, accountId: ctx.site.accountId,
    startedAt: ctx.now, lastAt: ctx.now, device: hit.device,
    entry: readEntry({ ...landing, posts: ctx.posts, hosts: ctx.site.hosts }),
    landing, pages: [], morePages: 0, taps: [], formSentAt: null,
    conversationIds: [], leadId: null, expiresAt: ctx.now + KEEP_MS,
  };
}

function isSameVisit(visit: Visit, hit: Hit): boolean {
  return visit.siteId === hit.siteId && visit.visitor === hit.visitor && visit.visit === hit.visit;
}

/** The last page firing twice. Past 100 pages we don't know the last page, so every one counts (rule 31). */
function isDoubleFire(visit: Visit, hit: Hit, now: number): boolean {
  const last = visit.pages[visit.pages.length - 1];
  return visit.morePages === 0 && last?.path === hit.path && now - last.at <= DOUBLE_FIRE_MS;
}

/** Time goes to the newest view of that page, up to 30 minutes in total (rule 29). */
function withSeconds(pages: PageView[], path: string, seconds: number): PageView[] {
  const newest = pages.map((page) => page.path).lastIndexOf(path);
  return pages.map((page, i) => (i === newest ? { ...page, seconds: Math.min(page.seconds + seconds, MAX_SECONDS) } : page));
}

function withTap(taps: Visit["taps"], hit: Hit, now: number): Visit["taps"] {
  if (hit.type !== "tap" || !hit.tap || taps.length >= MAX_TAPS) return taps;
  return [...taps, { tap: hit.tap, at: now, ref: hit.ref }];
}

/** On the links page, "Saw a post? Tap it": the first post they open is the one they saw (rule 32). */
function entryAfter(visit: Visit, hit: Hit, posts: PostRef[]): Entry {
  const { entry, landing } = visit;
  if (hit.type !== "page" || namesPost(entry) || withoutTrailingSlash(landing.path) !== "/links") return entry;
  const post = findPost(postPageId(hit.path), posts);
  return post ? { ...entry, kind: "post_said", postId: post.postId, postTitle: post.title } : entry;
}

function namesPost(entry: Entry): boolean {
  return entry.kind === "post_link" || entry.kind === "post_said";
}

// ── personKey and linkLead: from a visitor to a person ──

export function personKey(contact: string): string | null {
  if (contact.includes("@")) return contact.trim().toLowerCase();
  const digits = contact.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** Ties the lead to the visit it names and to that visitor's earlier ones on the same site (rules 36, 37). */
export function linkLead(visits: Visit[], lead: LeadRef): Visit[] {
  const named = visits.find((v) => v.visit === lead.visitId && v.accountId === lead.accountId);
  if (!named) return visits;

  const isTheirs = (v: Visit) => v.visitor === named.visitor && v.siteId === named.siteId && v.accountId === named.accountId;
  const keepUntil = lead.createdAt + KEEP_WITH_LEAD_MS;
  return visits.map((v) => {
    const isInTime = v.startedAt <= lead.createdAt || v.visit === named.visit;
    if (!isTheirs(v) || !isInTime) return v;
    return { ...v, leadId: v.leadId ?? lead.leadId, expiresAt: Math.max(v.expiresAt, keepUntil) };
  });
}

// ── itemFor: which library item a page is ──

export function itemFor(path: string, items: ItemRef[]): ItemRef | null {
  const postId = postPageId(path);
  const byPath = (item: ItemRef) => item.path !== null && pathKey(item.path) === pathKey(path);
  return (postId ? findItem(postId, items) : null) ?? items.find(byPath) ?? null;
}

function findItem(id: string, items: ItemRef[]): ItemRef | null {
  return items.find((item) => idKey(item.id) === idKey(id)) ?? null;
}

function pathKey(path: string): string {
  return withoutTrailingSlash(path).toLowerCase();
}

// ── visitRecord: one visit, with nothing worked out beyond adding up ──

export function visitRecord(visit: Visit, ctx: { items: ItemRef[]; chat: ChatEvent[] }): VisitRecord {
  const pages = visit.pages.map((page): RecordPage => {
    const item = itemFor(page.path, ctx.items);
    return { at: page.at, path: page.path, title: page.title, seconds: page.seconds, itemId: item?.id ?? null, subject: item?.subject ?? null };
  });
  const events = ctx.chat.filter((e) => visit.conversationIds.includes(e.conversationId)).sort(byTime);
  return {
    visit: visit.visit, visitor: visit.visitor, startedAt: visit.startedAt, lastAt: visit.lastAt, device: visit.device,
    entry: entryFromChat(visit.entry, events, ctx.items),
    landing: visit.landing.path + labelQuery(visit.landing.link),
    leadId: visit.leadId,
    pages,
    morePages: visit.morePages,
    seconds: sum(pages.map((page) => page.seconds)),
    subjects: subjectTotals(pages),
    taps: visit.taps,
    formSentAt: visit.formSentAt,
    chat: events.length > 0 ? chatRecord(events, pages, ctx.items) : null,
  };
}

/** "?utm_source=..." with the labels that are there, or nothing (rule 39). */
function labelQuery(link: LinkTag | null): string {
  const labels = LINK_LABELS.flatMap((label) => {
    const value = link?.[label];
    return value ? [`utm_${label}=${encoded(value)}`] : [];
  });
  return labels.length > 0 ? `?${labels.join("&")}` : "";
}

/** A label cut in the middle of an emoji leaves half a character, which `encodeURIComponent` throws on. */
function encoded(value: string): string {
  return encodeURIComponent(value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"));
}

/** Views and seconds per subject: most time first, then most views, then A to Z (rule 40). */
function subjectTotals(pages: RecordPage[]): VisitRecord["subjects"] {
  const totals = new Map<string, { subject: string; views: number; seconds: number }>();
  for (const { subject, seconds } of pages) {
    if (subject === null) continue;
    const sofar = totals.get(subject) ?? { subject, views: 0, seconds: 0 };
    totals.set(subject, { subject, views: sofar.views + 1, seconds: sofar.seconds + seconds });
  }
  return [...totals.values()].sort((a, b) => b.seconds - a.seconds || b.views - a.views || aToZ(a.subject, b.subject));
}

/** What they told the chatbot counts only when no link or tap already named the post (rule 45). */
function entryFromChat(entry: Entry, events: ChatEvent[], items: ItemRef[]): Entry {
  if (namesPost(entry)) return entry;
  const post = events
    .filter((e) => e.event === "entry_post")
    .map((e) => (e.itemId ? findItem(e.itemId, items) : null))
    .find((item) => item?.kind === "post");
  return post ? { ...entry, kind: "post_said", postId: post.id, postTitle: post.title } : entry;
}

/** `events` are this visit's own, in time order (rules 41 to 44). */
function chatRecord(events: ChatEvent[], pages: RecordPage[], items: ItemRef[]): RecordChat {
  const having = (name: ChatEvent["event"]) => events.filter((e) => e.event === name);
  return {
    conversations: new Set(events.map((e) => e.conversationId)).size,
    subjects: unique(having("topic_matched").map((e) => e.subject).filter(isPresent)),
    situations: firstSituations(events),
    unanswered: having("unanswered_question").flatMap((e) => (e.question?.trim() ? [{ question: e.question, at: e.at }] : [])),
    offers: having("booking_offered").length,
    shown: shownItems(events, pages, items),
    result: chatResult(events),
  };
}

function firstSituations(events: ChatEvent[]): RecordChat["situations"] {
  const first = new Map<string, number>();
  for (const { situationId, at } of events) {
    if (situationId !== null && !first.has(situationId)) first.set(situationId, at);
  }
  return [...first].map(([situationId, at]) => ({ situationId, at }));
}

function shownItems(events: ChatEvent[], pages: RecordPage[], items: ItemRef[]): RecordChat["shown"] {
  return events.flatMap((e) => {
    if (e.event !== "content_served" && e.event !== "listing_matched") return [];
    const item = e.itemId ? findItem(e.itemId, items) : null;
    if (!item) return [];
    const opened = pages.find((page) => page.at >= e.at && page.itemId !== null && idKey(page.itemId) === idKey(item.id));
    return [{ at: e.at, itemId: item.id, title: item.title, subject: item.subject, openedAt: opened?.at ?? null }];
  });
}

function chatResult(events: ChatEvent[]): RecordChat["result"] {
  if (events.some((e) => e.event === "booking_made")) return "booking";
  return events.some((e) => e.event === "lead_captured") ? "contact" : null;
}

// ── visitorStats: counts over the records ──

export function visitorStats(records: VisitRecord[], range: { from: number; to: number }): VisitorStats {
  const personOf = peopleByVisitor(records);
  const inRange = records.filter((r) => r.startedAt >= range.from && r.startedAt < range.to);
  const people = groupBy(inRange, (r) => personOf(r));
  return {
    visits: inRange.length,
    people: people.size,
    returning: countReturning(records, inRange, personOf),
    onePage: inRange.filter(isOnePage).length,
    pages: sum(inRange.map(pageCount)),
    seconds: sum(inRange.map((r) => r.seconds)),
    forms: inRange.filter((r) => r.formSentAt !== null).length,
    leads: leadCount(inRange),
    lastHitAt: records.reduce<number | null>((newest, r) => Math.max(newest ?? r.lastAt, r.lastAt), null),
    taps: tapCounts(inRange),
    ...waysIn([...people.values()]),
    topPages: topPages(inRange),
    search: searchLandings(inRange),
    subjects: subjectStats(inRange, people, personOf),
    chat: chatStats(inRange),
  };
}

type PersonOf = (record: VisitRecord) => string;

/**
 * One visitor is one person, and visitors who share a lead are the same person.
 * It chains, so each visitor and each lead points at another until the last one,
 * which stands for the person (rule 47).
 */
function peopleByVisitor(records: VisitRecord[]): PersonOf {
  const pointsTo = new Map<string, string>();
  const personFor = (key: string): string => {
    let person = key;
    for (let next = pointsTo.get(person); next !== undefined; next = pointsTo.get(person)) person = next;
    return person;
  };
  for (const { visitor, leadId } of records) {
    if (leadId === null) continue;
    const person = personFor(`visitor ${visitor}`);
    const sameLead = personFor(`lead ${leadId}`);
    if (person !== sameLead) pointsTo.set(person, sameLead);
  }
  return (record) => personFor(`visitor ${record.visitor}`);
}

function groupBy<T>(list: T[], keyOf: (one: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of list) {
    const group = groups.get(keyOf(one));
    if (group) group.push(one);
    else groups.set(keyOf(one), [one]);
  }
  return groups;
}

/** The earliest visit; of two at the same moment, the first in the list. */
function firstVisit(records: VisitRecord[]): VisitRecord {
  return records.reduce((first, r) => (r.startedAt < first.startedAt ? r : first));
}

/** People with a visit in the range that isn't their first ever. */
function countReturning(all: VisitRecord[], inRange: VisitRecord[], personOf: PersonOf): number {
  const everyVisit = groupBy(all, personOf);
  const firstEver = new Set([...everyVisit.values()].map(firstVisit));
  return new Set(inRange.filter((r) => !firstEver.has(r)).map(personOf)).size;
}

function pageCount(record: VisitRecord): number {
  return record.pages.length + record.morePages;
}

function isOnePage(record: VisitRecord): boolean {
  return pageCount(record) === 1 && record.taps.length === 0 && record.formSentAt === null && record.chat === null;
}

function leadCount(records: VisitRecord[]): number {
  return new Set(records.map((r) => r.leadId).filter(isPresent)).size;
}

function tapCounts(records: VisitRecord[]): Record<Tap, number> {
  const counts: Record<Tap, number> = { call: 0, email: 0, booking: 0, chat_open: 0, step: 0, guide: 0 };
  for (const record of records) for (const { tap } of record.taps) counts[tap] += 1;
  return counts;
}

/** Each person counts once, by how they first came in during the range (rule 49). */
function waysIn(people: VisitRecord[][]): Pick<VisitorStats, "sources" | "posts"> {
  const sources = groupPeople(people, (entry) => entry.source ?? "unknown");
  const posts = groupPeople(people, (entry) => entry.postId);
  return {
    sources: sources
      .map(({ key, people }) => ({ label: key, people }))
      .sort((a, b) => b.people - a.people || aToZ(a.label, b.label)),
    posts: posts
      .map(({ key, entry, people, leads }) => ({ postId: key, title: entry.postTitle ?? "", people, leads }))
      .sort((a, b) => b.people - a.people || aToZ(a.title, b.title)),
  };
}

function groupPeople(people: VisitRecord[][], keyOf: (entry: Entry) => string | null) {
  const groups = new Map<string, { entry: Entry; people: VisitRecord[][] }>();
  for (const theirs of people) {
    const { entry } = firstVisit(theirs);
    const key = keyOf(entry);
    if (key === null) continue;
    const group = groups.get(key) ?? { entry, people: [] };
    group.people.push(theirs);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => ({
    key, entry: group.entry, people: group.people.length, leads: leadCount(group.people.flat()),
  }));
}

/** Views and seconds per path, under the title of its newest view (rule 50). */
function topPages(records: VisitRecord[]): VisitorStats["topPages"] {
  const views = records.flatMap((r) => r.pages).sort(byTime);
  return [...groupBy(views, (page) => page.path)]
    .map(([path, pages]) => ({
      path, title: pages[pages.length - 1].title, views: pages.length, seconds: sum(pages.map((page) => page.seconds)),
    }))
    .sort((a, b) => b.views - a.views || b.seconds - a.seconds || aToZ(a.path, b.path));
}

/** Pages people landed on from a search engine, under the newest visit's title (rule 50). */
function searchLandings(records: VisitRecord[]): VisitorStats["search"] {
  const landings = records
    .filter((r) => isFromSearch(r.entry))
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((r) => ({
      path: r.pages[0]?.path ?? r.landing.split("?")[0],
      title: r.pages[0]?.title ?? "",
      subject: r.pages[0]?.subject ?? null,
    }));
  return [...groupBy(landings, (landing) => landing.path)]
    .map(([path, visits]) => {
      const newest = visits[visits.length - 1];
      return { path, title: newest.title, subject: newest.subject, visits: visits.length };
    })
    .sort((a, b) => b.visits - a.visits || aToZ(a.path, b.path));
}

/** What people read on the site, joined with what the chatbot showed them (rule 51). */
function subjectStats(records: VisitRecord[], people: Map<string, VisitRecord[]>, personOf: PersonOf): VisitorStats["subjects"] {
  const rows = new Map<string, { views: number; seconds: number; shown: number; people: Set<string> }>();
  const rowFor = (subject: string, record: VisitRecord) => {
    const row = rows.get(subject) ?? { views: 0, seconds: 0, shown: 0, people: new Set<string>() };
    rows.set(subject, row);
    row.people.add(personOf(record));
    return row;
  };
  for (const record of records) {
    for (const page of record.pages) {
      if (page.subject === null) continue;
      const row = rowFor(page.subject, record);
      row.views += 1;
      row.seconds += page.seconds;
    }
    for (const item of record.chat?.shown ?? []) {
      if (item.subject !== null) rowFor(item.subject, record).shown += 1;
    }
  }
  return [...rows]
    .map(([subject, row]) => ({
      subject, people: row.people.size, views: row.views, seconds: row.seconds, shown: row.shown,
      leads: leadCount([...row.people].flatMap((person) => people.get(person) ?? [])),
    }))
    .sort((a, b) => b.people - a.people || b.seconds - a.seconds || aToZ(a.subject, b.subject));
}

/** Plain counts, never percentages (rule 52). */
function chatStats(records: VisitRecord[]): VisitorStats["chat"] {
  const chats = records.map((r) => r.chat).filter(isPresent);
  const shown = chats.flatMap((chat) => chat.shown);
  const openedIn = (list: typeof shown) => list.filter((item) => item.openedAt !== null).length;
  return {
    chats: chats.length,
    offers: chats.filter((chat) => chat.offers > 0).length,
    bookings: chats.filter((chat) => chat.result === "booking").length,
    contacts: chats.filter((chat) => chat.result === "contact").length,
    shown: shown.length,
    opened: openedIn(shown),
    subjects: [...groupBy(chats.flatMap((chat) => unique(chat.subjects)), (subject) => subject)]
      .map(([subject, visits]) => ({ subject, visits: visits.length }))
      .sort((a, b) => b.visits - a.visits || aToZ(a.subject, b.subject)),
    items: [...groupBy(shown, (item) => item.itemId)]
      .map(([itemId, times]) => ({ itemId, title: times[0].title, shown: times.length, opened: openedIn(times) }))
      .sort((a, b) => b.shown - a.shown || aToZ(a.title, b.title)),
    unanswered: chats.flatMap((chat) => chat.unanswered).sort((a, b) => b.at - a.at),
  };
}

// ── leadFields: what a lead says about the visits behind it ──

/** Goes into `lead.captured`. No name, no contact, and nothing the visitor typed (rule 53). */
export function leadFields(input: {
  records: VisitRecord[];
  visits: Visit[];
  visitId: string;
  object: EntropyObject | null;
}): Record<string, unknown> {
  const { records, visits, visitId, object } = input;
  if (records.length === 0) throw new RangeError("leadFields needs at least one visit");
  const first = firstVisit(records);
  const parts = object?.parts ?? [];
  return {
    visitId,
    entryKind: first.entry.kind,
    postId: first.entry.postId,
    landingUrl: first.landing,
    referrer: visits.find((v) => v.visit === first.visit)?.landing.from ?? null,
    visits: records.length,
    pages: sum(records.map(pageCount)),
    subjects: subjectTotals(records.flatMap((r) => r.pages)).map((total) => total.subject),
    situations: parts.filter((part) => part.situationId !== null).map((part) => part.title),
    answered: object?.answered ?? 0,
    openQuestions: parts.flatMap((part) => part.lines).filter((line) => line.status !== "read").map((line) => line.text),
  };
}

// ── postLink: a link that says which post it came from ──

type Place = "facebook" | "email" | "dm" | "bio" | "caption" | "story";

export function postLink(input: { site: string; postId: string; place: Place }): string {
  if (!isHexId(input.postId)) throw new RangeError(`not a post id: "${input.postId}"`);
  const host = input.site.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const id = idKey(input.postId);
  const [source, medium] = labelsFor(input.place);
  return `https://${host}/p/${id}?utm_source=${source}&utm_medium=${medium}&utm_content=${id}`;
}

function labelsFor(place: Place): [source: string, medium: string] {
  if (place === "facebook") return ["facebook", "post"];
  if (place === "email") return ["email", "email"];
  return ["instagram", place];
}

// ── forgetList: everything to remove when a person asks ──

export function forgetList(input: { contact: string; accountId: string; visits: Visit[]; leads: LeadRef[] }): {
  visitIds: string[];
  leadIds: string[];
  conversationIds: string[];
} {
  const key = personKey(input.contact);
  if (key === null) return { visitIds: [], leadIds: [], conversationIds: [] };

  const leads = input.leads.filter((lead) => lead.accountId === input.accountId && personKey(lead.contact) === key);
  const leadIds = new Set(leads.map((lead) => lead.leadId));
  const namedVisits = new Set(leads.map((lead) => lead.visitId));

  const inAccount = input.visits.filter((v) => v.accountId === input.accountId);
  const isTied = (v: Visit) => namedVisits.has(v.visit) || (v.leadId !== null && leadIds.has(v.leadId));
  const visitors = new Set(inAccount.filter(isTied).map((v) => v.visitor));
  const theirs = inAccount.filter((v) => visitors.has(v.visitor)); // a tied visit's own visitor is always in here
  return {
    visitIds: unique(theirs.map((v) => v.visit)),
    leadIds: [...leadIds],
    conversationIds: unique(theirs.flatMap((v) => v.conversationIds)),
  };
}
