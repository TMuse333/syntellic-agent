/**
 * WHERE VISITS ARE KEPT. Collections `sites` and `site_visits`, with
 * `visit_leads` (which lead a visit belongs to), `site_objects` (the last good
 * copy of each account's questions), `site_pages` (plain pages and their
 * subject) and `visit_salts` (one random value a day, see connection.ts).
 *
 * Two stores with one interface, like providers/store.ts: Mongo, and memory for
 * tests and for local dev without MONGODB_URI. What a visit looks like after a
 * hit is decided in journey.ts; this file only makes sure no hit is lost.
 */
import type { Db, Filter } from "mongodb";
import { COLLECTIONS } from "../db/schemas";
import { applyHit } from "./journey";
import type { Hit, LeadRef, PostRef, Site, Visit } from "./journey";
import type { SiteObject } from "./entropy";

// ── what is kept ──

/** Why a hit was thrown away. The first four come from acceptHit(). */
export type DropReason = "unknown site" | "wrong origin" | "bot" | "bad shape" | "too big" | "too many" | "not saved";
/** Per day (UTC, `2026-12-29`), how many hits were dropped for each reason. */
export type DropCounts = Record<string, Partial<Record<DropReason, number>>>;

export interface SiteRecord extends Site { createdAt: number; dropped: DropCounts }
/** `rev` goes up with every save, so a save on top of an older copy is noticed. */
export interface SavedVisit { visit: Visit; rev: number }
export interface SavedLead extends LeadRef { siteId: string; reported: boolean }
/** A page of the site that isn't in the content library, such as /selling. */
export interface PlainPage { path: string; title: string; subject: string }
export interface SiteObjectCopy { object: SiteObject; fetchedAt: number }

/** Someone who gave the chatbot a contact, with or without becoming a lead. */
export interface ChatContact {
  leadId: string | null; conversationId: string | null; name: string; contact: string;
  leadType: "booking" | "nurture"; createdAt: number;
}
export interface PersonIds { visitIds: string[]; leadIds: string[]; conversationIds: string[] }

export interface VisitorStore {
  readonly name: "memory" | "mongo";

  addSite(site: SiteRecord, secretHash: string): Promise<void>;
  /** For the public routes, which only know a site id. Everything below that lists takes an account. */
  getSite(siteId: string): Promise<Site | null>;
  getSecretHash(siteId: string): Promise<string | null>;
  listSites(accountId: string): Promise<SiteRecord[]>;
  /** When each site last heard from a visitor. */
  lastHits(accountId: string): Promise<Record<string, number>>;
  countDrop(siteId: string, day: string, why: DropReason): Promise<void>;

  readVisit(siteId: string, visit: string): Promise<SavedVisit | null>;
  /** False when the visit is already there. */
  insertVisit(visit: Visit): Promise<boolean>;
  /** False when someone else saved it since `rev`, or it's gone. */
  replaceVisit(visit: Visit, rev: number): Promise<boolean>;
  visitsOf(siteId: string, visitor: string): Promise<Visit[]>;
  /** Newest first. */
  listVisits(accountId: string, limit: number): Promise<Visit[]>;
  /** Every visit of every visitor that one of these leads belongs to. */
  visitsBehind(accountId: string, leads: LeadRef[]): Promise<Visit[]>;
  /** "No thanks": this visitor's visits, except the ones with a lead. */
  deleteVisitor(siteId: string, visitor: string): Promise<void>;

  /** Keeps the first copy of a lead and gives it back. */
  addLead(lead: SavedLead): Promise<SavedLead>;
  markReported(accountId: string, leadId: string): Promise<void>;
  listLeads(accountId: string): Promise<LeadRef[]>;
  listChatContacts(accountId: string): Promise<ChatContact[]>;
  deletePerson(accountId: string, ids: PersonIds): Promise<void>;

  getPages(accountId: string): Promise<PlainPage[]>;
  setPages(accountId: string, pages: PlainPage[]): Promise<void>;
  getObjectCopy(accountId: string): Promise<SiteObjectCopy | null>;
  setObjectCopy(accountId: string, copy: SiteObjectCopy): Promise<void>;
  /** The same random value for everyone asking about this day; gone two days later. */
  dailySalt(day: string, fresh: string): Promise<string>;
}

// ── saving without losing a hit ──

const MAX_TRIES = 8;

/**
 * Reads the visit, lets `change` make the next one, and saves it only if nobody
 * else did in the meantime; otherwise it starts over on the newer copy. Answers
 * false when it gave up. `change` returning null or the same visit saves nothing.
 */
export async function changeVisit(
  store: VisitorStore,
  key: { siteId: string; visit: string },
  change: (before: Visit | null) => Visit | null,
  pause: (attempt: number) => Promise<void> = shortPause
): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    if (attempt > 0) await pause(attempt);
    const saved = await store.readVisit(key.siteId, key.visit);
    const after = change(saved?.visit ?? null);
    if (after === null || after === saved?.visit) return true;
    const isSaved = saved ? await store.replaceVisit(after, saved.rev) : await store.insertVisit(after);
    if (isSaved) return true;
  }
  return false;
}

/** Random, so two hits that collided don't collide again. */
function shortPause(attempt: number): Promise<void> {
  return new Promise((done) => setTimeout(done, Math.random() * 15 * attempt));
}

/** The clock is read on every try and never goes back, so pages stay in the order they are saved. */
export function saveHit(
  store: VisitorStore,
  hit: Hit,
  ctx: { site: Site; posts: PostRef[]; now: () => number },
  pause?: (attempt: number) => Promise<void>
): Promise<boolean> {
  const { site, posts } = ctx;
  return changeVisit(store, hit, (before) => applyHit(before, hit, { site, posts, now: Math.max(ctx.now(), before?.lastAt ?? 0) }), pause);
}

// ── small helpers ──

export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function plainSite({ siteId, accountId, hosts }: Site): Site {
  return { siteId, accountId, hosts };
}

function plainLead(lead: LeadRef): LeadRef {
  const { leadId, accountId, visitId, name, contact, leadType, createdAt } = lead;
  return { leadId, accountId, visitId, name, contact, leadType, createdAt };
}

// ── memory ──

/** Everything goes in and comes out as a copy, as it would with a database. */
export class MemoryVisitorStore implements VisitorStore {
  readonly name = "memory";
  sites = new Map<string, { site: SiteRecord; secretHash: string }>();
  visits = new Map<string, SavedVisit>();
  leads = new Map<string, SavedLead>();
  chatContacts: (ChatContact & { accountId: string })[] = [];
  pages = new Map<string, PlainPage[]>();
  objects = new Map<string, SiteObjectCopy>();
  salts = new Map<string, string>();

  private allVisits(keep: (visit: Visit) => boolean): Visit[] {
    return [...this.visits.values()].map((saved) => saved.visit).filter(keep).map((visit) => structuredClone(visit));
  }

  async addSite(site: SiteRecord, secretHash: string) {
    this.sites.set(site.siteId, { site: structuredClone(site), secretHash });
  }
  async getSite(siteId: string) {
    const found = this.sites.get(siteId);
    return found ? structuredClone(plainSite(found.site)) : null;
  }
  async getSecretHash(siteId: string) {
    return this.sites.get(siteId)?.secretHash ?? null;
  }
  async listSites(accountId: string) {
    return [...this.sites.values()].map(({ site }) => site).filter((site) => site.accountId === accountId).map((site) => structuredClone(site));
  }
  async lastHits(accountId: string) {
    const newest: Record<string, number> = {};
    for (const { siteId, lastAt } of this.allVisits((v) => v.accountId === accountId)) newest[siteId] = Math.max(newest[siteId] ?? 0, lastAt);
    return newest;
  }
  async countDrop(siteId: string, day: string, why: DropReason) {
    const found = this.sites.get(siteId);
    if (!found) return;
    const counts = (found.site.dropped[day] ??= {});
    counts[why] = (counts[why] ?? 0) + 1;
  }

  async readVisit(siteId: string, visit: string) {
    const saved = this.visits.get(visitKey(siteId, visit));
    return saved ? structuredClone(saved) : null;
  }
  async insertVisit(visit: Visit) {
    const key = visitKey(visit.siteId, visit.visit);
    if (this.visits.has(key)) return false;
    this.visits.set(key, { visit: structuredClone(visit), rev: 1 });
    return true;
  }
  async replaceVisit(visit: Visit, rev: number) {
    const key = visitKey(visit.siteId, visit.visit);
    if (this.visits.get(key)?.rev !== rev) return false;
    this.visits.set(key, { visit: structuredClone(visit), rev: rev + 1 });
    return true;
  }
  async visitsOf(siteId: string, visitor: string) {
    return this.allVisits((v) => v.siteId === siteId && v.visitor === visitor);
  }
  async listVisits(accountId: string, limit: number) {
    return this.allVisits((v) => v.accountId === accountId).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
  }
  async visitsBehind(accountId: string, leads: LeadRef[]) {
    const { leadIds, visitIds } = idsIn(leads);
    const theirs = this.allVisits((v) => v.accountId === accountId && (visitIds.includes(v.visit) || (v.leadId !== null && leadIds.includes(v.leadId))));
    const visitors = theirs.map((v) => v.visitor);
    return this.allVisits((v) => v.accountId === accountId && visitors.includes(v.visitor));
  }
  async deleteVisitor(siteId: string, visitor: string) {
    for (const v of await this.visitsOf(siteId, visitor)) if (v.leadId === null) this.visits.delete(visitKey(siteId, v.visit));
  }

  async addLead(lead: SavedLead) {
    const key = leadKey(lead.accountId, lead.leadId);
    if (!this.leads.has(key)) this.leads.set(key, structuredClone(lead));
    return structuredClone(this.leads.get(key)!);
  }
  async markReported(accountId: string, leadId: string) {
    const lead = this.leads.get(leadKey(accountId, leadId));
    if (lead) lead.reported = true;
  }
  async listLeads(accountId: string) {
    return [...this.leads.values()].filter((lead) => lead.accountId === accountId).map(plainLead);
  }
  async listChatContacts(accountId: string) {
    return this.chatContacts
      .filter((one) => one.accountId === accountId)
      .map(({ leadId, conversationId, name, contact, leadType, createdAt }) => ({ leadId, conversationId, name, contact, leadType, createdAt }));
  }
  async deletePerson(accountId: string, ids: PersonIds) {
    for (const v of this.allVisits((one) => one.accountId === accountId && ids.visitIds.includes(one.visit))) this.visits.delete(visitKey(v.siteId, v.visit));
    for (const leadId of ids.leadIds) this.leads.delete(leadKey(accountId, leadId));
    this.chatContacts = this.chatContacts.filter(
      (one) => one.accountId !== accountId || !(ids.leadIds.includes(one.leadId ?? "") || ids.conversationIds.includes(one.conversationId ?? ""))
    );
  }

  async getPages(accountId: string) {
    return structuredClone(this.pages.get(accountId) ?? []);
  }
  async setPages(accountId: string, pages: PlainPage[]) {
    this.pages.set(accountId, structuredClone(pages));
  }
  async getObjectCopy(accountId: string) {
    return structuredClone(this.objects.get(accountId) ?? null);
  }
  async setObjectCopy(accountId: string, copy: SiteObjectCopy) {
    this.objects.set(accountId, structuredClone(copy));
  }
  async dailySalt(day: string, fresh: string) {
    if (!this.salts.has(day)) this.salts = new Map([[day, fresh]]);
    return this.salts.get(day)!;
  }
}

function visitKey(siteId: string, visit: string): string {
  return `${siteId}:${visit}`;
}

function leadKey(accountId: string, leadId: string): string {
  return `${accountId}:${leadId}`;
}

function idsIn(leads: LeadRef[]): { leadIds: string[]; visitIds: string[] } {
  return { leadIds: leads.map((lead) => lead.leadId), visitIds: leads.map((lead) => lead.visitId).filter(Boolean) };
}

// ── Mongo ──

/** Mongo removes old documents by a real date, so `expireOn` stands beside the core's number. */
interface VisitDoc extends Visit { _id: string; rev: number; expireOn: Date }
interface SiteDoc extends SiteRecord { _id: string; secretHash: string }
interface LeadDoc extends SavedLead { _id: string; expireOn: Date }
interface PagesDoc { _id: string; pages: PlainPage[] }
interface ObjectDoc extends SiteObjectCopy { _id: string }
interface SaltDoc { _id: string; salt: string; expireOn: Date }

const NAMES = {
  sites: "sites", visits: "site_visits", leads: "visit_leads",
  pages: "site_pages", objects: "site_objects", salts: "visit_salts",
} as const;
const KEEP_LEAD_MS = 365 * 86_400_000;
const KEEP_SALT_MS = 2 * 86_400_000;

let indexesReady: Promise<unknown> | null = null;

/** Once per process. A failed try is tried again on the next call. */
function createIndexes(db: Db): void {
  if (indexesReady) return;
  const expires = { expireAfterSeconds: 0 };
  indexesReady = Promise.all([
    db.collection(NAMES.visits).createIndex({ expireOn: 1 }, expires),
    db.collection(NAMES.visits).createIndex({ accountId: 1, startedAt: -1 }),
    db.collection(NAMES.visits).createIndex({ siteId: 1, visitor: 1 }),
    db.collection(NAMES.leads).createIndex({ expireOn: 1 }, expires),
    db.collection(NAMES.leads).createIndex({ accountId: 1 }),
    db.collection(NAMES.sites).createIndex({ siteId: 1 }),
    db.collection(NAMES.sites).createIndex({ accountId: 1 }),
    db.collection(NAMES.salts).createIndex({ expireOn: 1 }, expires),
  ]).catch(() => (indexesReady = null));
}

export class MongoVisitorStore implements VisitorStore {
  readonly name = "mongo";
  private readonly db: Db;
  constructor(db: Db) {
    this.db = db;
    createIndexes(db);
  }

  private get visits() {
    return this.db.collection<VisitDoc>(NAMES.visits);
  }
  private get sites() {
    return this.db.collection<SiteDoc>(NAMES.sites);
  }
  private get leads() {
    return this.db.collection<LeadDoc>(NAMES.leads);
  }
  private async findVisits(filter: Filter<VisitDoc>): Promise<Visit[]> {
    return (await this.visits.find(filter).toArray()).map(visitIn);
  }

  async addSite(site: SiteRecord, secretHash: string) {
    await this.sites.insertOne({ ...site, _id: site.siteId, secretHash });
  }
  async getSite(siteId: string) {
    const doc = await this.sites.findOne({ _id: siteId }, { projection: { siteId: 1, accountId: 1, hosts: 1 } });
    return doc ? plainSite(doc) : null;
  }
  async getSecretHash(siteId: string) {
    const doc = await this.sites.findOne({ _id: siteId }, { projection: { secretHash: 1 } });
    return doc?.secretHash ?? null;
  }
  async listSites(accountId: string) {
    const docs = await this.sites.find({ accountId }).sort({ createdAt: 1 }).toArray();
    return docs.map((doc): SiteRecord => ({ ...plainSite(doc), createdAt: doc.createdAt, dropped: doc.dropped ?? {} }));
  }
  async lastHits(accountId: string) {
    const rows = await this.visits
      .aggregate<{ _id: string; lastAt: number }>([{ $match: { accountId } }, { $group: { _id: "$siteId", lastAt: { $max: "$lastAt" } } }])
      .toArray();
    return Object.fromEntries(rows.map((row) => [row._id, row.lastAt]));
  }
  async countDrop(siteId: string, day: string, why: DropReason) {
    await this.db.collection(NAMES.sites).updateOne({ siteId }, { $inc: { [`dropped.${day}.${why}`]: 1 } });
  }

  async readVisit(siteId: string, visit: string) {
    const doc = await this.visits.findOne({ _id: visitKey(siteId, visit) });
    return doc ? { visit: visitIn(doc), rev: doc.rev } : null;
  }
  async insertVisit(visit: Visit) {
    try {
      await this.visits.insertOne(visitDoc(visit, 1));
      return true;
    } catch (error) {
      if (isDuplicate(error)) return false;
      throw error;
    }
  }
  async replaceVisit(visit: Visit, rev: number) {
    const { _id, ...doc } = visitDoc(visit, rev + 1);
    const result = await this.visits.replaceOne({ _id, rev }, doc);
    return result.matchedCount === 1;
  }
  async visitsOf(siteId: string, visitor: string) {
    return this.findVisits({ siteId, visitor });
  }
  async listVisits(accountId: string, limit: number) {
    return (await this.visits.find({ accountId }).sort({ startedAt: -1 }).limit(limit).toArray()).map(visitIn);
  }
  async visitsBehind(accountId: string, leads: LeadRef[]) {
    const { leadIds, visitIds } = idsIn(leads);
    if (leads.length === 0) return [];
    const theirs = await this.findVisits({ accountId, $or: [{ leadId: { $in: leadIds } }, { visit: { $in: visitIds } }] });
    return this.findVisits({ accountId, visitor: { $in: theirs.map((v) => v.visitor) } });
  }
  async deleteVisitor(siteId: string, visitor: string) {
    await this.visits.deleteMany({ siteId, visitor, leadId: null });
  }

  async addLead(lead: SavedLead) {
    const _id = leadKey(lead.accountId, lead.leadId);
    try {
      await this.leads.insertOne({ ...lead, _id, expireOn: new Date(lead.createdAt + KEEP_LEAD_MS) });
      return lead;
    } catch (error) {
      const first = isDuplicate(error) ? await this.leads.findOne({ _id }) : null;
      if (!first) throw error;
      return { ...plainLead(first), siteId: first.siteId, reported: first.reported };
    }
  }
  async markReported(accountId: string, leadId: string) {
    await this.leads.updateOne({ _id: leadKey(accountId, leadId) }, { $set: { reported: true } });
  }
  async listLeads(accountId: string) {
    return (await this.leads.find({ accountId }).toArray()).map(plainLead);
  }
  /** From the chatbot's own collections, which this file only reads and deletes from. */
  async listChatContacts(accountId: string) {
    const [leads, conversations] = await Promise.all([
      this.db.collection(COLLECTIONS.leads)
        .find({ accountId }, { projection: { leadId: 1, conversationId: 1, name: 1, contact: 1, leadType: 1, createdAt: 1 } })
        .toArray(),
      this.db.collection<{ _id: string }>(COLLECTIONS.conversations)
        .find({ accountId, "state.facts.contact": { $exists: true } }, { projection: { "state.facts": 1, createdAt: 1 } })
        .toArray(),
    ]);
    const fromLeads = leads.map((doc) => chatContact(doc, textOr(doc.leadId, null), textOr(doc.conversationId, null)));
    const fromChats = (conversations as unknown as { _id: string; createdAt?: unknown; state?: { facts?: Record<string, unknown> } }[])
      .map((doc) => chatContact({ ...doc.state?.facts, createdAt: doc.createdAt }, null, doc._id));
    return [...fromLeads, ...fromChats];
  }
  async deletePerson(accountId: string, { visitIds, leadIds, conversationIds }: PersonIds) {
    await Promise.all([
      this.visits.deleteMany({ accountId, visit: { $in: visitIds } }),
      this.leads.deleteMany({ accountId, leadId: { $in: leadIds } }),
      this.db.collection(COLLECTIONS.leads).deleteMany({ accountId, leadId: { $in: leadIds } }),
      this.db.collection<{ _id: string; accountId: string }>(COLLECTIONS.conversations).deleteMany({ accountId, _id: { $in: conversationIds } }),
      // The chat's events hold the questions they typed.
      this.db.collection(COLLECTIONS.events).deleteMany({ accountId, conversationId: { $in: conversationIds } }),
    ]);
  }

  async getPages(accountId: string) {
    return (await this.db.collection<PagesDoc>(NAMES.pages).findOne({ _id: accountId }))?.pages ?? [];
  }
  async setPages(accountId: string, pages: PlainPage[]) {
    await this.db.collection<PagesDoc>(NAMES.pages).updateOne({ _id: accountId }, { $set: { pages } }, { upsert: true });
  }
  async getObjectCopy(accountId: string) {
    const doc = await this.db.collection<ObjectDoc>(NAMES.objects).findOne({ _id: accountId });
    return doc ? { object: doc.object, fetchedAt: doc.fetchedAt } : null;
  }
  async setObjectCopy(accountId: string, copy: SiteObjectCopy) {
    await this.db.collection<ObjectDoc>(NAMES.objects).updateOne({ _id: accountId }, { $set: copy }, { upsert: true });
  }
  async dailySalt(day: string, fresh: string) {
    const expireOn = new Date(Date.parse(day) + KEEP_SALT_MS);
    const doc = await this.db.collection<SaltDoc>(NAMES.salts)
      .findOneAndUpdate({ _id: day }, { $setOnInsert: { salt: fresh, expireOn } }, { upsert: true, returnDocument: "after" });
    return doc?.salt ?? fresh;
  }
}

function visitDoc(visit: Visit, rev: number): VisitDoc {
  return { ...visit, _id: visitKey(visit.siteId, visit.visit), rev, expireOn: new Date(visit.expiresAt) };
}

function visitIn(doc: VisitDoc): Visit {
  const { _id, rev, expireOn, ...visit } = doc;
  void _id; void rev; void expireOn;
  return visit;
}

function isDuplicate(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 11000;
}

function textOr<T>(value: unknown, otherwise: T): string | T {
  return typeof value === "string" && value !== "" ? value : otherwise;
}

function chatContact(from: Record<string, unknown>, leadId: string | null, conversationId: string | null): ChatContact {
  const at = new Date(from.createdAt as string | number | Date).getTime();
  return {
    leadId, conversationId,
    name: textOr(from.name, ""), contact: textOr(from.contact, ""),
    leadType: from.leadType === "booking" ? "booking" : "nurture",
    createdAt: Number.isFinite(at) ? at : 0,
  };
}
