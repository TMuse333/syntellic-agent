/**
 * THE REAL THINGS behind the visitor routes and page: the database, the rate
 * limiter, notify and the strategy app. Made once per server.
 */
import { after } from "next/server";
import { getDb, isMongoConfigured } from "../db/mongodb";
import { COLLECTIONS } from "../db/schemas";
import { sendNotification } from "../notify/client";
import { checkLimits, clientIp } from "../security/rateLimit";
import { connectionCoder } from "./connection";
import type { VisitDeps } from "./http";
import { itemRefs, postRefs } from "./items";
import type { LibraryDoc } from "./items";
import type { ChatEvent, ItemRef, PostRef, Visit } from "./journey";
import type { SiteObject } from "./entropy";
import { siteObjectReader } from "./site-object";
import type { SiteObjectRead } from "./site-object";
import { MemoryVisitorStore, MongoVisitorStore } from "./store";
import type { VisitorStore } from "./store";

let memoryStore: MemoryVisitorStore | null = null;
let mongoStore: MongoVisitorStore | null = null;

/** Memory only without MONGODB_URI, so the script can be tried in local dev. */
export async function visitorStore(): Promise<VisitorStore> {
  if (!isMongoConfigured()) return (memoryStore ??= new MemoryVisitorStore());
  return (mongoStore ??= new MongoVisitorStore(await getDb()));
}

/** Keeps an answer for a minute. Nothing found isn't kept, so a new site works at once. */
function remembered<T>(load: (key: string) => Promise<T | null>, keepMs = 60_000): (key: string) => Promise<T | null> {
  const known = new Map<string, { value: T; until: number }>();
  return async (key) => {
    const found = known.get(key);
    if (found && found.until > Date.now()) return found.value;
    const value = await load(key);
    if (value !== null) known.set(key, { value, until: Date.now() + keepMs });
    return value;
  };
}

/** Every hit asks which site it is, so that one answer is remembered. */
const siteById = remembered(async (siteId) => (await visitorStore()).getSite(siteId));
const connectionCode = connectionCoder(async (day, fresh) => (await visitorStore()).dailySalt(day, fresh));
const postsOf = remembered<PostRef[]>(async (accountId) => postRefs(await libraryDocs(accountId, "post")));

export async function visitDeps(): Promise<VisitDeps> {
  return {
    store: await visitorStore(),
    site: siteById,
    now: Date.now,
    connection: (headers) => connectionCode(clientIp(headers), Date.now()),
    allow: async (limits) => (await checkLimits(limits)).ok,
    posts: async (accountId) => (await postsOf(accountId)) ?? [],
    notify: sendNotification,
    later: (work) => after(work),
  };
}

// ── what the page reads ──

let readObject: ((accountId: string) => Promise<SiteObjectRead>) | null = null;

export async function siteObjectFor(accountId: string): Promise<SiteObjectRead> {
  const { STRATEGY_APP_URL, STRATEGY_READ_KEY } = process.env;
  readObject ??= siteObjectReader({ store: await visitorStore(), env: { STRATEGY_APP_URL, STRATEGY_READ_KEY }, fetch, now: Date.now });
  return readObject(accountId);
}

async function libraryDocs(accountId: string, kind?: "post"): Promise<LibraryDoc[]> {
  if (!isMongoConfigured()) return [];
  const db = await getDb();
  const fields = { _id: 0, sourceId: 1, kind: 1, title: 1, post: 1, topicId: 1, topicTitle: 1, url: 1, gated: 1 };
  const ofKind = kind ? { kind: { $in: [kind, null] } } : {}; // posts saved before there were kinds have none
  return db.collection(COLLECTIONS.content).find({ accountId, isPublic: true, ...ofKind }).project<LibraryDoc>(fields).toArray();
}

/** The public library and the plain pages, each with its subject and situation. */
export async function itemsFor(accountId: string, site: SiteObject | null): Promise<ItemRef[]> {
  const [docs, pages, topics] = await Promise.all([
    libraryDocs(accountId),
    (await visitorStore()).getPages(accountId),
    isMongoConfigured()
      ? (await getDb()).collection(COLLECTIONS.topics).find({ accountId }).project<{ sourceId: string; topic: string }>({ _id: 0, sourceId: 1, topic: 1 }).toArray()
      : [],
  ]);
  return itemRefs({ docs, pages, site, topics: new Map(topics.map((topic) => [topic.sourceId, topic.topic])) });
}

/**
 * THE CHAT LINK GOES HERE (Part B): the events of the conversations these visits
 * hold, as ChatEvent. No visit holds a conversation yet, so there are none.
 */
export async function chatEventsFor(visits: Visit[]): Promise<ChatEvent[]> {
  void visits;
  return [];
}
