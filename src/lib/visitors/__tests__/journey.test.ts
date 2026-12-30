import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { pageHit } from "../client";
import type { LinkTag } from "../client";
import {
  acceptHit, applyHit, forgetList, itemFor, leadFields, linkLead, personKey, postLink, readEntry,
  visitRecord, visitorStats,
} from "../journey";
import type {
  ChatEvent, Entry, Hit, HitType, ItemRef, LeadRef, PageView, PostRef, Site, Tap, Visit, VisitRecord,
  VisitorStats,
} from "../journey";
import type { EntropyObject, LineStatus, ObjectLine } from "../entropy";

// ── helpers (made-up data only) ──

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Mon Jan 4, 2027, 7:12:00 PM in Halifax (UTC−4) */
const T0 = Date.UTC(2027, 0, 4, 23, 12, 0);

const POST_A = "7c1e4b0a9d2f4e6f8a3b5c7d9e1f2a4b";
const POST_A_DASHED = "7c1e4b0a-9d2f-4e6f-8a3b-5c7d9e1f2a4b";
const POST_B = "2b8f6d4c1a3e5f7092b4d6e8f0a1c3e5";
const NOT_A_POST = "0123456789abcdef0123456789abcdef";
const NOT_A_POST_DASHED = "01234567-89ab-cdef-0123-456789abcdef";

const TITLE_A = "Is winter a bad time to sell?";
const TITLE_B = "Three fixes that pay off before you list";
const POSTS: PostRef[] = [{ postId: POST_A, title: TITLE_A }, { postId: POST_B, title: TITLE_B }];

const SITE: Site = { siteId: "st_sample", accountId: "sample-realty", hosts: ["example.com"] };
const ORIGIN = "https://example.com";
const VISITOR = "v_aaaaaaaaaaaaaaaa1111";
const VISIT = "s_bbbbbbbbbbbbbbbb2222";
const COMPUTER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1";

const UNKNOWN: Entry = { kind: "unknown", postId: null, postTitle: null, place: null, source: null };

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

// what a browser sends
const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  siteId: SITE.siteId, visitor: VISITOR, visit: VISIT, type: "page", path: "/selling", title: "Selling",
  link: null, from: null, ...over,
});
const context = (over: Partial<{ site: Site | null; origin: string | null; userAgent: string }> = {}) => ({
  site: SITE as Site | null, origin: ORIGIN as string | null, userAgent: COMPUTER, ...over,
});
function accepted(over: Record<string, unknown> = {}, userAgent: string = COMPUTER): Hit {
  const result = acceptHit(raw(over), context({ userAgent }));
  if (!result.ok) assert.fail(`expected this hit to be accepted, got "${result.why}"`);
  return result.hit;
}
const refused = (why: "unknown site" | "wrong origin" | "bot" | "bad shape") => ({ ok: false as const, why });

const entryOf = (over: Partial<{ path: string; link: LinkTag | null; from: string | null; posts: PostRef[]; hosts: string[] }>) =>
  readEntry({ path: "/", link: null, from: null, posts: POSTS, hosts: ["example.com"], ...over });

const hit = (over: Partial<Hit> = {}): Hit => ({
  siteId: SITE.siteId, visitor: VISITOR, visit: VISIT, type: "page", path: "/selling", title: "Selling",
  link: null, from: null, seconds: null, tap: null, ref: null, device: "computer", ...over,
});
const page = (path: string, at: number, seconds = 0, title = `Title of ${path}`): PageView => ({ path, title, at, seconds });

const visit = (over: Partial<Visit> = {}): Visit => {
  const startedAt = over.startedAt ?? T0;
  return {
    visit: VISIT, visitor: VISITOR, siteId: SITE.siteId, accountId: SITE.accountId, startedAt, lastAt: startedAt,
    device: "computer", entry: UNKNOWN, landing: { path: "/", link: null, from: null }, pages: [], morePages: 0,
    taps: [], formSentAt: null, conversationIds: [], leadId: null, expiresAt: startedAt + 90 * DAY, ...over,
  };
};
const apply = (before: Visit | null, h: Hit, now: number): Visit => applyHit(before, h, { now, site: SITE, posts: POSTS });

const lead = (over: Partial<LeadRef> = {}): LeadRef => ({
  leadId: "lead-1", accountId: SITE.accountId, visitId: VISIT, name: "Pat Sample", contact: "pat@example.com",
  leadType: "booking", createdAt: T0, ...over,
});

const item = (over: Partial<ItemRef> & { id: string }): ItemRef => ({
  title: `Title of ${over.id}`, subject: null, path: null, situationId: null, gated: false, kind: "page", ...over,
});
const ITEM_A = item({ id: POST_A, kind: "post", title: TITLE_A, subject: "Timing the sale" });
const ITEM_B = item({ id: POST_B, kind: "post", title: TITLE_B, subject: "Preparing to sell" });
const ITEM_SELLING = item({ id: "pg_selling", kind: "page", title: "Selling", subject: "Preparing to sell", path: "/selling" });
const ITEMS: ItemRef[] = [ITEM_A, ITEM_B, ITEM_SELLING];

const said = (event: ChatEvent["event"], at: number, over: Partial<ChatEvent> = {}): ChatEvent => ({
  conversationId: "chat-1", at, event, itemId: null, subject: null, situationId: null, question: null, ...over,
});

// a finished record, with its totals added up from its pages
type RecordPage = VisitRecord["pages"][number];
type Chat = NonNullable<VisitRecord["chat"]>;
type Shown = Chat["shown"][number];
const seen = (path: string, at: number, seconds: number, subject: string | null = null, title = `Title of ${path}`): RecordPage =>
  ({ at, path, title, seconds, itemId: subject === null ? null : `item of ${path}`, subject });
const record = (over: Partial<VisitRecord> = {}): VisitRecord => {
  const startedAt = over.startedAt ?? T0;
  const pages = over.pages ?? [seen("/", startedAt, 10)];
  const names = [...new Set(pages.flatMap((p) => (p.subject === null ? [] : [p.subject])))];
  const subjects = names
    .map((subject) => {
      const on = pages.filter((p) => p.subject === subject);
      return { subject, views: on.length, seconds: on.reduce((sum, p) => sum + p.seconds, 0) };
    })
    .sort((a, b) => b.seconds - a.seconds || b.views - a.views || (a.subject < b.subject ? -1 : 1));
  return {
    visit: `s_${over.visitor ?? "v_one"}_${startedAt}`, visitor: "v_one", startedAt, lastAt: startedAt + MINUTE, device: "computer", entry: UNKNOWN,
    landing: pages.length > 0 ? pages[0]!.path : "/", leadId: null, pages, morePages: 0,
    seconds: pages.reduce((sum, p) => sum + p.seconds, 0), subjects, taps: [], formSentAt: null, chat: null, ...over,
  };
};
const chat = (over: Partial<Chat> = {}): Chat => ({
  conversations: 1, subjects: [], situations: [], unanswered: [], offers: 0, shown: [], result: null, ...over,
});
const showed = (itemId: string, title: string, at: number, openedAt: number | null, subject: string | null = null): Shown =>
  ({ at, itemId, title, subject, openedAt });

const WEEK = { from: T0 - DAY, to: T0 + 6 * DAY };
const statsOf = (records: VisitRecord[], range = WEEK): VisitorStats => visitorStats(records, range);
const from = (kind: Entry["kind"], source: string | null, over: Partial<Entry> = {}): Entry =>
  ({ ...UNKNOWN, kind, source, ...over });

// ── acceptHit ──

describe("acceptHit: which hits get in", () => {
  it("12 · a site we don't know is turned away first, whatever else is wrong", () => {
    assert.deepEqual(acceptHit(raw(), context({ site: null })), refused("unknown site"));
    assert.deepEqual(acceptHit(null, context({ site: null, origin: null, userAgent: "" })), refused("unknown site"));
  });

  it("12 · a hit from somewhere else is turned away before the bot and shape checks", () => {
    assert.deepEqual(acceptHit(null, context({ origin: "https://other.example.org", userAgent: "" })), refused("wrong origin"));
  });

  it("12 · a bot is turned away before its shape is looked at", () => {
    assert.deepEqual(acceptHit(null, context({ userAgent: "" })), refused("bot"));
  });

  it("12 · a missing or unreadable origin is the wrong origin", () => {
    for (const origin of [null, "", "null", "not an address"]) {
      assert.deepEqual(acceptHit(raw(), context({ origin })), refused("wrong origin"));
    }
  });

  it("12 · a different site, a subdomain not on the list, and a look-alike are the wrong origin", () => {
    for (const origin of [
      "https://example.org", "https://blog.example.com", "https://example.com.evil.example.net", "https://notexample.com",
    ]) {
      assert.deepEqual(acceptHit(raw(), context({ origin })), refused("wrong origin"));
    }
  });

  it("12 · www. on either side, and capital letters, make no difference to the origin", () => {
    const withHosts = (hosts: string[]): Site => ({ ...SITE, hosts });
    assert.equal(acceptHit(raw(), context({ origin: "https://www.example.com" })).ok, true);
    assert.equal(acceptHit(raw(), context({ site: withHosts(["www.example.com"]), origin: "https://example.com" })).ok, true);
    assert.equal(acceptHit(raw(), context({ origin: "https://EXAMPLE.com" })).ok, true);
    assert.equal(acceptHit(raw(), context({ site: withHosts(["Example.COM"]) })).ok, true);
  });

  it("12 · any of the site's domains will do", () => {
    const site: Site = { ...SITE, hosts: ["example.com", "example.org"] };
    assert.equal(acceptHit(raw(), context({ site, origin: "https://example.org" })).ok, true);
  });

  it("12 · bots, crawlers, spiders, headless browsers and link previews are turned away, in any case", () => {
    for (const userAgent of [
      "", "Samplebot/2.1", "SAMPLEBOT/2.1", "SampleCrawler/1.0", "Samplespider/1.0", "HeadlessChrome/130.0", "Sample-LinkPreview/1.0",
    ]) {
      assert.deepEqual(acceptHit(raw(), context({ userAgent })), refused("bot"), userAgent);
    }
  });

  it("13 · something that isn't a plain object is refused", () => {
    for (const bad of [null, undefined, "page", 7, true, [], Object.assign([], raw())]) {
      assert.deepEqual(acceptHit(bad, context()), refused("bad shape"));
    }
  });

  it("13 · visitor and visit ids of 16 to 32 letters and digits are accepted", () => {
    for (const length of [16, 32]) {
      const id = "a1".repeat(length / 2);
      assert.equal(acceptHit(raw({ visitor: `v_${id}`, visit: `s_${id}` }), context()).ok, true);
    }
  });

  it("13 · a visitor id that is too short, too long, wrongly written or missing is refused", () => {
    for (const visitor of [
      `v_${"a".repeat(15)}`, `v_${"a".repeat(33)}`, `v_${"A".repeat(16)}`, `v_${"a".repeat(15)}-`, `s_${"a".repeat(16)}`, "", 7, null, undefined,
    ]) {
      assert.deepEqual(acceptHit(raw({ visitor }), context()), refused("bad shape"));
    }
  });

  it("13 · a visit id that is too short, too long, wrongly written or missing is refused", () => {
    for (const id of [
      `s_${"a".repeat(15)}`, `s_${"a".repeat(33)}`, `s_${"A".repeat(16)}`, `s_${"a".repeat(15)}-`, `v_${"a".repeat(16)}`, "", 7, null, undefined,
    ]) {
      assert.deepEqual(acceptHit(raw({ visit: id }), context()), refused("bad shape"));
    }
  });

  it("13 · the four kinds of hit are accepted and any other kind is refused", () => {
    const types: HitType[] = ["page", "leave", "tap", "form_sent"];
    for (const type of types) assert.equal(accepted({ type, tap: "call" }).type, type);
    for (const type of ["scroll", "", 7, null, undefined]) {
      assert.deepEqual(acceptHit(raw({ type }), context()), refused("bad shape"));
    }
  });

  it("13 · a path must be text that starts with exactly one slash", () => {
    assert.equal(accepted({ path: "/" }).path, "/");
    for (const path of ["selling", "", "//example.org/selling", "https://example.com/selling", 7, null, undefined]) {
      assert.deepEqual(acceptHit(raw({ path }), context()), refused("bad shape"));
    }
  });

  it("13 · every known tap is accepted, and a tap that is unknown or missing is refused", () => {
    const taps: Tap[] = ["call", "email", "booking", "chat_open", "step", "guide"];
    for (const tap of taps) assert.equal(accepted({ type: "tap", tap, ref: "sample-1" }).tap, tap);
    for (const tap of ["share", "", null, undefined]) {
      assert.deepEqual(acceptHit(raw({ type: "tap", tap, ref: "sample-1" }), context()), refused("bad shape"));
    }
  });

  it("13 · a step tap must say which step, and other taps needn't say anything", () => {
    for (const ref of ["", 7, null, undefined]) {
      assert.deepEqual(acceptHit(raw({ type: "tap", tap: "step", ref }), context()), refused("bad shape"));
    }
    assert.equal(acceptHit(raw({ type: "tap", tap: "call" }), context()).ok, true);
    assert.equal(acceptHit(raw({ type: "tap", tap: "guide" }), context()).ok, true);
  });

  it("14 · only the known fields are kept: a sent account, time or anything else is dropped", () => {
    const sent = raw({
      siteId: "st_someone_else", accountId: "someone-else", at: 1, now: 1, startedAt: 1, email: "pat@example.com",
      link: { source: "instagram", medium: "bio", name: "Pat" }, from: "l.instagram.com",
    });
    assert.deepEqual(acceptHit(sent, context()), {
      ok: true,
      hit: {
        siteId: SITE.siteId, visitor: VISITOR, visit: VISIT, type: "page", path: "/selling", title: "Selling",
        link: { source: "instagram", medium: "bio" }, from: "l.instagram.com", seconds: null, tap: null, ref: null,
        device: "computer",
      },
    });
  });

  it("15 · anything after ? or # is cut off the path", () => {
    assert.equal(accepted({ path: "/selling?email=pat" }).path, "/selling");
    assert.equal(accepted({ path: "/selling#top" }).path, "/selling");
    assert.equal(accepted({ path: "/selling#top?x=1" }).path, "/selling");
    assert.equal(accepted({ path: `/selling?${"x".repeat(300)}` }).path, "/selling");
  });

  it("15 · a path of 200 characters is kept whole and a longer one is cut to 200", () => {
    const longest = `/${"a".repeat(199)}`;
    assert.equal(accepted({ path: longest }).path, longest);
    assert.equal(accepted({ path: `${longest}b` }).path, longest);
  });

  it("15 · a private part of the path is removed before the path is cut, so half a phone number never stays", () => {
    const start = `/${"a".repeat(189)}/`; // 191 characters, so a cut at 200 would fall inside the number
    assert.equal(accepted({ path: `${start}9025550142/next` }).path, `${start}[removed]`);
  });

  it("15 · a title of 120 characters is kept whole and a longer one is cut to 120", () => {
    const longest = "t".repeat(120);
    assert.equal(accepted({ title: longest }).title, longest);
    assert.equal(accepted({ title: `${longest}u` }).title, longest);
  });

  it("15 · a title that is missing or isn't text is empty", () => {
    for (const title of [undefined, null, 7, true, {}, ["Selling"]]) assert.equal(accepted({ title }).title, "");
  });

  it("15 · the site they came from is kept in lower case without www, and is nothing when it isn't text", () => {
    assert.equal(accepted({ from: "WWW.Instagram.com" }).from, "instagram.com");
    assert.equal(accepted({ from: "L.Facebook.com" }).from, "l.facebook.com");
    for (const from of [undefined, null, 7, true, {}, ["google.com"]]) assert.equal(accepted({ from }).from, null);
  });

  it("15 · each link label, and the site they came from, is kept to 100 characters", () => {
    const longest = "k".repeat(100);
    const labels = (value: string) => ({ source: value, medium: value, campaign: value, content: value });
    assert.deepEqual(accepted({ link: labels(longest), from: longest }).link, labels(longest));
    assert.deepEqual(accepted({ link: labels(`${longest}z`) }).link, labels(longest));
    assert.equal(accepted({ from: longest }).from, longest);
    assert.equal(accepted({ from: `${longest}z` }).from, longest);
  });

  it("15 · labels that aren't text are left out, and a link with none left is no link", () => {
    assert.deepEqual(accepted({ link: { source: "facebook", medium: 7 } }).link, { source: "facebook" });
    for (const link of [undefined, null, "facebook", 7, {}, { source: 7 }, { source: "" }, { other: "facebook" }]) {
      assert.equal(accepted({ link }).link, null);
    }
  });

  it("15 · a label that holds an @ or is only spaces is left out, and a link with none left is no link", () => {
    assert.deepEqual(accepted({ link: { source: "facebook", medium: "  ", campaign: "pat@example.com" } }).link, { source: "facebook" });
    for (const link of [{ content: "pat@example.com" }, { source: " " }, { source: "   ", medium: "pat@example.com" }]) {
      assert.equal(accepted({ link }).link, null);
    }
  });

  it("16 · a part of the path that holds an email is removed, and the rest stays", () => {
    assert.equal(accepted({ path: "/thanks/pat@example.com/next" }).path, "/thanks/[removed]/next");
    assert.equal(accepted({ path: "/thanks/pat%40example.com" }).path, "/thanks/[removed]");
  });

  it("16 · a phone number in the path is removed however it is written", () => {
    for (const number of [
      "9025550142", "902-555-0142", "902.555.0142", "(902)555-0142", "+1 902 555 0142", "902%20555%200142", "%2B1%20%28902%29%20555%2D0142",
    ]) {
      assert.equal(accepted({ path: `/call/${number}/now` }).path, "/call/[removed]/now", number);
    }
  });

  it("16 · 10 digits in a row are removed with the rest of that part, and a 9-digit listing number is kept", () => {
    assert.equal(accepted({ path: "/listing/1234567890" }).path, "/listing/[removed]");
    assert.equal(accepted({ path: "/listing/home1234567890x" }).path, "/listing/[removed]");
    assert.equal(accepted({ path: "/listing/123456789" }).path, "/listing/123456789");
    assert.equal(accepted({ path: "/listing/home-123456789" }).path, "/listing/home-123456789");
  });

  it("16 · 10 digits that aren't in a row, or are split by slashes, are kept", () => {
    for (const path of ["/listing/12345a67890", "/listing/12345/67890", "/blog/2027/01/04/1230"]) assert.equal(accepted({ path }).path, path);
  });

  it("16 · dates written year-month-day don't count as digits, but a phone number beside one still does", () => {
    for (const path of ["/blog/2027-01-04", "/open-house-2027-01-04-1230", "/calendar/2027-01-04-2027-01-10"]) {
      assert.equal(accepted({ path }).path, path);
    }
    assert.equal(accepted({ path: "/visits/2027-01-04-902-555-0142" }).path, "/visits/[removed]");
  });

  it("16 · a part that can't be decoded is checked as it is", () => {
    assert.equal(accepted({ path: "/thanks/pat%40example.com%zz" }).path, "/thanks/[removed]");
    assert.equal(accepted({ path: "/call/9025550142%zz" }).path, "/call/[removed]");
    assert.equal(accepted({ path: "/sale/save-10%zz" }).path, "/sale/save-10%zz");
  });

  it("16 · a part that is kept stays written the way it was sent", () => {
    assert.equal(accepted({ path: "/open%20house/next" }).path, "/open%20house/next");
  });

  it("16 · a post's 32-digit id is kept, with or without dashes, even with many digits in a row", () => {
    assert.equal(accepted({ path: `/p/${NOT_A_POST}` }).path, `/p/${NOT_A_POST}`);
    assert.equal(accepted({ path: `/p/${NOT_A_POST_DASHED}` }).path, `/p/${NOT_A_POST_DASHED}`);
  });

  it("16 · an id one digit too long isn't a post id, so its long number is removed", () => {
    assert.equal(accepted({ path: `/p/${NOT_A_POST}0` }).path, "/p/[removed]");
  });

  it("17 · time on a page is kept from 0 to 1,800 seconds, and anything longer is cut to 1,800", () => {
    const cases: [number, number][] = [[0, 0], [1, 1], [48, 48], [1_799, 1_799], [1_800, 1_800], [1_801, 1_800], [90_000, 1_800]];
    for (const [sent, kept] of cases) assert.equal(accepted({ type: "leave", seconds: sent }).seconds, kept);
  });

  it("17 · part-seconds are rounded down", () => {
    const cases: [number, number][] = [[0.9, 0], [12.4, 12], [12.6, 12], [47.999, 47], [1_800.5, 1_800]];
    for (const [sent, kept] of cases) assert.equal(accepted({ type: "leave", seconds: sent }).seconds, kept);
  });

  it("17 · a time that is negative, missing, or not a real number (a number sent as text too) counts as 0", () => {
    for (const seconds of [-1, -500, NaN, Infinity, "soon", "40", null, undefined, {}]) {
      assert.equal(accepted({ type: "leave", seconds }).seconds, 0);
    }
  });

  it("17 · only a leave has seconds", () => {
    for (const type of ["page", "tap", "form_sent"]) {
      assert.equal(accepted({ type, tap: "call", seconds: 40 }).seconds, null);
    }
  });

  it("17 · only a tap has a tap, and nothing else carries a step or guide id", () => {
    for (const type of ["page", "leave", "form_sent"]) {
      const kept = accepted({ type, tap: "step", ref: "sample-1" });
      assert.equal(kept.tap, null);
      assert.equal(kept.ref, null);
    }
  });

  it("17 · step and guide taps keep which one it was, and other taps don't", () => {
    for (const tap of ["step", "guide"]) assert.equal(accepted({ type: "tap", tap, ref: "sample-1" }).ref, "sample-1");
    for (const tap of ["call", "email", "booking", "chat_open"]) {
      assert.equal(accepted({ type: "tap", tap, ref: "sample-1" }).ref, null);
    }
    assert.equal(accepted({ type: "tap", tap: "guide" }).ref, null);
  });

  it("17 · a step or guide id of 40 characters is kept whole and a longer one is cut to 40", () => {
    const longest = "r".repeat(40);
    for (const tap of ["step", "guide"]) {
      assert.equal(accepted({ type: "tap", tap, ref: longest }).ref, longest);
      assert.equal(accepted({ type: "tap", tap, ref: `${longest}q` }).ref, longest);
    }
  });

  it("18 · phones are recognised in any case, and everything else is a computer", () => {
    for (const userAgent of [PHONE, "Sample Mobi", "SAMPLE MOBILE", "Sample (iphone)", "Sample (IPHONE)", "Sample Android 15", "sample android"]) {
      assert.equal(accepted({}, userAgent).device, "phone", userAgent);
    }
    assert.equal(accepted({}, COMPUTER).device, "computer");
    assert.equal(accepted({}, "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15").device, "computer");
  });
});

// ── readEntry ──

describe("readEntry: how they came in", () => {
  it("19 · dashes and capital letters in a post's id make no difference, in the label or the path", () => {
    const expected: Entry = { kind: "post_link", postId: POST_A, postTitle: TITLE_A, place: null, source: null };
    for (const id of [POST_A, POST_A_DASHED, POST_A.toUpperCase(), POST_A_DASHED.toUpperCase()]) {
      assert.deepEqual(entryOf({ link: { content: id } }), expected);
      assert.deepEqual(entryOf({ path: `/p/${id}` }), expected);
    }
  });

  it("19 · the id comes back written the way our own list has it", () => {
    const written = POST_A_DASHED.toUpperCase();
    const posts: PostRef[] = [{ postId: written, title: TITLE_A }];
    assert.equal(entryOf({ link: { content: POST_A }, posts }).postId, written);
    assert.equal(entryOf({ path: `/p/${POST_A}`, posts }).postId, written);
  });

  it("20 · a link that names one of our posts gives that exact post, with its place and source", () => {
    assert.deepEqual(entryOf({ path: "/selling", link: { source: "facebook", medium: "post", content: POST_A }, from: "facebook.com" }), {
      kind: "post_link", postId: POST_A, postTitle: TITLE_A, place: "post", source: "facebook",
    });
  });

  it("20 · a link that names a post but no place or source leaves those empty", () => {
    assert.deepEqual(entryOf({ link: { content: POST_B } }), {
      kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: null, source: null,
    });
  });

  it("21 · landing on a post's own page gives that post", () => {
    assert.deepEqual(entryOf({ path: `/p/${POST_B}` }), {
      kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: null, source: null,
    });
    assert.deepEqual(entryOf({ path: `/p/${POST_B}`, link: { source: "email", medium: "email" } }), {
      kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: "email", source: "email",
    });
  });

  it("21 · when the link and the page name different posts, the link wins", () => {
    const entry = entryOf({ path: `/p/${POST_B}`, link: { content: POST_A } });
    assert.equal(entry.kind, "post_link");
    assert.equal(entry.postId, POST_A);
    assert.equal(entry.postTitle, TITLE_A);
  });

  it("21 · a slash at the end of a post's page makes no difference", () => {
    assert.deepEqual(entryOf({ path: `/p/${POST_B}/` }), {
      kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: null, source: null,
    });
  });

  it("22 · a link naming a post that isn't ours still leaves the page's own post to count", () => {
    assert.deepEqual(entryOf({ path: `/p/${POST_B}`, link: { source: "facebook", medium: "post", content: NOT_A_POST } }), {
      kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: "post", source: "facebook",
    });
  });

  it("22 · a link naming a post that isn't ours only tells us the place", () => {
    assert.deepEqual(entryOf({ link: { source: "facebook", medium: "post", content: NOT_A_POST } }), {
      kind: "tagged", postId: null, postTitle: null, place: "post", source: "facebook",
    });
  });

  it("22 · a page for a post that isn't ours is never credited to a post", () => {
    assert.deepEqual(entryOf({ path: `/p/${NOT_A_POST}`, from: "instagram.com" }), {
      kind: "referrer", postId: null, postTitle: null, place: null, source: "instagram",
    });
    assert.deepEqual(entryOf({ path: `/p/${NOT_A_POST}` }), UNKNOWN);
  });

  it("22 · a link whose only label is a post that isn't ours tells us nothing", () => {
    assert.deepEqual(entryOf({ link: { content: NOT_A_POST } }), UNKNOWN);
  });

  it("23 · a link with a place, a source or a campaign, but no post, gives just the place and source", () => {
    const tagged = (place: string | null, source: string | null): Entry =>
      ({ kind: "tagged", postId: null, postTitle: null, place, source });
    assert.deepEqual(entryOf({ link: { source: "instagram", medium: "bio" }, from: "l.instagram.com" }), tagged("bio", "instagram"));
    assert.deepEqual(entryOf({ link: { medium: "bio" } }), tagged("bio", null));
    assert.deepEqual(entryOf({ link: { source: "newsletter" } }), tagged(null, "newsletter"));
    assert.deepEqual(entryOf({ link: { campaign: "spring" } }), tagged(null, null));
  });

  it("24 · with no link, the site they came from is named", () => {
    const cases: [string, string][] = [
      ["instagram.com", "instagram"], ["l.instagram.com", "instagram"],
      ["facebook.com", "facebook"], ["l.facebook.com", "facebook"], ["m.facebook.com", "facebook"],
      ["fb.com", "facebook"], ["l.fb.com", "facebook"],
      ["google.com", "google"], ["google.ca", "google"], ["google.co.uk", "google"], ["google.com.au", "google"],
      ["bing.com", "bing.com"], ["duckduckgo.com", "duckduckgo.com"], ["blog.example.org", "blog.example.org"],
    ];
    for (const [host, source] of cases) {
      assert.deepEqual(entryOf({ from: host }), { kind: "referrer", postId: null, postTitle: null, place: null, source }, host);
    }
  });

  it("24 · only Google's search page counts as Google: its mail, news and other pages keep their own name", () => {
    for (const host of ["mail.google.com", "news.google.com", "docs.google.com", "maps.google.ca"]) {
      assert.deepEqual(entryOf({ from: host }), { kind: "referrer", postId: null, postTitle: null, place: null, source: host });
    }
  });

  it("24 · a look-alike of Instagram, Facebook or Google keeps its own name", () => {
    for (const host of [
      "notinstagram.com", "notfacebook.com", "notfb.com", "notgoogle.com",
      "instagram.com.example.org", "facebook.com.example.org", "google.com.example.org", "google.example.org", "google.example",
    ]) {
      assert.equal(entryOf({ from: host }).source, host);
    }
  });

  it("24 · www. and capital letters in the site they came from make no difference", () => {
    const cases: [string, string][] = [["www.instagram.com", "instagram"], ["WWW.Facebook.com", "facebook"], ["www.Google.ca", "google"]];
    for (const [host, source] of cases) assert.equal(entryOf({ from: host }).source, source, host);
  });

  it("24 · coming from the site itself counts as coming from nowhere, whatever the www. and capitals", () => {
    assert.deepEqual(entryOf({ from: "example.com" }), UNKNOWN);
    assert.deepEqual(entryOf({ from: "example.org", hosts: ["example.com", "example.org"] }), UNKNOWN);
    assert.deepEqual(entryOf({ from: "www.example.com" }), UNKNOWN);
    assert.deepEqual(entryOf({ from: "Example.com" }), UNKNOWN);
    assert.deepEqual(entryOf({ from: "example.com", hosts: ["WWW.Example.com"] }), UNKNOWN);
  });

  it("25 · when nothing came with them, everything is empty and the way in is unknown", () => {
    assert.deepEqual(entryOf({}), { kind: "unknown", postId: null, postTitle: null, place: null, source: null });
  });
});

// ── applyHit ──

describe("applyHit: a visit fills in hit by hit", () => {
  it("26 · the first page hit starts a visit with that page, where they came from, and 90 days to live", () => {
    const link: LinkTag = { source: "facebook", medium: "post", content: POST_A };
    const first = hit({ path: `/p/${POST_A}`, title: TITLE_A, link, from: "l.facebook.com", device: "phone" });
    assert.deepEqual(apply(null, first, T0), {
      visit: VISIT, visitor: VISITOR, siteId: SITE.siteId, accountId: SITE.accountId, startedAt: T0, lastAt: T0, device: "phone",
      entry: { kind: "post_link", postId: POST_A, postTitle: TITLE_A, place: "post", source: "facebook" },
      landing: { path: `/p/${POST_A}`, link, from: "l.facebook.com" },
      pages: [{ path: `/p/${POST_A}`, title: TITLE_A, at: T0, seconds: 0 }], morePages: 0, taps: [], formSentAt: null,
      conversationIds: [], leadId: null, expiresAt: T0 + 90 * DAY,
    });
  });

  it("26 · a visit is started by any kind of first hit, but only a page hit adds a page", () => {
    const firsts: Hit[] = [hit({ type: "leave", seconds: 20 }), hit({ type: "tap", tap: "call" }), hit({ type: "form_sent" })];
    for (const first of firsts) {
      const started = apply(null, first, T0);
      assert.deepEqual(started.pages, []);
      assert.equal(started.visit, VISIT);
      assert.equal(started.startedAt, T0);
      assert.equal(started.lastAt, T0);
      assert.equal(started.expiresAt, T0 + 90 * DAY);
      assert.deepEqual(started.landing, { path: "/selling", link: null, from: null });
      assert.deepEqual(started.entry, UNKNOWN);
    }
  });

  it("26 · a tap or a sent form that starts a visit is noted in it", () => {
    const tapped = apply(null, hit({ type: "tap", tap: "guide", ref: "sample-1" }), T0);
    assert.deepEqual(tapped.taps, [{ tap: "guide", at: T0, ref: "sample-1" }]);
    assert.equal(tapped.formSentAt, null);
    const sent = apply(null, hit({ type: "form_sent" }), T0);
    assert.equal(sent.formSentAt, T0);
    assert.deepEqual(sent.taps, []);
  });

  it("27 · the visit passed in is never changed, and a new one comes back", () => {
    const before = deepFreeze(visit({ pages: [page("/selling", T0)], taps: [{ tap: "call", at: T0, ref: null }] }));
    const copy = structuredClone(before);
    const hits: Hit[] = [
      hit({ path: "/about" }), hit({ type: "leave", seconds: 20 }), hit({ type: "tap", tap: "email" }), hit({ type: "form_sent" }),
    ];
    for (const h of hits) {
      assert.notEqual(apply(before, h, T0 + MINUTE), before);
      assert.deepEqual(before, copy);
    }
  });

  it("28 · each new page is added at the end with no time on it yet", () => {
    const after = apply(visit({ pages: [page("/", T0, 20)] }), hit(), T0 + MINUTE);
    assert.deepEqual(after.pages, [page("/", T0, 20), { path: "/selling", title: "Selling", at: T0 + MINUTE, seconds: 0 }]);
  });

  it("28 · the same page again exactly 2 seconds later is a double-fire and adds nothing", () => {
    const pages = [page("/selling", T0, 0)];
    assert.deepEqual(apply(visit({ pages }), hit(), T0 + 2_000).pages, pages);
  });

  it("28 · the same page again just over 2 seconds later is a second view", () => {
    const after = apply(visit({ pages: [page("/selling", T0, 0, "Selling")] }), hit(), T0 + 2_001);
    assert.deepEqual(after.pages, [page("/selling", T0, 0, "Selling"), page("/selling", T0 + 2_001, 0, "Selling")]);
  });

  it("28 · a different page right away, or going straight back to an earlier one, is added", () => {
    const quick = apply(visit({ pages: [page("/", T0)] }), hit(), T0 + 100);
    assert.deepEqual(quick.pages.map((p) => p.path), ["/", "/selling"]);
    const back = apply(visit({ pages: [page("/selling", T0), page("/", T0 + 500)] }), hit(), T0 + 1_000);
    assert.deepEqual(back.pages.map((p) => p.path), ["/selling", "/", "/selling"]);
  });

  it("29 · leaving a page adds its seconds to the newest view of that page", () => {
    const before = visit({ pages: [page("/selling", T0, 10), page("/", T0 + MINUTE, 5), page("/selling", T0 + 2 * MINUTE, 7), page("/about", T0 + 3 * MINUTE)] });
    const after = apply(before, hit({ type: "leave", seconds: 30 }), T0 + 4 * MINUTE);
    assert.deepEqual(after.pages.map((p) => p.seconds), [10, 5, 37, 0]);
  });

  it("29 · one view of a page never goes over 1,800 seconds", () => {
    const leaving = (already: number, seconds: number) =>
      apply(visit({ pages: [page("/selling", T0, already)] }), hit({ type: "leave", seconds }), T0 + HOUR).pages.map((p) => p.seconds);
    assert.deepEqual(leaving(1_790, 9), [1_799]);
    assert.deepEqual(leaving(1_790, 10), [1_800]);
    assert.deepEqual(leaving(1_790, 11), [1_800]);
  });

  it("29 · leaving a page we never saw them open changes no page", () => {
    const pages = [page("/", T0, 20)];
    assert.deepEqual(apply(visit({ pages }), hit({ type: "leave", path: "/about", seconds: 30 }), T0 + MINUTE).pages, pages);
  });

  it("30 · each tap is noted with its time and, when it has one, which step", () => {
    const one = apply(visit(), hit({ type: "tap", tap: "call" }), T0 + 1_000);
    const two = apply(one, hit({ type: "tap", tap: "step", ref: "sample-1" }), T0 + 2_000);
    assert.deepEqual(two.taps, [{ tap: "call", at: T0 + 1_000, ref: null }, { tap: "step", at: T0 + 2_000, ref: "sample-1" }]);
    assert.deepEqual(two.pages, []);
  });

  it("30 · a sent form is noted once, at the first time", () => {
    const one = apply(visit(), hit({ type: "form_sent" }), T0 + MINUTE);
    assert.equal(one.formSentAt, T0 + MINUTE);
    assert.equal(apply(one, hit({ type: "form_sent" }), T0 + 2 * MINUTE).formSentAt, T0 + MINUTE);
  });

  it("31 · the 100th page is kept, and pages after that are only counted", () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => page(`/page-${i + 1}`, T0 + i * 10_000));
    const hundred = apply(visit({ pages: many(99) }), hit(), T0 + HOUR);
    assert.equal(hundred.pages.length, 100);
    assert.equal(hundred.morePages, 0);
    const more = apply(hundred, hit({ path: "/about" }), T0 + HOUR + MINUTE);
    assert.deepEqual(more.pages, hundred.pages);
    assert.equal(more.morePages, 1);
    const evenMore = apply(more, hit({ path: "/contact" }), T0 + HOUR + 2 * MINUTE);
    assert.deepEqual(evenMore.pages, hundred.pages);
    assert.equal(evenMore.morePages, 2);
  });

  it("31 · the 100th page firing twice isn't counted as one more page", () => {
    const pages = Array.from({ length: 100 }, (_, i) => page(`/page-${i + 1}`, T0 + i * 10_000));
    const after = apply(visit({ pages }), hit({ path: "/page-100" }), T0 + 990_000 + 1_000);
    assert.deepEqual(after.pages, pages);
    assert.equal(after.morePages, 0);
  });

  it("31 · the 50th tap is kept, and taps after that are ignored", () => {
    const taps = Array.from({ length: 49 }, (_, i) => ({ tap: "call" as const, at: T0 + i * 1_000, ref: null }));
    const fifty = apply(visit({ taps }), hit({ type: "tap", tap: "email" }), T0 + HOUR);
    assert.equal(fifty.taps.length, 50);
    const more = apply(fifty, hit({ type: "tap", tap: "booking" }), T0 + HOUR + 1_000);
    assert.deepEqual(more.taps, fifty.taps);
  });

  const onLinksPage = (over: Partial<Visit> = {}): Visit => visit({
    landing: { path: "/links", link: { source: "instagram", medium: "bio" }, from: null },
    entry: { kind: "tagged", postId: null, postTitle: null, place: "bio", source: "instagram" },
    pages: [page("/links", T0)], ...over,
  });

  it("32 · tapping a post on the links page tells us, on their word, which post they saw", () => {
    assert.deepEqual(apply(onLinksPage(), hit({ path: `/p/${POST_A}` }), T0 + MINUTE).entry, {
      kind: "post_said", postId: POST_A, postTitle: TITLE_A, place: "bio", source: "instagram",
    });
  });

  it("32 · only the first post they tap on the links page counts", () => {
    const first = apply(onLinksPage(), hit({ path: `/p/${POST_A}` }), T0 + MINUTE);
    const second = apply(first, hit({ path: `/p/${POST_B}` }), T0 + 2 * MINUTE);
    assert.deepEqual(second.entry, first.entry);
    assert.equal(second.entry.postId, POST_A);
  });

  it("32 · a slash at the end of the links page or the post's page makes no difference", () => {
    const entry = from("referrer", "instagram");
    const before = onLinksPage({ landing: { path: "/links/", link: null, from: "l.instagram.com" }, entry, pages: [page("/links/", T0)] });
    assert.deepEqual(apply(before, hit({ path: `/p/${POST_A}/` }), T0 + MINUTE).entry, {
      kind: "post_said", postId: POST_A, postTitle: TITLE_A, place: null, source: "instagram",
    });
  });

  it("32 · a visit that started on any other page doesn't get a post this way", () => {
    const before = visit({ landing: { path: "/", link: null, from: null }, pages: [page("/", T0)] });
    assert.deepEqual(apply(before, hit({ path: `/p/${POST_A}` }), T0 + MINUTE).entry, UNKNOWN);
  });

  it("32 · a visit whose link already named the post keeps that post", () => {
    const entry: Entry = { kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: "post", source: "facebook" };
    assert.deepEqual(apply(onLinksPage({ entry }), hit({ path: `/p/${POST_A}` }), T0 + MINUTE).entry, entry);
  });

  it("32 · a post that isn't ours, a different page, or a hit that isn't a page view changes nothing", () => {
    const before = onLinksPage();
    const others: Hit[] = [
      hit({ path: `/p/${NOT_A_POST}` }), hit({ path: "/about" }), hit({ type: "leave", path: `/p/${POST_A}`, seconds: 5 }),
    ];
    for (const h of others) assert.deepEqual(apply(before, h, T0 + MINUTE).entry, before.entry);
  });

  it("33 · every kind of hit moves the visit's last time and gives it 90 more days", () => {
    const now = T0 + 10 * MINUTE;
    const hits: Hit[] = [hit({ path: "/about" }), hit({ type: "leave", seconds: 5 }), hit({ type: "tap", tap: "call" }), hit({ type: "form_sent" })];
    for (const h of hits) {
      const after = apply(visit({ pages: [page("/selling", T0)] }), h, now);
      assert.equal(after.lastAt, now);
      assert.equal(after.expiresAt, now + 90 * DAY);
      assert.equal(after.startedAt, T0);
    }
  });

  it("33 · a visit already kept for longer never has its time shortened", () => {
    const expiresAt = T0 + 365 * DAY;
    assert.equal(apply(visit({ expiresAt, leadId: "lead-1" }), hit(), T0 + MINUTE).expiresAt, expiresAt);
  });

  it("34 · a hit from another site, visitor or visit leaves the visit as it was", () => {
    const before = deepFreeze(visit({ pages: [page("/", T0, 10)] }));
    const copy = structuredClone(before);
    const strangers: Hit[] = [
      hit({ siteId: "st_other" }), hit({ visitor: "v_cccccccccccccccc3333" }), hit({ visit: "s_dddddddddddddddd4444" }),
    ];
    for (const h of strangers) assert.deepEqual(apply(before, h, T0 + MINUTE), copy);
  });
});

// ── personKey and linkLead ──

describe("personKey: one key per contact", () => {
  it("35 · an email is the same person whatever its spaces and capitals", () => {
    assert.equal(personKey("  Pat@Example.COM "), "pat@example.com");
    assert.equal(personKey("pat@example.com"), "pat@example.com");
  });

  it("35 · a phone number is its last 10 digits however it is written", () => {
    for (const contact of ["9025550142", "902-555-0142", "(902) 555-0142", "+1 902 555 0142", "19025550142"]) {
      assert.equal(personKey(contact), "9025550142");
    }
  });

  it("35 · fewer than 10 digits, or no contact at all, has no key", () => {
    for (const contact of ["902555014", "555-0142", "Pat", ""]) assert.equal(personKey(contact), null);
  });
});

describe("linkLead: tying a visitor's path to their lead", () => {
  const LEAD_AT = T0 + 2 * DAY;
  const YEAR_ON = LEAD_AT + 365 * DAY;
  const theLead = lead({ leadId: "lead-1", visitId: "s_booked", createdAt: LEAD_AT });
  const booked = visit({ visit: "s_booked", startedAt: LEAD_AT - 6 * MINUTE });
  const earlier = visit({ visit: "s_earlier", startedAt: T0 });

  it("36 · the visit they booked in and their earlier ones all get the lead, and are kept a year after it", () => {
    assert.deepEqual(linkLead([earlier, booked], theLead), [
      { ...earlier, leadId: "lead-1", expiresAt: YEAR_ON },
      { ...booked, leadId: "lead-1", expiresAt: YEAR_ON },
    ]);
  });

  it("36 · a visit that started exactly when the lead came in is included, and a later one isn't", () => {
    const same = visit({ visit: "s_same", startedAt: LEAD_AT });
    const later = visit({ visit: "s_later", startedAt: LEAD_AT + 1 });
    assert.deepEqual(linkLead([booked, same, later], theLead), [
      { ...booked, leadId: "lead-1", expiresAt: YEAR_ON },
      { ...same, leadId: "lead-1", expiresAt: YEAR_ON },
      later,
    ]);
  });

  it("36 · the visit the lead names gets it even when it seems to have started after the lead", () => {
    const named = visit({ visit: "s_booked", startedAt: LEAD_AT + 1_000 });
    assert.deepEqual(linkLead([earlier, named], theLead), [
      { ...earlier, leadId: "lead-1", expiresAt: YEAR_ON }, { ...named, leadId: "lead-1", expiresAt: YEAR_ON },
    ]);
  });

  it("36 · other visitors, other sites and other accounts are left alone", () => {
    const others = [
      visit({ visit: "s_x1", visitor: "v_cccccccccccccccc3333" }),
      visit({ visit: "s_x2", siteId: "st_other" }),
      visit({ visit: "s_x3", accountId: "other-realty" }),
    ];
    assert.deepEqual(linkLead([...others, booked], theLead), [...others, { ...booked, leadId: "lead-1", expiresAt: YEAR_ON }]);
  });

  it("36 · a visit already kept longer than that keeps its longer time", () => {
    const longer = { ...booked, expiresAt: YEAR_ON + DAY };
    assert.deepEqual(linkLead([longer], theLead), [{ ...longer, leadId: "lead-1" }]);
  });

  it("36 · a visit that already has a lead keeps it, and is only kept longer", () => {
    const had = { ...earlier, leadId: "lead-0", expiresAt: T0 + 365 * DAY };
    const hadLonger = { ...earlier, visit: "s_earlier2", leadId: "lead-0", expiresAt: YEAR_ON + DAY };
    assert.deepEqual(linkLead([had, hadLonger, booked], theLead), [
      { ...had, expiresAt: YEAR_ON },
      hadLonger,
      { ...booked, leadId: "lead-1", expiresAt: YEAR_ON },
    ]);
  });

  it("37 · a lead whose visit isn't in the list changes nothing", () => {
    assert.deepEqual(linkLead([earlier], theLead), [earlier]);
    assert.deepEqual(linkLead([], theLead), []);
  });

  it("37 · a lead that names another account's visit changes nothing", () => {
    const foreign = lead({ visitId: "s_booked", accountId: "other-realty", createdAt: LEAD_AT });
    assert.deepEqual(linkLead([earlier, booked], foreign), [earlier, booked]);
  });

  it("37 · the order is kept and the lists passed in aren't changed", () => {
    const input = deepFreeze([booked, visit({ visit: "s_x1", visitor: "v_cccccccccccccccc3333" }), earlier]);
    const copy = structuredClone(input);
    const frozenLead = deepFreeze({ ...theLead });
    const result = linkLead(input, frozenLead);
    assert.deepEqual(result.map((v) => v.visit), ["s_booked", "s_x1", "s_earlier"]);
    assert.deepEqual(input, copy);
    assert.deepEqual(frozenLead, theLead);
  });
});

// ── itemFor ──

describe("itemFor: which library item a page is", () => {
  it("38 · a post's page is that post, whatever the dashes and capitals in the id, or a slash at the end", () => {
    for (const id of [POST_A, POST_A_DASHED, POST_A.toUpperCase(), `${POST_A}/`]) assert.deepEqual(itemFor(`/p/${id}`, ITEMS), ITEM_A);
    const dashed = item({ id: POST_A_DASHED, kind: "post" });
    assert.deepEqual(itemFor(`/p/${POST_A}`, [dashed]), dashed);
  });

  it("38 · any other page is found by its path, ignoring capitals and a trailing slash", () => {
    for (const path of ["/selling", "/selling/", "/Selling"]) assert.deepEqual(itemFor(path, ITEMS), ITEM_SELLING);
    const written = item({ id: "pg_about", path: "/About/" });
    assert.deepEqual(itemFor("/about", [written]), written);
  });

  it("38 · when two items have the same path, the first in the list wins", () => {
    const first = item({ id: "pg_1", path: "/selling/" });
    const second = item({ id: "pg_2", path: "/selling" });
    assert.deepEqual(itemFor("/selling", [first, second]), first);
    assert.deepEqual(itemFor("/selling", [second, first]), second);
  });

  it("38 · the post's id is tried before any path", () => {
    const byPath = item({ id: "pg_1", path: `/p/${POST_A}` });
    assert.deepEqual(itemFor(`/p/${POST_A}`, [byPath, ITEM_A]), ITEM_A);
    assert.deepEqual(itemFor(`/p/${POST_A}`, [byPath]), byPath);
  });

  it("38 · a page that is in no list is nothing", () => {
    for (const path of ["/", "/about", "/selling/fees", `/p/${NOT_A_POST}`]) assert.equal(itemFor(path, ITEMS), null);
    assert.equal(itemFor("/selling", []), null);
  });
});

// ── visitRecord ──

describe("visitRecord: one visit as a raw record", () => {
  const recordOf = (v: Visit, events: ChatEvent[] = [], items: ItemRef[] = ITEMS) => visitRecord(v, { items, chat: events });
  const chatting = (over: Partial<Visit> = {}) => visit({ conversationIds: ["chat-1"], ...over });

  it("39 · the visit's own facts come across as they were, with the item and subject of each page", () => {
    const taps: Visit["taps"] = [{ tap: "step", at: T0 + 5_000, ref: "sample-1" }];
    const entry: Entry = { kind: "tagged", postId: null, postTitle: null, place: "bio", source: "instagram" };
    const v = visit({
      lastAt: T0 + HOUR, device: "phone", entry, taps, formSentAt: T0 + 9_000, leadId: "lead-1", morePages: 2,
      landing: { path: "/selling", link: { source: "instagram", medium: "bio" }, from: "l.instagram.com" },
      pages: [page("/selling", T0, 40), page("/about", T0 + MINUTE, 5), page(`/p/${POST_A}`, T0 + 2 * MINUTE, 7)],
    });
    assert.deepEqual(recordOf(v), {
      visit: VISIT, visitor: VISITOR, startedAt: T0, lastAt: T0 + HOUR, device: "phone", entry,
      landing: "/selling?utm_source=instagram&utm_medium=bio", leadId: "lead-1",
      pages: [
        { at: T0, path: "/selling", title: "Title of /selling", seconds: 40, itemId: "pg_selling", subject: "Preparing to sell" },
        { at: T0 + MINUTE, path: "/about", title: "Title of /about", seconds: 5, itemId: null, subject: null },
        { at: T0 + 2 * MINUTE, path: `/p/${POST_A}`, title: `Title of /p/${POST_A}`, seconds: 7, itemId: POST_A, subject: "Timing the sale" },
      ],
      morePages: 2, seconds: 52,
      subjects: [{ subject: "Preparing to sell", views: 1, seconds: 40 }, { subject: "Timing the sale", views: 1, seconds: 7 }],
      taps, formSentAt: T0 + 9_000, chat: null,
    });
  });

  it("39 · the landing address lists the link's labels in a fixed order, safely written", () => {
    const landing = (link: LinkTag | null) => recordOf(visit({ landing: { path: "/links", link, from: null } })).landing;
    assert.equal(
      landing({ content: "abc", campaign: "buy&sell this spring", medium: "bio", source: "instagram" }),
      "/links?utm_source=instagram&utm_medium=bio&utm_campaign=buy%26sell%20this%20spring&utm_content=abc",
    );
    assert.equal(landing({ content: "abc", source: "instagram" }), "/links?utm_source=instagram&utm_content=abc");
    assert.equal(landing(null), "/links");
  });

  it("40 · time and views are added up per subject: most time first, then most views, then A to Z", () => {
    const items = [
      item({ id: "i1", path: "/timing", subject: "Timing" }), item({ id: "i2", path: "/costs", subject: "Costs" }),
      item({ id: "i3", path: "/prep-1", subject: "Preparing" }), item({ id: "i4", path: "/prep-2", subject: "Preparing" }),
      item({ id: "i5", path: "/moving", subject: "Moving" }), item({ id: "i6", path: "/plain", subject: null }),
    ];
    const pages = [
      page("/timing", T0, 20), page("/costs", T0 + 1 * MINUTE, 20), page("/prep-1", T0 + 2 * MINUTE, 12), page("/prep-2", T0 + 3 * MINUTE, 8),
      page("/moving", T0 + 4 * MINUTE, 30), page("/plain", T0 + 5 * MINUTE, 60), page("/nowhere", T0 + 6 * MINUTE, 40),
    ];
    const result = recordOf(visit({ pages }), [], items);
    assert.equal(result.seconds, 190);
    assert.deepEqual(result.subjects, [
      { subject: "Moving", views: 1, seconds: 30 }, { subject: "Preparing", views: 2, seconds: 20 },
      { subject: "Costs", views: 1, seconds: 20 }, { subject: "Timing", views: 1, seconds: 20 },
    ]);
  });

  it("40 · a visit with no pages has no time and no subjects", () => {
    const result = recordOf(visit());
    assert.equal(result.seconds, 0);
    assert.deepEqual(result.subjects, []);
  });

  it("41 · a visit with no chat of its own has no chat, even when others were chatting", () => {
    const foreign = said("booking_made", T0, { conversationId: "chat-9" });
    assert.equal(recordOf(visit(), [foreign]).chat, null);
    assert.equal(recordOf(chatting(), [foreign]).chat, null);
    assert.equal(recordOf(chatting(), []).chat, null);
  });

  it("41 · another visit's chat never leaks into this one", () => {
    const events = [
      said("chat_start", T0), said("booking_offered", T0 + 1, { conversationId: "chat-9" }),
      said("topic_matched", T0 + 2, { conversationId: "chat-9", subject: "Costs" }),
      said("booking_made", T0 + 3, { conversationId: "chat-9" }),
    ];
    assert.deepEqual(recordOf(chatting(), events).chat, chat());
  });

  it("41 · conversations counts the different chats that something happened in", () => {
    const v = visit({ conversationIds: ["chat-1", "chat-2", "chat-3"] });
    const events = [
      said("chat_start", T0), said("chat_start", T0 + 1, { conversationId: "chat-2" }), said("booking_offered", T0 + 2),
      said("booking_offered", T0 + 3, { conversationId: "chat-2" }), said("chat_start", T0 + 4, { conversationId: "chat-9" }),
    ];
    assert.equal(recordOf(v, events).chat?.conversations, 2);
  });

  it("42 · the chat's subjects are listed once each, in time order whatever order the events came in", () => {
    const events = [
      said("topic_matched", T0 + 3, { subject: "Timing" }), said("topic_matched", T0 + 2, { subject: "Costs" }),
      said("content_served", T0 + 4, { subject: "Not a match", itemId: POST_A }), said("topic_matched", T0 + 1, { subject: "Timing" }),
      said("topic_matched", T0 + 5),
    ];
    assert.deepEqual(recordOf(chatting(), events).chat?.subjects, ["Timing", "Costs"]);
  });

  it("42 · questions the chatbot couldn't answer are kept with their own time, in time order, and twice when asked twice", () => {
    const events = [
      said("unanswered_question", T0 + 3 * MINUTE, { question: "Do you do rentals?" }), said("unanswered_question", T0 + 4 * MINUTE),
      said("unanswered_question", T0 + 2 * MINUTE, { question: "Can I pay by month?" }),
      said("topic_matched", T0 + 5 * MINUTE, { question: "What does it cost?", subject: "Costs" }),
      said("unanswered_question", T0 + MINUTE, { question: "Do you do rentals?" }),
    ];
    assert.deepEqual(recordOf(chatting(), events).chat?.unanswered, [
      { question: "Do you do rentals?", at: T0 + MINUTE }, { question: "Can I pay by month?", at: T0 + 2 * MINUTE },
      { question: "Do you do rentals?", at: T0 + 3 * MINUTE },
    ]);
  });

  it("42 · each situation that came up in the chat is listed once, at its first time, in time order", () => {
    const events = [
      said("content_served", T0 + 3 * MINUTE, { situationId: "sit-selling", itemId: POST_A }),
      said("topic_matched", T0 + 2 * MINUTE, { situationId: "sit-winter", subject: "Timing" }),
      said("unanswered_question", T0 + MINUTE, { situationId: "sit-selling", question: "Do you do rentals?" }),
      said("topic_matched", T0, { situationId: "sit-buying", conversationId: "chat-9" }),
      said("chat_start", T0),
    ];
    assert.deepEqual(recordOf(chatting(), events).chat?.situations, [
      { situationId: "sit-selling", at: T0 + MINUTE }, { situationId: "sit-winter", at: T0 + 2 * MINUTE },
    ]);
  });

  it("42 · every time a meeting was offered is counted", () => {
    const events = [said("booking_offered", T0 + 1), said("chat_start", T0), said("booking_offered", T0 + 2)];
    assert.equal(recordOf(chatting(), events).chat?.offers, 2);
    assert.equal(recordOf(chatting(), [said("chat_start", T0)]).chat?.offers, 0);
  });

  it("43 · what the chatbot showed is listed in time order, with items we don't know left out", () => {
    const events = [
      said("listing_matched", T0 + 3 * MINUTE, { itemId: "pg_selling" }), said("content_served", T0 + MINUTE, { itemId: POST_A }),
      said("content_served", T0 + 2 * MINUTE, { itemId: "gone" }), said("content_served", T0 + 4 * MINUTE),
      said("topic_matched", T0 + 5 * MINUTE, { itemId: POST_B, subject: "Preparing to sell" }),
    ];
    assert.deepEqual(recordOf(chatting(), events).chat?.shown, [
      { at: T0 + MINUTE, itemId: POST_A, title: TITLE_A, subject: "Timing the sale", openedAt: null },
      { at: T0 + 3 * MINUTE, itemId: "pg_selling", title: "Selling", subject: "Preparing to sell", openedAt: null },
    ]);
  });

  it("43 · something shown counts as opened at the first time they open it afterwards", () => {
    const pages = [
      page("/selling", T0), page("/", T0 + 3 * MINUTE), page("/selling", T0 + 4 * MINUTE), page("/selling", T0 + 6 * MINUTE),
    ];
    const events = [said("content_served", T0 + 2 * MINUTE, { itemId: "pg_selling" })];
    assert.deepEqual(recordOf(chatting({ pages }), events).chat?.shown.map((s) => s.openedAt), [T0 + 4 * MINUTE]);
  });

  it("43 · a page opened at the very moment it was shown counts as opened", () => {
    const pages = [page("/selling", T0 + MINUTE)];
    const events = [said("listing_matched", T0 + MINUTE, { itemId: "pg_selling" })];
    assert.deepEqual(recordOf(chatting({ pages }), events).chat?.shown.map((s) => s.openedAt), [T0 + MINUTE]);
  });

  it("43 · a post shown by its id is found and matched to its page whatever the dashes and capitals", () => {
    const pages = [page(`/p/${POST_A}`, T0 + 2 * MINUTE)];
    for (const itemId of [POST_A_DASHED, POST_A.toUpperCase()]) {
      const shown = recordOf(chatting({ pages }), [said("content_served", T0 + MINUTE, { itemId })]).chat?.shown;
      assert.deepEqual(shown?.map((s) => [s.title, s.openedAt]), [[TITLE_A, T0 + 2 * MINUTE]]);
    }
  });

  it("43 · a shown item's id comes back written the way our own list has it", () => {
    const shownId = (sent: string, listed: string) =>
      recordOf(chatting(), [said("content_served", T0, { itemId: sent })], [item({ id: listed, kind: "post" })]).chat?.shown.map((s) => s.itemId);
    for (const listed of [POST_A, POST_A_DASHED, POST_A.toUpperCase()]) {
      for (const sent of [POST_A, POST_A_DASHED, POST_A.toUpperCase()]) assert.deepEqual(shownId(sent, listed), [listed]);
    }
  });

  it("43 · an item shown twice is listed twice, and opening it before the second showing counts only for the first", () => {
    const events = [
      said("content_served", T0 + MINUTE, { itemId: "pg_selling" }), said("content_served", T0 + 3 * MINUTE, { itemId: "pg_selling" }),
    ];
    const pages = [page("/", T0), page("/selling", T0 + 2 * MINUTE)];
    assert.deepEqual(
      recordOf(chatting({ pages }), events).chat?.shown.map((s) => [s.at, s.openedAt]),
      [[T0 + MINUTE, T0 + 2 * MINUTE], [T0 + 3 * MINUTE, null]],
    );
  });

  it("44 · a chat ends in a booking, else a contact, else nothing", () => {
    const result = (events: ChatEvent[]) => recordOf(chatting(), events).chat?.result;
    const booking = said("booking_made", T0 + 1);
    const contact = said("lead_captured", T0 + 2);
    assert.equal(result([booking]), "booking");
    assert.equal(result([booking, contact]), "booking");
    assert.equal(result([contact, said("booking_made", T0 + 3)]), "booking");
    assert.equal(result([contact]), "contact");
    assert.equal(result([said("chat_start", T0), said("booking_offered", T0 + 1)]), null);
  });

  const bio: Entry = { kind: "tagged", postId: null, postTitle: null, place: "bio", source: "instagram" };

  it("45 · telling the chatbot which post they saw sets the post, on their word", () => {
    const events = [said("entry_post", T0 + MINUTE, { itemId: POST_A })];
    assert.deepEqual(recordOf(chatting({ entry: bio }), events).entry, {
      kind: "post_said", postId: POST_A, postTitle: TITLE_A, place: "bio", source: "instagram",
    });
    assert.deepEqual(recordOf(chatting(), events).entry, {
      kind: "post_said", postId: POST_A, postTitle: TITLE_A, place: null, source: null,
    });
  });

  it("45 · a link that already named the post is trusted over what they say", () => {
    const entry: Entry = { kind: "post_link", postId: POST_B, postTitle: TITLE_B, place: "post", source: "facebook" };
    assert.deepEqual(recordOf(chatting({ entry }), [said("entry_post", T0 + MINUTE, { itemId: POST_A })]).entry, entry);
  });

  it("45 · a post they tapped on the links page is trusted over what they say", () => {
    const entry: Entry = { kind: "post_said", postId: POST_B, postTitle: TITLE_B, place: "bio", source: "instagram" };
    assert.deepEqual(recordOf(chatting({ entry }), [said("entry_post", T0 + MINUTE, { itemId: POST_A })]).entry, entry);
  });

  it("45 · when they name several, the first one that is a post of ours counts", () => {
    const events = [
      said("entry_post", T0 + 1 * MINUTE, { itemId: "pg_selling" }), said("entry_post", T0 + 2 * MINUTE, { itemId: POST_B }),
      said("entry_post", T0 + 3 * MINUTE, { itemId: POST_A }),
    ];
    assert.deepEqual(recordOf(chatting({ entry: bio }), events).entry, {
      kind: "post_said", postId: POST_B, postTitle: TITLE_B, place: "bio", source: "instagram",
    });
  });

  it("45 · an item that isn't a post, isn't ours, or was named in someone else's chat changes nothing", () => {
    const events = [
      said("entry_post", T0 + 1, { itemId: "pg_selling" }), said("entry_post", T0 + 2, { itemId: NOT_A_POST }),
      said("entry_post", T0 + 3), said("entry_post", T0 + 4, { itemId: POST_A, conversationId: "chat-9" }),
      said("content_served", T0 + 5, { itemId: POST_A }),
    ];
    assert.deepEqual(recordOf(chatting({ entry: bio }), events).entry, bio);
  });
});

// ── visitorStats ──

describe("visitorStats: counts over the records", () => {
  const NO_TAPS: Record<Tap, number> = { call: 0, email: 0, booking: 0, chat_open: 0, step: 0, guide: 0 };

  it("46 · no visits gives zeros and empty lists", () => {
    assert.deepEqual(statsOf([]), {
      visits: 0, people: 0, returning: 0, onePage: 0, pages: 0, seconds: 0, forms: 0, leads: 0, lastHitAt: null, taps: NO_TAPS,
      sources: [], posts: [], topPages: [], search: [], subjects: [],
      chat: { chats: 0, offers: 0, bookings: 0, contacts: 0, shown: 0, opened: 0, subjects: [], items: [], unanswered: [] },
    });
  });

  it("46 · a visit at the very start of the period counts, and one at the very end doesn't", () => {
    const range = { from: T0, to: T0 + DAY };
    const at = (startedAt: number, visitor: string) => record({ visitor, startedAt });
    const stats = statsOf([at(T0 - 1, "v_1"), at(T0, "v_2"), at(T0 + DAY - 1, "v_3"), at(T0 + DAY, "v_4")], range);
    assert.equal(stats.visits, 2);
    assert.equal(stats.people, 2);
    assert.equal(stats.pages, 2);
    assert.equal(stats.seconds, 20);
  });

  it("46 · the last hit is the newest of all visits given, in the period or not", () => {
    const range = { from: T0, to: T0 + DAY };
    const records = [
      record({ startedAt: T0, lastAt: T0 + MINUTE }), record({ visitor: "v_2", startedAt: T0 + 3 * DAY, lastAt: T0 + 3 * DAY + 5 * MINUTE }),
      record({ visitor: "v_3", startedAt: T0 - DAY, lastAt: T0 - DAY + MINUTE }),
    ];
    assert.equal(statsOf(records, range).lastHitAt, T0 + 3 * DAY + 5 * MINUTE);
    assert.equal(statsOf(records.slice(1), range).visits, 0);
    assert.equal(statsOf(records.slice(1), range).lastHitAt, T0 + 3 * DAY + 5 * MINUTE);
  });

  it("46 · someone whose first visit was before the period counts as returning in it", () => {
    const stats = statsOf([record({ startedAt: T0 - DAY }), record({ startedAt: T0 + HOUR })], { from: T0, to: T0 + DAY });
    assert.equal(stats.visits, 1);
    assert.equal(stats.returning, 1);
  });

  it("47 · one visitor who comes twice is one person, returning once", () => {
    const stats = statsOf([record({ startedAt: T0 }), record({ startedAt: T0 + DAY }), record({ startedAt: T0 + 2 * DAY })]);
    assert.equal(stats.visits, 3);
    assert.equal(stats.people, 1);
    assert.equal(stats.returning, 1);
  });

  it("47 · visitors without a lead are different people, and one visit each isn't returning", () => {
    const stats = statsOf([record({ visitor: "v_1" }), record({ visitor: "v_2", startedAt: T0 + HOUR })]);
    assert.equal(stats.people, 2);
    assert.equal(stats.returning, 0);
  });

  it("47 · two visitors who share a lead are one person, who came back", () => {
    const stats = statsOf([
      record({ visitor: "v_1", leadId: "lead-1" }), record({ visitor: "v_2", leadId: "lead-1", startedAt: T0 + DAY }),
      record({ visitor: "v_3", leadId: "lead-2", startedAt: T0 + DAY }),
    ]);
    assert.equal(stats.people, 2);
    assert.equal(stats.returning, 1);
  });

  it("47 · sharing a lead chains: if one shares with a second and the second with a third, all three are one person", () => {
    const stats = statsOf([
      record({ visitor: "v_1", leadId: "lead-1" }), record({ visitor: "v_3", leadId: "lead-2", startedAt: T0 + 3 * HOUR }),
      record({ visitor: "v_2", leadId: "lead-1", startedAt: T0 + HOUR }), record({ visitor: "v_2", leadId: "lead-2", startedAt: T0 + 2 * HOUR }),
    ]);
    assert.equal(stats.people, 1);
    assert.equal(stats.returning, 1);
    assert.equal(stats.leads, 2);
  });

  it("47 · a lead shared only on visits outside the period still makes two visitors one person in it", () => {
    const stats = statsOf([
      record({ visitor: "v_1" }), record({ visitor: "v_2", startedAt: T0 + HOUR }),
      record({ visitor: "v_1", leadId: "lead-1", startedAt: T0 + 3 * DAY }), record({ visitor: "v_2", leadId: "lead-1", startedAt: T0 + 4 * DAY }),
    ], { from: T0, to: T0 + DAY });
    assert.equal(stats.visits, 2);
    assert.equal(stats.people, 1);
    assert.equal(stats.returning, 1);
    assert.equal(stats.leads, 0);
  });

  it("47 · coming back only after the period doesn't make someone returning in it", () => {
    const stats = statsOf([record({ startedAt: T0 }), record({ startedAt: T0 + 3 * DAY })], { from: T0, to: T0 + DAY });
    assert.equal(stats.people, 1);
    assert.equal(stats.returning, 0);
  });

  it("48 · visits, pages, seconds, forms and taps are added up, and one-page visits are counted", () => {
    const one = (visitor: string, over: Partial<VisitRecord> = {}) => record({ visitor, pages: [seen("/a", T0, 5)], ...over });
    const stats = statsOf([
      record({
        visitor: "v_1", pages: [seen("/a", T0, 10), seen("/b", T0 + MINUTE, 20)], morePages: 3, formSentAt: T0 + MINUTE,
        taps: [{ tap: "call", at: T0, ref: null }, { tap: "call", at: T0 + 1, ref: null }, { tap: "email", at: T0 + 2, ref: null }],
      }),
      one("v_2"),
      one("v_3", { taps: [{ tap: "booking", at: T0, ref: null }] }),
      one("v_4", { formSentAt: T0 + MINUTE }),
      one("v_5", { chat: chat() }),
    ]);
    assert.equal(stats.visits, 5);
    assert.equal(stats.pages, 9);
    assert.equal(stats.seconds, 50);
    assert.equal(stats.forms, 2);
    assert.deepEqual(stats.taps, { ...NO_TAPS, call: 2, email: 1, booking: 1 });
    assert.equal(stats.onePage, 1);
  });

  it("48 · leads counts each lead once, however many visits carry it", () => {
    const stats = statsOf([
      record({ visitor: "v_1", leadId: "lead-1" }), record({ visitor: "v_1", leadId: "lead-1", startedAt: T0 + HOUR }),
      record({ visitor: "v_2", leadId: "lead-2" }), record({ visitor: "v_3" }),
    ]);
    assert.equal(stats.leads, 2);
  });

  const viaA = (kind: Entry["kind"], source: string): Entry => from(kind, source, { postId: POST_A, postTitle: TITLE_A, place: "post" });
  const viaB = (kind: Entry["kind"], source: string): Entry => from(kind, source, { postId: POST_B, postTitle: TITLE_B, place: "post" });

  it("49 · each person counts once, by how they first came in during the period", () => {
    const stats = statsOf([
      record({ visitor: "v_1", startedAt: T0 + DAY, entry: from("referrer", "google"), leadId: "lead-1" }),
      record({ visitor: "v_1", startedAt: T0, entry: viaA("post_link", "facebook"), leadId: "lead-1" }),
      record({ visitor: "v_2", entry: viaA("post_said", "instagram") }),
      record({ visitor: "v_3", startedAt: T0 }),
      record({ visitor: "v_3", startedAt: T0 + DAY, entry: viaB("post_link", "facebook") }),
      record({ visitor: "v_4", entry: from("tagged", null, { place: "bio" }) }),
      record({ visitor: "v_5", entry: from("referrer", "google") }),
    ]);
    assert.deepEqual(stats.sources, [
      { label: "unknown", people: 2 }, { label: "facebook", people: 1 }, { label: "google", people: 1 }, { label: "instagram", people: 1 },
    ]);
    assert.deepEqual(stats.posts, [{ postId: POST_A, title: TITLE_A, people: 2, leads: 1 }]);
  });

  it("49 · a visit from before the period doesn't decide how they came in", () => {
    const stats = statsOf([
      record({ startedAt: T0 - DAY, entry: viaA("post_link", "facebook") }), record({ startedAt: T0 + HOUR, entry: from("referrer", "google") }),
    ], { from: T0, to: T0 + DAY });
    assert.deepEqual(stats.sources, [{ label: "google", people: 1 }]);
    assert.deepEqual(stats.posts, []);
  });

  it("49 · visitors who share a lead count as one person, by the earliest visit of either", () => {
    const stats = statsOf([
      record({ visitor: "v_2", startedAt: T0 + DAY, entry: viaB("post_link", "email"), leadId: "lead-1" }),
      record({ visitor: "v_1", startedAt: T0, entry: viaA("post_link", "facebook"), leadId: "lead-1" }),
    ]);
    assert.deepEqual(stats.sources, [{ label: "facebook", people: 1 }]);
    assert.deepEqual(stats.posts, [{ postId: POST_A, title: TITLE_A, people: 1, leads: 1 }]);
  });

  it("49 · posts are listed by most people, then A to Z by title", () => {
    const post = (postId: string, postTitle: string): Entry => from("post_link", "facebook", { postId, postTitle });
    const stats = statsOf([
      record({ visitor: "v_1", entry: post("id-1", "Zoning") }), record({ visitor: "v_2", entry: post("id-2", "Costs") }),
      record({ visitor: "v_3", entry: post("id-3", "Moving") }), record({ visitor: "v_4", entry: post("id-3", "Moving") }),
    ]);
    assert.deepEqual(stats.posts, [
      { postId: "id-3", title: "Moving", people: 2, leads: 0 }, { postId: "id-2", title: "Costs", people: 1, leads: 0 },
      { postId: "id-1", title: "Zoning", people: 1, leads: 0 },
    ]);
  });

  it("50 · top pages go by most views, then most time, then A to Z, with the newest title", () => {
    const stats = statsOf([
      record({ visitor: "v_2", startedAt: T0 + HOUR, pages: [seen("/a", T0 + HOUR, 10, null, "New title"), seen("/c", T0 + HOUR + MINUTE, 30, null, "C")] }),
      record({ visitor: "v_1", pages: [seen("/a", T0, 10, null, "Old title"), seen("/d", T0 + MINUTE, 5, null, "D")] }),
      record({ visitor: "v_3", pages: [seen("/b", T0, 5, null, "B")] }),
    ]);
    assert.deepEqual(stats.topPages, [
      { path: "/a", title: "New title", views: 2, seconds: 20 }, { path: "/c", title: "C", views: 1, seconds: 30 },
      { path: "/b", title: "B", views: 1, seconds: 5 }, { path: "/d", title: "D", views: 1, seconds: 5 },
    ]);
  });

  it("50 · pages people land on from a search engine are listed, most visits first, then by path", () => {
    const landed = (visitor: string, path: string, source: string, subject: string | null, over: Partial<VisitRecord> = {}) => record({
      visitor, entry: from("referrer", source), pages: [seen(path, T0, 20, subject), seen("/about", T0 + MINUTE, 5)], ...over,
    });
    const stats = statsOf([
      landed("v_1", "/blog/e", "cn.bing.com", null), landed("v_2", "/blog/d", "duckduckgo.com", "Costs"),
      landed("v_3", "/blog/c", "bing.com", "Costs"), landed("v_4", "/blog/b", "html.duckduckgo.com", "Costs"),
      landed("v_5", "/blog/z", "google", "Timing"), landed("v_6", "/blog/z", "google", "Timing", { landing: "/blog/z?utm_content=old" }),
    ]);
    assert.deepEqual(stats.search, [
      { path: "/blog/z", title: "Title of /blog/z", subject: "Timing", visits: 2 },
      { path: "/blog/b", title: "Title of /blog/b", subject: "Costs", visits: 1 },
      { path: "/blog/c", title: "Title of /blog/c", subject: "Costs", visits: 1 },
      { path: "/blog/d", title: "Title of /blog/d", subject: "Costs", visits: 1 },
      { path: "/blog/e", title: "Title of /blog/e", subject: null, visits: 1 },
    ]);
  });

  it("50 · visits from other places aren't search visits", () => {
    const stats = statsOf([
      record({ visitor: "v_1", entry: from("referrer", "facebook") }), record({ visitor: "v_2", entry: from("tagged", "google") }),
      record({ visitor: "v_3", entry: from("referrer", "notbing.com") }), record({ visitor: "v_4", entry: viaA("post_link", "google") }),
      record({ visitor: "v_5" }), record({ visitor: "v_6", entry: from("referrer", "mail.google.com") }),
    ]);
    assert.deepEqual(stats.search, []);
  });

  it("50 · a search visit with no pages is listed by where it landed, with an empty title", () => {
    const stats = statsOf([record({ entry: from("referrer", "google"), landing: "/blog/a?utm_content=old", pages: [] })]);
    assert.deepEqual(stats.search, [{ path: "/blog/a", title: "", subject: null, visits: 1 }]);
  });

  it("50 · when a search page's title has changed, the newest visit's title is used", () => {
    const at = (visitor: string, startedAt: number, title: string) =>
      record({ visitor, startedAt, entry: from("referrer", "google"), pages: [seen("/blog/a", startedAt, 20, "Costs", title)] });
    const stats = statsOf([at("v_2", T0 + DAY, "New title"), at("v_1", T0, "Old title")]);
    assert.deepEqual(stats.search, [{ path: "/blog/a", title: "New title", subject: "Costs", visits: 2 }]);
  });

  it("51 · each subject joins what people read on the site with what the chatbot showed them", () => {
    const stats = statsOf([
      record({ visitor: "v_1", pages: [seen("/timing", T0, 10, "Timing")], leadId: "lead-1" }),
      record({
        visitor: "v_1", startedAt: T0 + DAY, leadId: "lead-1", pages: [seen("/", T0 + DAY, 3)],
        chat: chat({ shown: [showed("i-prep", "Preparing", T0 + DAY + MINUTE, null, "Preparing")] }),
      }),
      record({
        visitor: "v_2", pages: [seen("/timing", T0, 20, "Timing")],
        chat: chat({ shown: [showed("i-timing", "Timing", T0 + MINUTE, null, "Timing"), showed("i-plain", "Plain", T0 + MINUTE, null, null)] }),
      }),
      record({ visitor: "v_3", pages: [seen("/prep", T0, 5, "Preparing"), seen("/about", T0 + MINUTE, 90)] }),
      record({ visitor: "v_4", pages: [seen("/moving", T0, 50, "Moving")] }),
      record({ visitor: "v_5", pages: [seen("/fees", T0, 50, "Fees")] }),
    ]);
    assert.deepEqual(stats.subjects, [
      { subject: "Timing", people: 2, views: 2, seconds: 30, shown: 1, leads: 1 },
      { subject: "Preparing", people: 2, views: 1, seconds: 5, shown: 1, leads: 1 },
      { subject: "Fees", people: 1, views: 1, seconds: 50, shown: 0, leads: 0 },
      { subject: "Moving", people: 1, views: 1, seconds: 50, shown: 0, leads: 0 },
    ]);
  });

  it("51 · a subject the chatbot only matched, without showing anything, gets no row", () => {
    const stats = statsOf([record({ pages: [seen("/timing", T0, 10, "Timing")], chat: chat({ subjects: ["Zoning"] }) })]);
    assert.deepEqual(stats.subjects, [{ subject: "Timing", people: 1, views: 1, seconds: 10, shown: 0, leads: 0 }]);
  });

  it("52 · the chatbot's numbers are plain counts, its lists go by most first then A to Z, and open questions newest first at their own time", () => {
    const { chat: stats } = statsOf([
      record({
        visitor: "v_1", chat: chat({
          subjects: ["Timing", "Costs", "Appraisals"], offers: 2, result: "booking",
          shown: [showed("x", "Moving", T0 + 1, T0 + 5), showed("y", "Zoning", T0 + 2, null)],
          unanswered: [{ question: "Do you do rentals?", at: T0 + 9 * MINUTE }, { question: "Do you work weekends?", at: T0 + 3 * HOUR }],
        }),
      }),
      record({
        visitor: "v_2", startedAt: T0 + HOUR, chat: chat({
          subjects: ["Timing"], result: "contact",
          shown: [showed("y", "Zoning", T0 + HOUR + 1, null), showed("x", "Moving", T0 + HOUR + 2, null), showed("w", "Costs", T0 + HOUR + 3, null)],
        }),
      }),
      record({
        visitor: "v_3", startedAt: T0 + 2 * HOUR, chat: chat({
          offers: 1, shown: [showed("y", "Zoning", T0 + 2 * HOUR + 1, T0 + 2 * HOUR + 9), showed("w", "Costs", T0 + 2 * HOUR + 2, null)],
          unanswered: [{ question: "Can I pay by month?", at: T0 + 2 * HOUR + MINUTE }],
        }),
      }),
      record({ visitor: "v_4" }),
    ]);
    assert.deepEqual(stats, {
      chats: 3, offers: 2, bookings: 1, contacts: 1, shown: 7, opened: 2,
      subjects: [{ subject: "Timing", visits: 2 }, { subject: "Appraisals", visits: 1 }, { subject: "Costs", visits: 1 }],
      items: [
        { itemId: "y", title: "Zoning", shown: 3, opened: 1 }, { itemId: "w", title: "Costs", shown: 2, opened: 0 },
        { itemId: "x", title: "Moving", shown: 2, opened: 1 },
      ],
      unanswered: [
        { question: "Do you work weekends?", at: T0 + 3 * HOUR }, { question: "Can I pay by month?", at: T0 + 2 * HOUR + MINUTE },
        { question: "Do you do rentals?", at: T0 + 9 * MINUTE },
      ],
    });
  });
});

// ── leadFields ──

describe("leadFields: what a lead says about the visits behind it", () => {
  const line = (text: string, status: LineStatus, seconds = 0): ObjectLine => ({
    questionId: `q: ${text}`, text, publicText: `Visitors see: ${text}`, kind: "facts", status, seconds, itemIds: [], freeItemIds: [],
    onlyGuide: status === "behind_email",
  });
  const WEDNESDAY = Date.UTC(2027, 0, 6, 16, 5, 0);
  /** the person in the spec's section 7.3, on Wednesday */
  const object: EntropyObject = {
    person: VISITOR, until: WEDNESDAY + 6 * MINUTE,
    parts: [
      { situationId: null, title: "About the owner", openedBy: "site", openedAt: T0, lines: [
        line("What happens if I message them?", "not_seen"), line("What are they like to work with?", "read", 40),
      ] },
      { situationId: "sit-selling", title: "Selling", openedBy: "parent", openedAt: T0, lines: [
        line("What should I fix first?", "read", 90), line("What will it cost me?", "behind_email"),
        line("Have they helped someone in my situation?", "read", 75),
      ] },
      { situationId: "sit-winter", title: "Selling in winter", openedBy: "entry", openedAt: T0, lines: [
        line("Is now a bad time to sell?", "read", 48),
      ] },
    ],
    told: [{ field: "worry", value: "two mortgages", quote: "we don't want to be stuck with two mortgages", at: WEDNESDAY + 2 * MINUTE }],
    asked: ["Do you do rentals?"], steps: [], answered: 4, total: 6, ending: "booked", lastItemId: "pg_about",
  };
  const monday = record({
    visit: "s_monday", visitor: VISITOR, startedAt: T0, leadId: "lead-1", landing: `/p/${POST_A}?utm_source=facebook`,
    entry: { kind: "post_link", postId: POST_A, postTitle: TITLE_A, place: null, source: "facebook" },
    pages: [seen(`/p/${POST_A}`, T0, 50, "Timing the sale"), seen("/selling", T0 + MINUTE, 30, "Preparing to sell")],
  });
  const wednesday = record({
    visit: "s_wednesday", visitor: VISITOR, startedAt: WEDNESDAY, leadId: "lead-1", morePages: 4,
    pages: [seen("/", WEDNESDAY, 90), seen(`/p/${POST_B}`, WEDNESDAY + 3 * MINUTE, 25, "Preparing to sell"), seen("/costs", WEDNESDAY + 4 * MINUTE, 10, "Costs")],
  });
  const mondayVisit = visit({ visit: "s_monday", leadId: "lead-1", landing: { path: `/p/${POST_A}`, link: { source: "facebook" }, from: "l.facebook.com" } });
  const wednesdayVisit = visit({ visit: "s_wednesday", leadId: "lead-1", startedAt: WEDNESDAY, landing: { path: "/", link: null, from: null } });

  it("53 · the first visit says how they came in, the totals cover every visit, and nothing they told or asked the chatbot is in there", () => {
    assert.deepEqual(
      leadFields({ records: [wednesday, monday], visits: [wednesdayVisit, mondayVisit], visitId: "s_wednesday", object }),
      {
        visitId: "s_wednesday", entryKind: "post_link", postId: POST_A, landingUrl: `/p/${POST_A}?utm_source=facebook`,
        referrer: "l.facebook.com", visits: 2, pages: 9, subjects: ["Preparing to sell", "Timing the sale", "Costs"],
        situations: ["Selling", "Selling in winter"], answered: 4,
        openQuestions: ["What happens if I message them?", "What will it cost me?"],
      },
    );
  });

  it("53 · subjects go by their time added up over all the visits, so one that never came first in a visit can lead", () => {
    // Costs 40 + 30 = 70, Timing 50, Moving 45
    const first = record({ visit: "s_monday", pages: [seen("/timing", T0, 50, "Timing"), seen("/costs", T0 + MINUTE, 40, "Costs")] });
    const second = record({
      visit: "s_wednesday", startedAt: WEDNESDAY, pages: [seen("/moving", WEDNESDAY, 45, "Moving"), seen("/costs", WEDNESDAY + MINUTE, 30, "Costs")],
    });
    const fields = leadFields({ records: [first, second], visits: [mondayVisit, wednesdayVisit], visitId: "s_wednesday", object: null });
    assert.deepEqual(fields.subjects, ["Costs", "Timing", "Moving"]);
  });

  it("53 · every question that wasn't read is still open, whatever else happened to it", () => {
    const mixed: EntropyObject = {
      ...object, answered: 1, parts: [{ situationId: null, title: "About the owner", openedBy: "site", openedAt: T0, lines: [
        line("One?", "shown", 5), line("Two?", "asked"), line("Three?", "read", 15), line("Four?", "behind_email"), line("Five?", "not_made"), line("Six?", "not_seen"),
      ] }],
    };
    const fields = leadFields({ records: [monday], visits: [mondayVisit], visitId: "s_monday", object: mixed });
    assert.deepEqual(fields.openQuestions, ["One?", "Two?", "Four?", "Five?", "Six?"]);
    assert.deepEqual(fields.situations, []);
    assert.equal(fields.answered, 1);
  });

  it("53 · without the person's object, those three fields are empty", () => {
    assert.deepEqual(leadFields({ records: [wednesday], visits: [wednesdayVisit], visitId: "s_wednesday", object: null }), {
      visitId: "s_wednesday", entryKind: "unknown", postId: null, landingUrl: "/", referrer: null, visits: 1, pages: 7,
      subjects: ["Preparing to sell", "Costs"], situations: [], answered: 0, openQuestions: [],
    });
  });

  it("53 · with no visits at all it refuses", () => {
    assert.throws(() => leadFields({ records: [], visits: [], visitId: "s_monday", object }), RangeError);
    assert.throws(() => leadFields({ records: [], visits: [mondayVisit], visitId: "s_monday", object: null }), RangeError);
  });
});

// ── postLink ──

describe("postLink: a link that says which post it came from", () => {
  const places = ["facebook", "email", "dm", "bio", "caption", "story"] as const;
  const labels: Record<(typeof places)[number], [string, string]> = {
    facebook: ["facebook", "post"], email: ["email", "email"], dm: ["instagram", "dm"],
    bio: ["instagram", "bio"], caption: ["instagram", "caption"], story: ["instagram", "story"],
  };

  it("54 · each place gets its own source and medium", () => {
    for (const place of places) {
      const [source, medium] = labels[place];
      assert.equal(
        postLink({ site: "example.com", postId: POST_A, place }),
        `https://example.com/p/${POST_A}?utm_source=${source}&utm_medium=${medium}&utm_content=${POST_A}`,
      );
    }
  });

  it("54 · the site can be written with or without https:// and a trailing slash, and http:// becomes https://", () => {
    const expected = `https://example.com/p/${POST_A}?utm_source=facebook&utm_medium=post&utm_content=${POST_A}`;
    for (const site of ["example.com", "example.com/", "https://example.com", "https://example.com/", "http://example.com", "http://example.com/"]) {
      assert.equal(postLink({ site, postId: POST_A, place: "facebook" }), expected);
    }
  });

  it("54 · a post id is written in lower case without dashes, however it was given", () => {
    for (const postId of [POST_A_DASHED, POST_A.toUpperCase(), POST_A_DASHED.toUpperCase()]) {
      assert.equal(
        postLink({ site: "example.com", postId, place: "facebook" }),
        `https://example.com/p/${POST_A}?utm_source=facebook&utm_medium=post&utm_content=${POST_A}`,
      );
    }
  });

  it("54 · something that isn't a post id is refused", () => {
    for (const postId of ["", "abc", POST_A.slice(1), `${POST_A}0`, `g${POST_A.slice(1)}`]) {
      assert.throws(() => postLink({ site: "example.com", postId, place: "facebook" }), RangeError);
    }
  });

  it("55 · a link made here is recognised as that exact post when someone opens it", () => {
    for (const place of places) {
      const [source, medium] = labels[place];
      const url = postLink({ site: "example.com", postId: POST_A_DASHED, place });
      const { path, link, from: cameFrom } = pageHit({ url, referrer: "", title: TITLE_A });
      assert.deepEqual(readEntry({ path, link, from: cameFrom, posts: POSTS, hosts: ["example.com"] }), {
        kind: "post_link", postId: POST_A, postTitle: TITLE_A, place: medium, source,
      });
    }
  });
});

// ── forgetList ──

describe("forgetList: everything to remove when a person asks", () => {
  const account = SITE.accountId;
  const leads: LeadRef[] = [
    lead({ leadId: "lead-1", visitId: "s_1", contact: "Pat@Example.com" }),
    lead({ leadId: "lead-2", visitId: "s_3", contact: " pat@example.com" }),
    lead({ leadId: "lead-3", visitId: "s_4", contact: "902-555-0142" }),
    lead({ leadId: "lead-4", visitId: "s_5", contact: "pat@example.com", accountId: "other-realty" }),
  ];
  const visits: Visit[] = [
    visit({ visit: "s_1", visitor: "v_1", leadId: "lead-1", conversationIds: ["chat-1"] }),
    visit({ visit: "s_2", visitor: "v_1", leadId: null, conversationIds: ["chat-1", "chat-2"] }),
    visit({ visit: "s_3", visitor: "v_2", leadId: "lead-2" }),
    visit({ visit: "s_4", visitor: "v_3", leadId: "lead-3", conversationIds: ["chat-4"] }),
    visit({ visit: "s_5", visitor: "v_4", leadId: "lead-4", conversationIds: ["chat-5"], accountId: "other-realty" }),
    visit({ visit: "s_6", visitor: "v_1", conversationIds: ["chat-6"], accountId: "other-realty" }),
    visit({ visit: "s_7", visitor: "v_5", conversationIds: ["chat-7"] }),
  ];

  it("56 · an email finds that person's leads, all their visits and chats in that account, each once", () => {
    assert.deepEqual(forgetList({ contact: " PAT@example.com ", accountId: account, visits, leads }), {
      visitIds: ["s_1", "s_2", "s_3"], leadIds: ["lead-1", "lead-2"], conversationIds: ["chat-1", "chat-2"],
    });
  });

  it("56 · the ids come in the order the leads and visits were given", () => {
    const result = forgetList({ contact: "pat@example.com", accountId: account, visits: [...visits].reverse(), leads: [...leads].reverse() });
    assert.deepEqual(result.leadIds, ["lead-2", "lead-1"]);
    assert.deepEqual(result.visitIds, ["s_3", "s_2", "s_1"]);
  });

  it("56 · a visit that carries the lead is found even when the lead names another visit, and other visitors stay out", () => {
    const tied = [
      visit({ visit: "s_1", visitor: "v_1", leadId: "lead-1", conversationIds: ["chat-1"] }),
      visit({ visit: "s_2", visitor: "v_2", leadId: "lead-1", conversationIds: ["chat-2"] }),
      visit({ visit: "s_3", visitor: "v_2", conversationIds: ["chat-3"] }),
      visit({ visit: "s_4", visitor: "v_3", conversationIds: ["chat-4"] }),
    ];
    const result = forgetList({ contact: "pat@example.com", accountId: account, visits: tied, leads: [lead({ leadId: "lead-1", visitId: "s_1" })] });
    assert.deepEqual(result, { visitIds: ["s_1", "s_2", "s_3"], leadIds: ["lead-1"], conversationIds: ["chat-1", "chat-2", "chat-3"] });
  });

  it("56 · a phone number finds them however it is written", () => {
    assert.deepEqual(forgetList({ contact: "+1 (902) 555 0142", accountId: account, visits, leads }), {
      visitIds: ["s_4"], leadIds: ["lead-3"], conversationIds: ["chat-4"],
    });
  });

  it("56 · another account's records of the same person are not touched", () => {
    const result = forgetList({ contact: "pat@example.com", accountId: "other-realty", visits, leads });
    assert.deepEqual(result, { visitIds: ["s_5"], leadIds: ["lead-4"], conversationIds: ["chat-5"] });
  });

  it("56 · a contact that isn't an email or phone number, or that we don't have, finds nothing", () => {
    const nothing = { visitIds: [], leadIds: [], conversationIds: [] };
    for (const contact of ["", "Pat Sample", "555-0142", "nobody@example.com"]) {
      assert.deepEqual(forgetList({ contact, accountId: account, visits, leads }), nothing);
    }
  });
});

// ── the spec's own worked example (section 7.2) ──

describe("the worked example: two visits by one person", () => {
  const HOME = "Rehearsal Realty";
  const site: Site = { siteId: "st_rehearsal", accountId: "rehearsal-realty", hosts: ["rehearsalrealty.ca"] };
  const WED = Date.UTC(2027, 0, 6, 16, 5, 0); // 12:05 PM in Halifax
  const link: LinkTag = { source: "facebook", medium: "post", content: POST_A };
  const run = (steps: [number, Partial<Hit>][], visitId: string): Visit => {
    let current: Visit | null = null;
    for (const [now, over] of steps) {
      current = applyHit(current, hit({ siteId: site.siteId, visit: visitId, device: "phone", ...over }), { now, site, posts: POSTS });
    }
    if (current === null) assert.fail("no hits given");
    return current;
  };
  const mondayVisit = () => run([
    [T0, { path: `/p/${POST_A}`, title: TITLE_A, link }],
    [T0 + 48_000, { type: "leave", path: `/p/${POST_A}`, seconds: 48 }],
    [T0 + 48_000, { path: "/selling", title: "Selling" }],
    [T0 + 138_000, { type: "leave", path: "/selling", seconds: 90 }],
  ], "s_monday");
  const wednesdayVisit = (): Visit => ({
    ...run([
      [WED, { path: "/", title: HOME }],
      [WED + 20_000, { type: "leave", path: "/", seconds: 20 }],
      [WED + 3 * MINUTE, { path: `/p/${POST_B}`, title: TITLE_B }],
      [WED + 3 * MINUTE + 65_000, { type: "leave", path: `/p/${POST_B}`, seconds: 65 }],
    ], "s_wednesday"),
    conversationIds: ["chat-1"],
  });
  const events: ChatEvent[] = [
    said("chat_start", WED + MINUTE), said("topic_matched", WED + 90_000, { subject: "Timing the sale" }),
    said("content_served", WED + 2 * MINUTE, { itemId: POST_B, subject: "Preparing to sell" }),
    said("booking_offered", WED + 5 * MINUTE), said("booking_made", WED + 6 * MINUTE),
  ];
  const booking = lead({ accountId: site.accountId, visitId: "s_wednesday", createdAt: WED + 6 * MINUTE });

  it("39, 40 · Monday's visit from the Facebook link gives the record in the spec", () => {
    assert.deepEqual(visitRecord(mondayVisit(), { items: ITEMS, chat: events }), {
      visit: "s_monday", visitor: VISITOR, startedAt: T0, lastAt: T0 + 138_000, device: "phone",
      entry: { kind: "post_link", postId: POST_A, postTitle: "Is winter a bad time to sell?", place: "post", source: "facebook" },
      landing: "/p/7c1e4b0a9d2f4e6f8a3b5c7d9e1f2a4b?utm_source=facebook&utm_medium=post&utm_content=7c1e4b0a9d2f4e6f8a3b5c7d9e1f2a4b",
      leadId: null,
      pages: [
        { at: T0, path: `/p/${POST_A}`, title: TITLE_A, seconds: 48, itemId: POST_A, subject: "Timing the sale" },
        { at: T0 + 48_000, path: "/selling", title: "Selling", seconds: 90, itemId: "pg_selling", subject: "Preparing to sell" },
      ],
      morePages: 0, seconds: 138,
      subjects: [{ subject: "Preparing to sell", views: 1, seconds: 90 }, { subject: "Timing the sale", views: 1, seconds: 48 }],
      taps: [], formSentAt: null, chat: null,
    });
  });

  it("41 to 44 · Wednesday's visit shows the chat, the post it showed being opened, and the booking", () => {
    const result = visitRecord(wednesdayVisit(), { items: ITEMS, chat: events });
    assert.equal(result.entry.kind, "unknown");
    assert.equal(result.pages.length, 2);
    assert.equal(result.seconds, 85);
    assert.deepEqual(result.chat, {
      conversations: 1, subjects: ["Timing the sale"], situations: [], unanswered: [], offers: 1,
      shown: [{ at: WED + 2 * MINUTE, itemId: POST_B, title: TITLE_B, subject: "Preparing to sell", openedAt: WED + 3 * MINUTE }],
      result: "booking",
    });
  });

  it("36, 46 to 52 · once the booking is tied to both visits, the week's stats match the spec", () => {
    const linked = linkLead([mondayVisit(), wednesdayVisit()], booking);
    const records = linked.map((v) => visitRecord(v, { items: ITEMS, chat: events }));
    assert.deepEqual(records.map((r) => r.leadId), ["lead-1", "lead-1"]);
    const stats = visitorStats(records, { from: Date.UTC(2027, 0, 4, 4), to: Date.UTC(2027, 0, 11, 4) });
    assert.equal(stats.visits, 2);
    assert.equal(stats.people, 1);
    assert.equal(stats.returning, 1);
    assert.equal(stats.pages, 4);
    assert.equal(stats.seconds, 223);
    assert.equal(stats.leads, 1);
    assert.deepEqual(stats.sources, [{ label: "facebook", people: 1 }]);
    assert.deepEqual(stats.subjects, [
      { subject: "Preparing to sell", people: 1, views: 2, seconds: 155, shown: 1, leads: 1 },
      { subject: "Timing the sale", people: 1, views: 1, seconds: 48, shown: 0, leads: 1 },
    ]);
    assert.equal(stats.chat.chats, 1);
    assert.equal(stats.chat.shown, 1);
    assert.equal(stats.chat.opened, 1);
    assert.equal(stats.chat.bookings, 1);
  });
});
