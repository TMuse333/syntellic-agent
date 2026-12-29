import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { keepTold, entropyObject, objectState, nextOpen, visitorView, nudge, whyStats } from "../entropy";
import type { Ending, EntropyObject, LineStatus, ObjectLine, ObjectPart, Told, VisitorLine, WhyStats } from "../entropy";
import type { Entry, ItemRef, LeadRef, VisitRecord } from "../journey";

// ── the site object lives in the strategy app, so its shape is written out here ──
type AnswerKind = "facts" | "proof" | "agent";
interface SiteLine { questionId: string; text: string; publicText: string; kind: AnswerKind;
  itemIds: string[]; gatedItemIds: string[]; alsoAsked: string[] }
interface SitePart { situationId: string | null; title: string; parentId: string | null; lines: SiteLine[];
  gaps: { noContent: string[]; onlyBehindEmail: string[]; missing: "proof" | "agent" | null } }
interface SiteObject { owner: SitePart; situations: SitePart[] }

const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
/** Mon Jan 4 2027, 7:12 PM in Halifax. */
const MON = Date.UTC(2027, 0, 4, 23, 12, 0);
/** Wed Jan 6 2027, 12:05 PM in Halifax. */
const WED = Date.UTC(2027, 0, 6, 16, 5, 0);

// ── builders: the site ──
function siteLine(questionId: string, over: Partial<SiteLine> = {}): SiteLine {
  const text = over.text ?? `Question ${questionId}?`;
  return { questionId, publicText: text, kind: "facts", itemIds: [], gatedItemIds: [], alsoAsked: [], ...over, text };
}
function sitePart(situationId: string | null, title: string, parentId: string | null, lines: SiteLine[]): SitePart {
  return { situationId, title, parentId, lines, gaps: {
    noContent: lines.filter((l) => l.itemIds.length + l.gatedItemIds.length === 0).map((l) => l.questionId),
    onlyBehindEmail: lines.filter((l) => l.itemIds.length === 0 && l.gatedItemIds.length > 0).map((l) => l.questionId),
    missing: null } };
}
function item(id: string, situationId: string | null, over: Partial<ItemRef> = {}): ItemRef {
  return { id, title: `Title of ${id}`, subject: null, path: `/x/${id}`, situationId, gated: false, kind: "post", ...over };
}

const OWNER = sitePart(null, "About the owner", null, [
  siteLine("q_message", { text: "What happens if I message them?", itemIds: ["contact"] }),
  siteLine("q_like", { text: "What are they like to work with?", kind: "agent", itemIds: ["about"] }),
]);
const SELLING = sitePart("s_selling", "Selling", null, [
  siteLine("q_fix", { text: "What should I fix first?", itemIds: ["fixes", "selling"] }),
  siteLine("q_cost", { text: "What will it cost me?", gatedItemIds: ["guide"] }),
  siteLine("q_helped", { text: "Have they helped someone in my situation?", kind: "proof", itemIds: ["story"] }),
]);
const WINTER = sitePart("s_winter", "Selling in winter", "s_selling", [
  siteLine("q_winter", { text: "Is now a bad time to sell?", itemIds: ["winter"] }),
]);
const BUYING = sitePart("s_buying", "Buying", null, [
  siteLine("q_tour", { text: "How does a tour work?", itemIds: ["tour"] }),
  siteLine("q_fees", { text: "What are your fees?", alsoAsked: ["How much do you charge?"] }),
]);
/** The site of the spec's worked example. */
const EXAMPLE_SITE: SiteObject = { owner: OWNER, situations: [SELLING, WINTER] };
/** The same site with one more situation that has nothing to do with selling. */
const SITE: SiteObject = { owner: OWNER, situations: [SELLING, WINTER, BUYING] };
const ITEMS: ItemRef[] = [
  item("winter", "s_winter"), item("fixes", "s_selling"), item("selling", "s_selling", { kind: "page" }),
  item("guide", "s_selling", { kind: "guide", gated: true }), item("story", "s_selling"),
  item("tour", "s_buying"), item("contact", null, { kind: "page" }), item("about", null, { kind: "page" }),
];

// ── builders: what a person did ──
type Page = VisitRecord["pages"][number];
type Chat = NonNullable<VisitRecord["chat"]>;
/** A page view. `itemId` null is a page that isn't in the library. */
function page(itemId: string | null, at: number, seconds: number): Page {
  return { at, path: itemId === null ? "/other" : `/x/${itemId}`, title: itemId ?? "Other", seconds, itemId, subject: null };
}
function entry(over: Partial<Entry> = {}): Entry {
  return { kind: "unknown", postId: null, postTitle: null, place: null, source: null, ...over };
}
const fromPost = (postId: string): Entry =>
  entry({ kind: "post_link", postId, postTitle: `Title of ${postId}`, place: "post", source: "facebook" });
const fromSite = (source: string): Entry => entry({ kind: "referrer", source });
function chat(over: Partial<Chat> = {}): Chat {
  return { conversations: 1, subjects: [], situations: [], unanswered: [], offers: 0, shown: [], result: null, ...over };
}
const shownItem = (itemId: string, at: number): Chat["shown"][number] =>
  ({ at, itemId, title: `Title of ${itemId}`, subject: null, openedAt: null });
/** One visit. Unless a test says otherwise, its last hit is the end of its last page or its last tap. The chat isn't a hit. */
function visit(over: Partial<VisitRecord> & { startedAt: number }): VisitRecord {
  const pages = over.pages ?? [];
  return { visit: "s_visit0000000000001", visitor: "v_visitor00000000001",
    lastAt: Math.max(over.startedAt, ...pages.map((p) => p.at + p.seconds * SEC), ...(over.taps ?? []).map((t) => t.at)),
    device: "phone", entry: entry(), landing: "/", leadId: null, pages, morePages: 0,
    seconds: pages.reduce((sum, p) => sum + p.seconds, 0), subjects: [], taps: [], formSentAt: null, chat: null, ...over };
}
function lead(leadType: LeadRef["leadType"], createdAt: number, over: Partial<LeadRef> = {}): LeadRef {
  return { leadId: `lead_${leadType}`, accountId: "rehearsal-realty", visitId: "s_visit0000000000001", name: "Sam Sample",
    contact: "sam@example.com", leadType, createdAt, ...over };
}
function told(field: Told["field"], at: number, quote: string, value = quote): Told {
  return { field, value, quote, at };
}
/** The person's object, from as much or as little as a test gives. */
function build(over: Partial<Parameters<typeof entropyObject>[0]> & { records: VisitRecord[] }): EntropyObject {
  return entropyObject({ person: "person_1", site: SITE, leads: [], told: [], items: ITEMS, until: null, ...over });
}
/** A visit that starts with a chat about these situations, so their parts are open from the first moment. */
function talkedAbout(situationIds: string[], over: Partial<VisitRecord> = {}, chatOver: Partial<Chat> = {}): VisitRecord {
  return visit({ startedAt: MON, ...over,
    chat: chat({ situations: situationIds.map((situationId) => ({ situationId, at: MON })), ...chatOver }) });
}

// ── reading an object ──
const opened = (o: EntropyObject) => o.parts.map((p) => [p.situationId, p.openedBy, p.openedAt]);
const partIds = (o: EntropyObject) => o.parts.map((p) => p.situationId);
function lineOf(o: EntropyObject, questionId: string): ObjectLine {
  for (const p of o.parts) for (const l of p.lines) if (l.questionId === questionId) return l;
  throw new Error(`no line ${questionId}`);
}

// ── builders: finished objects, written by hand ──
/** One question. With status `behind_email` its only answer is a guide, so `onlyGuide` is true. */
function line(questionId: string, status: LineStatus, over: Partial<ObjectLine> = {}): ObjectLine {
  return { questionId, text: `Question ${questionId}?`, publicText: `Public ${questionId}?`, kind: "facts", status,
    seconds: status === "read" ? 20 : 0, itemIds: [], freeItemIds: [], onlyGuide: status === "behind_email", ...over };
}
/** A line with one free item, named after the question. */
function freeLine(questionId: string, status: LineStatus): ObjectLine {
  const id = `item_${questionId}`;
  return line(questionId, status, { freeItemIds: [id], itemIds: status === "read" ? [id] : [] });
}
function part(situationId: string | null, lines: ObjectLine[]): ObjectPart {
  return { situationId, title: situationId === null ? "About the owner" : `Title ${situationId}`,
    openedBy: situationId === null ? "site" : "chat", openedAt: MON, lines };
}
function object(over: Partial<EntropyObject> = {}): EntropyObject {
  const parts = over.parts ?? [part(null, [])];
  const byId = new Map(parts.flatMap((p) => p.lines).map((l) => [l.questionId, l]));
  return { person: "person_1", until: MON + DAY, parts, told: [], asked: [], steps: [],
    answered: [...byId.values()].filter((l) => l.status === "read").length, total: byId.size,
    ending: "left", lastItemId: null, ...over };
}

describe("keepTold", () => {
  it("62 · what someone told us stays when their words are in one of their messages", () => {
    const said = told("worry", MON, "stuck with two mortgages", "two mortgages at once");
    assert.deepEqual(keepTold([said], ["Hi there", "We don't want to be stuck with two mortgages."]), [said]);
  });

  it("62 · it is dropped when those words are in none of their messages", () => {
    assert.deepEqual(keepTold([told("worry", MON, "afraid of the market")], ["We don't want to be stuck with two mortgages."]), []);
    assert.deepEqual(keepTold([told("worry", MON, "two mortgages")], []), []);
  });

  it("62 · capital letters and extra spaces make no difference, on either side", () => {
    const a = told("worry", MON, "Stuck  With   TWO mortgages");
    assert.deepEqual(keepTold([a], ["not stuck with two mortgages"]), [a]);
    const b = told("timing", MON, "in the spring");
    assert.deepEqual(keepTold([b], ["Probably IN  THE   Spring"]), [b]);
  });

  it("62 · words that are only found by joining two messages together don't count", () => {
    assert.deepEqual(keepTold([told("timing", MON, "in the spring")], ["maybe in the", "spring"]), []);
  });

  it("62 · an entry with no words behind it, or only spaces, is dropped", () => {
    for (const quote of ["", " ", "   "]) {
      assert.deepEqual(keepTold([told("area", MON, quote, "Dartmouth")], ["I live in   Dartmouth"]), [], JSON.stringify(quote));
    }
  });

  it("62 · when they said two things on the same subject, the newest stays, whichever is listed first", () => {
    const older = told("timing", MON, "in the spring");
    const newer = told("timing", MON + MIN, "in the fall");
    const messages = ["in the spring", "actually in the fall"];
    assert.deepEqual(keepTold([older, newer], messages), [newer]);
    assert.deepEqual(keepTold([newer, older], messages), [newer]);
  });

  it("62 · a newer entry they never said doesn't push out an older one they did", () => {
    const said = told("timing", MON, "in the spring");
    const madeUp = told("timing", MON + MIN, "as soon as possible");
    assert.deepEqual(keepTold([said, madeUp], ["Probably in the spring"]), [said]);
  });

  it("62 · two entries on the same subject at the same moment: the later in the list stays", () => {
    const spring = told("timing", MON, "in the spring");
    const fall = told("timing", MON, "in the fall");
    const messages = ["in the spring, or in the fall"];
    assert.deepEqual(keepTold([spring, fall], messages), [fall]);
    assert.deepEqual(keepTold([fall, spring], messages), [spring]);
  });

  it("62 · things said on different subjects all stay, oldest first", () => {
    const area = told("area", MON, "Dartmouth");
    const timing = told("timing", MON + MIN, "in the spring");
    const worry = told("worry", MON + 2 * MIN, "two mortgages");
    assert.deepEqual(keepTold([worry, area, timing], ["Dartmouth, in the spring", "two mortgages"]), [area, timing, worry]);
  });
});

describe("entropyObject · how it ended and what counts", () => {
  it("63 · each kind of lead gives its ending, and no lead means they left", () => {
    const records = [visit({ startedAt: MON })];
    const endingFor = (leadType: LeadRef["leadType"]) => build({ records, leads: [lead(leadType, MON + MIN)] }).ending;
    assert.equal(endingFor("booking"), "booked");
    assert.equal(endingFor("website_form"), "form");
    assert.equal(endingFor("guide"), "guide");
    assert.equal(endingFor("nurture"), "contact");
    assert.equal(build({ records }).ending, "left");
  });

  it("63 · with several leads the strongest wins: booking, then form, then guide, then contact, in whatever order they came", () => {
    const records = [visit({ startedAt: MON })];
    const strongestFirst: [LeadRef["leadType"], Ending][] =
      [["booking", "booked"], ["website_form", "form"], ["guide", "guide"], ["nurture", "contact"]];
    for (let i = 0; i < strongestFirst.length; i++) {
      const types = strongestFirst.slice(i).map(([type]) => type);
      const ending = strongestFirst[i]![1];
      const inOrder = types.map((type, n) => lead(type, MON + (n + 1) * MIN));
      const backwards = [...types].reverse().map((type, n) => lead(type, MON + (n + 1) * MIN));
      for (const until of [null, MON + DAY]) {
        assert.equal(build({ records, leads: inOrder, until }).ending, ending);
        assert.equal(build({ records, leads: backwards, until }).ending, ending);
      }
    }
  });

  it("63 · with an end time given, a stronger lead made after it doesn't change the ending", () => {
    const records = [visit({ startedAt: MON })];
    const leads = [lead("guide", MON + MIN), lead("booking", WED)];
    assert.equal(build({ records, leads, until: MON + DAY }).ending, "guide");
  });

  it("64 · a given end time is used as it is, even after they reached out", () => {
    const records = [visit({ startedAt: MON, pages: [page("about", MON, 5), page("about", MON + 5 * MIN, 20)] })];
    const o = build({ records, leads: [lead("booking", MON + MIN)], until: MON + 10 * MIN });
    assert.equal(o.until, MON + 10 * MIN);
    assert.equal(lineOf(o, "q_like").seconds, 25);
  });

  it("64 · with no end time given, it ends at the first lead of the type that gave the ending, in whatever order they are listed", () => {
    const records = [visit({ startedAt: MON })];
    const leads = [lead("guide", MON + MIN), lead("booking", MON + 5 * MIN), lead("booking", MON + 9 * MIN, { leadId: "lead_booking_2" }), lead("nurture", MON + 12 * MIN)];
    for (const list of [leads, [...leads].reverse()]) {
      const o = build({ records, leads: list });
      assert.equal(o.ending, "booked");
      assert.equal(o.until, MON + 5 * MIN);
    }
  });

  it("64 · someone who gets a guide on Monday and books on Wednesday ends as \"booked\", and what they read in between counts", () => {
    const records = [
      visit({ startedAt: MON, pages: [page("contact", MON, 20)] }),
      visit({ visit: "s_visit0000000000002", startedAt: WED, pages: [page("about", WED, 30)] }),
    ];
    const o = build({ records, leads: [lead("guide", MON + MIN), lead("booking", WED + 2 * MIN)] });
    assert.equal(o.ending, "booked");
    assert.equal(o.until, WED + 2 * MIN);
    assert.equal(lineOf(o, "q_like").status, "read");
    assert.equal(o.answered, 2);
  });

  it("64 · with no end time and no lead, it ends 1 ms after the newest hit of any visit", () => {
    const first = visit({ startedAt: MON, lastAt: MON + 3 * MIN });
    const second = visit({ visit: "s_visit0000000000002", startedAt: WED, lastAt: WED + 7 * MIN });
    assert.equal(build({ records: [first, second] }).until, WED + 7 * MIN + 1);
    assert.equal(build({ records: [second, first] }).until, WED + 7 * MIN + 1);
  });

  it("64 · chatting on after the last page still counts, and moves the end to 1 ms after the newest thing in the chat", () => {
    const at = MON + 10 * MIN;
    const after = (inChat: Partial<Chat>, said: Told[] = []) =>
      build({ records: [visit({ startedAt: MON, pages: [page(null, MON, 5)], chat: chat(inChat) })], told: said });
    const asked = after({ unanswered: [{ question: "Can I bring my dog?", at }] });
    assert.deepEqual([asked.until, asked.asked], [at + 1, ["Can I bring my dog?"]]);
    const shown = after({ shown: [shownItem("about", at)] });
    assert.deepEqual([shown.until, lineOf(shown, "q_like").status], [at + 1, "shown"]);
    const matched = after({ situations: [{ situationId: "s_buying", at }] });
    assert.deepEqual([matched.until, partIds(matched)], [at + 1, [null, "s_buying"]]);
    const worry = told("worry", at, "two mortgages");
    const said = after({}, [worry]);
    assert.deepEqual([said.until, said.told], [at + 1, [worry]]);
  });

  it("64 · a lead made exactly at the end time counts, and one made a moment later doesn't", () => {
    const records = [visit({ startedAt: MON })];
    const at = MON + MIN;
    assert.equal(build({ records, leads: [lead("booking", at)], until: at }).ending, "booked");
    assert.equal(build({ records, leads: [lead("booking", at)], until: at - 1 }).ending, "left");
  });

  it("64 · a page opened before the end time counts with all its seconds, and one opened exactly at it doesn't count", () => {
    const at = MON + MIN;
    const records = [visit({ startedAt: MON, pages: [page(null, MON, 5), page("about", at, 20)] })];
    const before = build({ records, until: at + 1 });
    assert.equal(lineOf(before, "q_like").status, "read");
    assert.equal(lineOf(before, "q_like").seconds, 20);
    assert.equal(before.lastItemId, "about");
    const exactly = build({ records, until: at });
    assert.equal(lineOf(exactly, "q_like").status, "not_seen");
    assert.equal(lineOf(exactly, "q_like").seconds, 0);
    assert.equal(exactly.lastItemId, null);
  });

  it("64 · reading on after they reached out never counts", () => {
    const records = [visit({ startedAt: MON, pages: [page("contact", MON, 30), page("about", MON + 5 * MIN, 60)] })];
    const o = build({ records, leads: [lead("booking", MON + 2 * MIN)] });
    assert.equal(o.answered, 1);
    assert.equal(lineOf(o, "q_like").status, "not_seen");
    assert.equal(o.lastItemId, "contact");
  });

  it("64 · something the chatbot showed before the end time counts, and exactly at it doesn't", () => {
    const at = MON + MIN;
    const records = [visit({ startedAt: MON, chat: chat({ shown: [shownItem("about", at)] }) })];
    assert.equal(lineOf(build({ records, until: at + 1 }), "q_like").status, "shown");
    assert.equal(lineOf(build({ records, until: at }), "q_like").status, "not_seen");
  });

  it("64 · questions asked and situations matched in the chat after the end time don't count", () => {
    const records = [visit({ startedAt: MON, chat: chat({
      situations: [{ situationId: "s_buying", at: MON + 10 * MIN }],
      unanswered: [{ question: "Do you work weekends?", at: MON + 10 * MIN }] }) })];
    const o = build({ records, until: MON + 5 * MIN });
    assert.deepEqual(partIds(o), [null]);
    assert.deepEqual(o.asked, []);
  });

  it("64 · what they told the chatbot counts before the end time, not at it", () => {
    const at = MON + MIN;
    const before = told("area", at - 1, "Dartmouth");
    const exactly = told("timing", at, "in the spring");
    const o = build({ records: [visit({ startedAt: MON })], told: [before, exactly], until: at });
    assert.deepEqual(o.told, [before]);
  });

  it("64 · a step taken counts before the end time, not at it", () => {
    const at = MON + MIN;
    const records = [visit({ startedAt: MON, taps: [{ tap: "step", at: at - 1, ref: "step_a" }, { tap: "step", at, ref: "step_b" }] })];
    assert.deepEqual(build({ records, until: at }).steps, ["step_a"]);
  });

  it("64 · a visit that starts after the end time, or exactly at it, doesn't count at all", () => {
    const monday = visit({ startedAt: MON, pages: [page("about", MON, 20)] });
    const wednesday = visit({ visit: "s_visit0000000000002", startedAt: WED, entry: fromPost("tour"), pages: [page("tour", WED, 40)] });
    for (const until of [MON + 5 * MIN, WED]) {
      assert.deepEqual(build({ records: [monday, wednesday], until }), build({ records: [monday], until }));
    }
    assert.deepEqual(partIds(build({ records: [monday, wednesday], until: WED })), [null]);
    assert.deepEqual(partIds(build({ records: [monday, wednesday], until: WED + 1 })), [null, "s_buying"]);
  });
});

describe("entropyObject · which parts open", () => {
  it("65 · someone who only typed the address gets the owner part, open from the start of their first visit", () => {
    const o = build({ records: [visit({ startedAt: MON, pages: [page(null, MON, 5)] })] });
    assert.deepEqual(opened(o), [[null, "site", MON]]);
    assert.equal(o.parts[0]!.title, "About the owner");
    assert.deepEqual(o.parts[0]!.lines.map((l) => l.questionId), ["q_message", "q_like"]);
    assert.equal(o.person, "person_1");
  });

  it("65 · the owner part comes first and dates from the first visit, even when the visits are listed newest first", () => {
    const monday = visit({ startedAt: MON, entry: fromPost("winter"), pages: [page("winter", MON, 5)] });
    const wednesday = visit({ visit: "s_visit0000000000002", startedAt: WED, pages: [page(null, WED, 5)] });
    const o = build({ records: [wednesday, monday] });
    assert.deepEqual(opened(o)[0], [null, "site", MON]);
  });

  it("65 · a person with no visits at all is an error", () => {
    assert.throws(() => build({ records: [] }), RangeError);
    assert.throws(() => build({ records: [], until: MON }), RangeError);
  });

  it("65 · a person whose visits all start at or after the end time is an error too", () => {
    const records = [visit({ startedAt: MON }), visit({ visit: "s_visit0000000000002", startedAt: WED })];
    assert.throws(() => build({ records, until: MON - 1 }), RangeError);
    assert.throws(() => build({ records, until: MON }), RangeError);
    assert.deepEqual(opened(build({ records, until: MON + 1 })), [[null, "site", MON]]);
  });

  it("66 · coming in on a post opens that post's situation at the start of the visit, however short the read", () => {
    for (const kind of ["post_link", "post_said"] as const) {
      const o = build({ records: [visit({ startedAt: MON, entry: { ...fromPost("tour"), kind }, pages: [page(null, MON, 2)] })] });
      assert.deepEqual(opened(o), [[null, "site", MON], ["s_buying", "entry", MON]], kind);
    }
  });

  it("66 · coming in on a post that belongs to no situation, or isn't in the library, opens nothing", () => {
    for (const postId of ["about", "not_in_library"]) {
      const o = build({ records: [visit({ startedAt: MON, entry: fromPost(postId), pages: [page(null, MON, 5)] })] });
      assert.deepEqual(partIds(o), [null], postId);
    }
  });

  it("66 · coming from a search engine opens the situation of the page they landed on", () => {
    for (const source of ["google", "bing.com", "duckduckgo.com", "cn.bing.com", "html.duckduckgo.com"]) {
      const o = build({ records: [visit({ startedAt: MON, entry: fromSite(source), pages: [page("tour", MON, 3)] })] });
      assert.deepEqual(opened(o), [[null, "site", MON], ["s_buying", "entry", MON]], source);
    }
  });

  it("66 · from a search engine only the first page counts as the way in, not a later one", () => {
    const records = [visit({ startedAt: MON, entry: fromSite("google"), pages: [page(null, MON, 3), page("tour", MON + 3 * SEC, 3)] })];
    assert.deepEqual(partIds(build({ records })), [null]);
  });

  it("66 · a link that is only labelled \"google\" isn't a visit from the search engine", () => {
    const records = [visit({ startedAt: MON, entry: entry({ kind: "tagged", place: "cpc", source: "google" }), pages: [page("tour", MON, 3)] })];
    assert.deepEqual(partIds(build({ records })), [null]);
  });

  it("66 · a situation that comes up in the chat opens at that moment", () => {
    const records = [visit({ startedAt: MON, chat: chat({ situations: [{ situationId: "s_buying", at: MON + 2 * MIN }] }) })];
    assert.deepEqual(opened(build({ records })), [[null, "site", MON], ["s_buying", "chat", MON + 2 * MIN]]);
  });

  it("66 · 14 seconds of reading about a situation doesn't open it, 15 does", () => {
    const after = (seconds: number) => build({ records: [visit({ startedAt: MON, pages: [page(null, MON, 5), page("tour", MON + 5 * SEC, seconds)] })] });
    assert.deepEqual(opened(after(14)), [[null, "site", MON]]);
    assert.deepEqual(opened(after(15)), [[null, "site", MON], ["s_buying", "read", MON + 5 * SEC]]);
  });

  it("66 · the 15 seconds add up over a situation's pages, and it opens at the start of the page that got there", () => {
    const records = [visit({ startedAt: MON, pages: [page("fixes", MON, 8), page("selling", MON + 8 * SEC, 7), page("story", MON + 15 * SEC, 30)] })];
    assert.deepEqual(opened(build({ records })), [[null, "site", MON], ["s_selling", "read", MON + 8 * SEC]]);
  });

  it("66 · the 15 seconds add up over visits too, whichever visit is listed first", () => {
    const monday = visit({ startedAt: MON, pages: [page("tour", MON, 10)] });
    const wednesday = visit({ visit: "s_visit0000000000002", startedAt: WED, pages: [page("tour", WED, 5)] });
    for (const records of [[monday, wednesday], [wednesday, monday]]) {
      assert.deepEqual(opened(build({ records })), [[null, "site", MON], ["s_buying", "read", WED]]);
    }
  });

  it("66 · seconds spent on two different situations aren't added together, not even a niche one and its parent", () => {
    for (const [first, second] of [["tour", "fixes"], ["winter", "fixes"]] as const) {
      const records = [visit({ startedAt: MON, pages: [page(first, MON, 10), page(second, MON + 10 * SEC, 10)] })];
      assert.deepEqual(partIds(build({ records })), [null], first);
    }
  });

  it("66 · what counts is which situation the item itself belongs to, not which questions list it", () => {
    const site: SiteObject = { owner: OWNER, situations: [sitePart("s_a", "A", null, [siteLine("q_a", { itemIds: ["listed"] })])] };
    const items = [item("listed", null), item("belongs", "s_a")];
    const after = (itemId: string) => partIds(build({ site, items, records: [visit({ startedAt: MON, pages: [page(itemId, MON, 60)] })] }));
    assert.deepEqual(after("listed"), [null]);
    assert.deepEqual(after("belongs"), [null, "s_a"]);
  });

  it("66 · a situation opens once, by whichever happened first", () => {
    const pages = [page(null, MON, 60), page("tour", MON + MIN, 60)];
    const readFirst = build({ records: [visit({ startedAt: MON, pages, chat: chat({ situations: [{ situationId: "s_buying", at: MON + 90 * SEC }] }) })] });
    assert.deepEqual(opened(readFirst), [[null, "site", MON], ["s_buying", "read", MON + MIN]]);
    const chatFirst = build({ records: [visit({ startedAt: MON, pages, chat: chat({ situations: [{ situationId: "s_buying", at: MON + 30 * SEC }] }) })] });
    assert.deepEqual(opened(chatFirst), [[null, "site", MON], ["s_buying", "chat", MON + 30 * SEC]]);
  });

  it("66 · at the same moment, the way in comes before the chat and the chat before reading", () => {
    const entryAndRead = build({ records: [visit({ startedAt: MON, entry: fromPost("tour"), pages: [page("tour", MON, 40)] })] });
    assert.deepEqual(opened(entryAndRead), [[null, "site", MON], ["s_buying", "entry", MON]]);
    const chatAndRead = build({ records: [visit({ startedAt: MON, pages: [page("tour", MON, 40)], chat: chat({ situations: [{ situationId: "s_buying", at: MON }] }) })] });
    assert.deepEqual(opened(chatAndRead), [[null, "site", MON], ["s_buying", "chat", MON]]);
  });

  it("66 · three situations opened at the same moment stand in the order way in, chat, reading", () => {
    const site: SiteObject = { owner: OWNER, situations: [
      sitePart("s_read", "Read", null, []), sitePart("s_chat", "Chat", null, []), sitePart("s_entry", "Entry", null, [])] };
    const items = [item("i_read", "s_read"), item("i_entry", "s_entry")];
    const records = [visit({ startedAt: MON, entry: fromPost("i_entry"), pages: [page("i_read", MON, 40)],
      chat: chat({ situations: [{ situationId: "s_chat", at: MON }] }) })];
    assert.deepEqual(opened(build({ site, items, records })),
      [[null, "site", MON], ["s_entry", "entry", MON], ["s_chat", "chat", MON], ["s_read", "read", MON]]);
  });

  it("67 · opening a niche situation first opens its parents, the topmost first, at the same time", () => {
    const site: SiteObject = { owner: OWNER, situations: [
      sitePart("s_low", "Low", "s_mid", []), sitePart("s_mid", "Mid", "s_top", []), sitePart("s_top", "Top", null, [])] };
    const at = MON + 2 * MIN;
    const records = [visit({ startedAt: MON, chat: chat({ situations: [{ situationId: "s_low", at }] }) })];
    assert.deepEqual(opened(build({ site, records })),
      [[null, "site", MON], ["s_top", "parent", at], ["s_mid", "parent", at], ["s_low", "chat", at]]);
  });

  it("67 · a parent that is already open stays as it was", () => {
    const records = [visit({ startedAt: MON, chat: chat({ situations: [
      { situationId: "s_selling", at: MON + MIN }, { situationId: "s_winter", at: MON + 2 * MIN }] }) })];
    assert.deepEqual(opened(build({ records })),
      [[null, "site", MON], ["s_selling", "chat", MON + MIN], ["s_winter", "chat", MON + 2 * MIN]]);
  });

  it("67 · a parent opened along with its niche isn't opened again when they get to it themselves", () => {
    const records = [visit({ startedAt: MON, entry: fromPost("winter"), pages: [page("winter", MON, 20), page("story", MON + 20 * SEC, 60)] })];
    assert.deepEqual(opened(build({ records })), [[null, "site", MON], ["s_selling", "parent", MON], ["s_winter", "entry", MON]]);
  });

  it("67 · opening a parent doesn't open the niche under it", () => {
    assert.deepEqual(partIds(build({ records: [talkedAbout(["s_selling"])] })), [null, "s_selling"]);
  });

  it("67 · parts stay in the order they were opened, not the order the site lists them", () => {
    const records = [visit({ startedAt: MON, chat: chat({ situations: [
      { situationId: "s_buying", at: MON + MIN }, { situationId: "s_selling", at: MON + 2 * MIN }] }) })];
    assert.deepEqual(partIds(build({ records })), [null, "s_buying", "s_selling"]);
  });

  it("67 · a situation the site doesn't have opens nothing", () => {
    const items = [...ITEMS, item("stray", "s_deleted")];
    const records = [visit({ startedAt: MON, entry: fromPost("stray"), pages: [page("stray", MON, 60)],
      chat: chat({ situations: [{ situationId: "s_unheard_of", at: MON + MIN }] }) })];
    assert.deepEqual(partIds(build({ items, records })), [null]);
  });

  it("67 · a parent the site doesn't have is skipped, and the situation still opens", () => {
    const site: SiteObject = { owner: OWNER, situations: [sitePart("s_low", "Low", "s_mid", []), sitePart("s_mid", "Mid", "s_deleted", [])] };
    assert.deepEqual(opened(build({ site, records: [talkedAbout(["s_low"])] })),
      [[null, "site", MON], ["s_mid", "parent", MON], ["s_low", "chat", MON]]);
  });

  it("67 · situations that are each other's parent don't make it hang, and each opens once", () => {
    const site: SiteObject = { owner: OWNER, situations: [
      sitePart("s_a", "A", "s_b", []), sitePart("s_b", "B", "s_a", []), sitePart("s_low", "Low", "s_a", []), sitePart("s_self", "Self", "s_self", [])] };
    const after = (situationId: string) => partIds(build({ site, records: [talkedAbout([situationId])] }));
    assert.deepEqual(after("s_a").sort(), [null, "s_a", "s_b"].sort());
    assert.deepEqual(after("s_self"), [null, "s_self"]);
    const low = after("s_low");
    assert.equal(low.at(-1), "s_low");
    assert.deepEqual([...low].sort(), [null, "s_a", "s_b", "s_low"].sort());
  });

  it("67 · the site they came from never opens a situation by itself", () => {
    for (const source of ["instagram", "facebook", "example.com", "notbing.com", "mail.google.com"]) {
      const records = [visit({ startedAt: MON, entry: fromSite(source), pages: [page("tour", MON, 3)] })];
      assert.deepEqual(partIds(build({ records })), [null], source);
    }
  });
});

describe("entropyObject · where each question stands", () => {
  it("68 · 14 seconds on a page doesn't count as read, 15 does", () => {
    const after = (seconds: number) => build({ records: [visit({ startedAt: MON, pages: [page("about", MON, seconds)] })] });
    const short = lineOf(after(14), "q_like");
    assert.equal(short.status, "shown");
    assert.equal(short.seconds, 14);
    const enough = lineOf(after(15), "q_like");
    assert.equal(enough.status, "read");
    assert.equal(enough.seconds, 15);
  });

  it("68 · the seconds add up over the different pages that answer the same question", () => {
    const l = lineOf(build({ records: [talkedAbout(["s_selling"], { pages: [page("fixes", MON, 7), page("selling", MON + 7 * SEC, 8)] })] }), "q_fix");
    assert.equal(l.status, "read");
    assert.equal(l.seconds, 15);
    assert.deepEqual(l.itemIds, ["fixes", "selling"]);
  });

  it("68 · the seconds add up over visits", () => {
    const l = lineOf(build({ records: [
      visit({ startedAt: MON, pages: [page("about", MON, 10)] }),
      visit({ visit: "s_visit0000000000002", startedAt: WED, pages: [page("about", WED, 5)] }),
    ] }), "q_like");
    assert.equal(l.status, "read");
    assert.equal(l.seconds, 15);
    assert.deepEqual(l.itemIds, ["about"]);
  });

  it("68 · a question lists the items they opened and, apart from that, all its free ones", () => {
    const o = build({ records: [talkedAbout(["s_selling"], { pages: [page("selling", MON, 90)] })] });
    assert.deepEqual(lineOf(o, "q_fix").itemIds, ["selling"]);
    assert.deepEqual(lineOf(o, "q_fix").freeItemIds, ["fixes", "selling"]);
    assert.deepEqual(lineOf(o, "q_helped").itemIds, []);
    assert.deepEqual(lineOf(o, "q_helped").freeItemIds, ["story"]);
    assert.deepEqual(lineOf(o, "q_cost").freeItemIds, []);
  });

  it("68 · reading a guide from behind the email counts as read too, but it isn't listed as free", () => {
    const l = lineOf(build({ records: [talkedAbout(["s_selling"], { pages: [page("guide", MON, 15)] })] }), "q_cost");
    assert.equal(l.status, "read");
    assert.equal(l.seconds, 15);
    assert.deepEqual(l.itemIds, ["guide"]);
    assert.deepEqual(l.freeItemIds, []);
    assert.equal(l.onlyGuide, true);
  });

  it("68 · seconds on a free item and on a guide add up for the same question", () => {
    const site: SiteObject = { owner: sitePart(null, "About the owner", null, [siteLine("q_both", { itemIds: ["free"], gatedItemIds: ["guide"] })]), situations: [] };
    const items = [item("free", null), item("guide", null, { kind: "guide", gated: true })];
    const l = lineOf(build({ site, items, records: [visit({ startedAt: MON, pages: [page("free", MON, 7), page("guide", MON + 7 * SEC, 8)] })] }), "q_both");
    assert.equal(l.status, "read");
    assert.equal(l.seconds, 15);
    assert.deepEqual(l.freeItemIds, ["free"]);
    assert.equal(l.onlyGuide, false);
  });

  it("68 · a question is marked as answered only by a guide when it has content and all of it is behind the email", () => {
    const o = build({ records: [talkedAbout(["s_selling", "s_buying"])] });
    assert.equal(lineOf(o, "q_cost").onlyGuide, true);
    assert.equal(lineOf(o, "q_fix").onlyGuide, false);
    assert.equal(lineOf(o, "q_fees").onlyGuide, false);
  });

  it("68 · tapping a guide button isn't opening the guide", () => {
    const l = lineOf(build({ records: [talkedAbout(["s_selling"], { taps: [{ tap: "guide", at: MON + MIN, ref: "guide" }] })] }), "q_cost");
    assert.equal(l.status, "behind_email");
    assert.deepEqual(l.itemIds, []);
  });

  it("69 · a page they opened counts as \"shown\" even when no time on it was recorded", () => {
    const l = lineOf(build({ records: [visit({ startedAt: MON, pages: [page("about", MON, 0)] })] }), "q_like");
    assert.equal(l.status, "shown");
    assert.equal(l.seconds, 0);
    assert.deepEqual(l.itemIds, ["about"]);
  });

  it("69 · something the chatbot put in front of them is \"shown\", even if they never opened it", () => {
    const l = lineOf(build({ records: [visit({ startedAt: MON, chat: chat({ shown: [shownItem("about", MON)] }) })] }), "q_like");
    assert.equal(l.status, "shown");
    assert.equal(l.seconds, 0);
    assert.deepEqual(l.itemIds, []);
  });

  it("69 · with nothing seen, a question is \"not seen yet\", \"behind the email\" or \"not made\", by what content it has", () => {
    const o = build({ records: [talkedAbout(["s_selling", "s_buying"])] });
    assert.equal(lineOf(o, "q_helped").status, "not_seen");
    assert.equal(lineOf(o, "q_cost").status, "behind_email");
    assert.equal(lineOf(o, "q_fees").status, "not_made");
  });

  it("69 · a question they asked that got no answer is \"asked\", whatever content it has", () => {
    const at = MON + MIN;
    const o = build({ records: [talkedAbout(["s_selling", "s_buying"], {}, { unanswered: [
      { question: "Have they helped someone in my situation?", at },
      { question: "What will it cost me?", at },
      { question: "What are your fees?", at }] })] });
    assert.equal(lineOf(o, "q_helped").status, "asked");
    assert.equal(lineOf(o, "q_cost").status, "asked");
    assert.equal(lineOf(o, "q_fees").status, "asked");
    assert.deepEqual(o.asked, []);
  });

  it("69 · it is recognised with other capitals, extra spaces, no question mark, or in one of its other wordings", () => {
    for (const question of ["what are your fees", "  What   ARE your fees?  ", "How much do you charge?", "how much  do you charge"]) {
      const o = build({ records: [talkedAbout(["s_buying"], {}, { unanswered: [{ question, at: MON + MIN }] })] });
      assert.equal(lineOf(o, "q_fees").status, "asked", question);
      assert.deepEqual(o.asked, [], question);
    }
  });

  it("69 · \"read\" and \"shown\" win over \"asked\"", () => {
    const status = (seconds: number) => lineOf(build({ records: [talkedAbout(["s_selling"], { pages: [page("story", MON, seconds)] },
      { unanswered: [{ question: "Have they helped someone in my situation?", at: MON + MIN }] })] }), "q_helped").status;
    assert.equal(status(15), "read");
    assert.equal(status(14), "shown");
  });

  it("70 · answered counts the questions they read about, total counts all that are open", () => {
    const o = build({ records: [talkedAbout(["s_selling"], { pages: [page("about", MON, 20), page("story", MON + 20 * SEC, 20), page("fixes", MON + 40 * SEC, 5)] })] });
    assert.equal(o.answered, 2);
    assert.equal(o.total, 5);
  });

  it("70 · a question that belongs to two open situations is listed and counted once, in the one opened first", () => {
    const shared = siteLine("q_shared", { itemIds: ["shared"] });
    const site: SiteObject = { owner: sitePart(null, "About the owner", null, []), situations: [
      sitePart("s_a", "A", null, [shared, siteLine("q_a")]), sitePart("s_b", "B", null, [shared])] };
    const o = build({ site, items: [item("shared", null)], records: [visit({ startedAt: MON, pages: [page("shared", MON, 20)],
      chat: chat({ situations: [{ situationId: "s_b", at: MON + MIN }, { situationId: "s_a", at: MON + 2 * MIN }] }) })] });
    assert.deepEqual(o.parts.map((p) => [p.situationId, p.lines.map((l) => l.questionId)]), [[null, []], ["s_b", ["q_shared"]], ["s_a", ["q_a"]]]);
    assert.equal(o.answered, 1);
    assert.equal(o.total, 2);
  });

  it("71 · questions that match nothing in the open parts are kept as first asked, each once however it was typed, in the order asked", () => {
    const o = build({ records: [talkedAbout(["s_buying"], {}, { unanswered: [
      { question: "Do you work Weekends?", at: MON + MIN },
      { question: "What are your fees?", at: MON + 2 * MIN },
      { question: "Can I bring my dog?", at: MON + 3 * MIN },
      { question: " do you  work weekends", at: MON + 4 * MIN }] })] });
    assert.deepEqual(o.asked, ["Do you work Weekends?", "Can I bring my dog?"]);
  });

  it("71 · over several visits it is the time that decides what was asked first, not how the visits are listed", () => {
    const asking = (question: string, startedAt: number, over: Partial<VisitRecord> = {}) =>
      visit({ startedAt, chat: chat({ unanswered: [{ question, at: startedAt }] }), ...over });
    const monday = asking("Do you work weekends?", MON);
    const wednesday = asking("Can I bring my dog?", WED, { visit: "s_visit0000000000002" });
    assert.deepEqual(build({ records: [wednesday, monday] }).asked, ["Do you work weekends?", "Can I bring my dog?"]);
  });

  it("71 · a question the site has under a situation that isn't open is kept there too", () => {
    const o = build({ records: [visit({ startedAt: MON, chat: chat({ unanswered: [{ question: "What are your fees?", at: MON + MIN }] }) })] });
    assert.deepEqual(partIds(o), [null]);
    assert.deepEqual(o.asked, ["What are your fees?"]);
  });

  it("71 · asking something new doesn't change the site's own list of questions", () => {
    const site = structuredClone(SITE);
    build({ site, records: [talkedAbout(["s_buying"], {}, { unanswered: [{ question: "Can I bring my dog?", at: MON + MIN }] })] });
    assert.deepEqual(site, SITE);
  });

  it("72 · steps taken are listed once each, in the order they were taken, and other taps aren't steps", () => {
    const records = [visit({ startedAt: MON, taps: [
      { tap: "step", at: MON + 1 * SEC, ref: "step_b" }, { tap: "call", at: MON + 2 * SEC, ref: null },
      { tap: "step", at: MON + 3 * SEC, ref: "step_a" }, { tap: "guide", at: MON + 4 * SEC, ref: "guide" },
      { tap: "step", at: MON + 5 * SEC, ref: "step_b" }] })];
    assert.deepEqual(build({ records }).steps, ["step_b", "step_a"]);
  });

  it("72 · the last item is that of the last page that has one, or none", () => {
    const pages = [page("tour", MON, 5), page("about", MON + 5 * SEC, 5), page(null, MON + 10 * SEC, 5)];
    assert.equal(build({ records: [visit({ startedAt: MON, pages })] }).lastItemId, "about");
    assert.equal(build({ records: [visit({ startedAt: MON, pages: [page(null, MON, 5)] })] }).lastItemId, null);
    const monday = visit({ startedAt: MON, pages });
    const wednesday = visit({ visit: "s_visit0000000000002", startedAt: WED, pages: [page("contact", WED, 5)] });
    assert.equal(build({ records: [wednesday, monday] }).lastItemId, "contact");
  });

  it("72 · what they told the chatbot comes back as it was given, oldest first", () => {
    const newer = told("timing", MON + 2 * MIN, "in the spring", "spring");
    const older = told("area", MON + MIN, "Dartmouth");
    const o = build({ records: [visit({ startedAt: MON, lastAt: MON + 5 * MIN })], told: [newer, older] });
    assert.deepEqual(o.told, [older, newer]);
  });
});

describe("the spec's worked example: one person's object", () => {
  const monday = visit({ startedAt: MON, entry: fromPost("winter"), pages: [page("winter", MON, 48), page("selling", MON + 48 * SEC, 90)] });
  const mondayEnd = MON + 138 * SEC;
  const worry = told("worry", WED + 3 * MIN, "we don't want to be stuck with two mortgages");
  const bookedAt = WED + 6 * MIN;
  const wednesday = visit({
    visit: "s_visit0000000000002", startedAt: WED, lastAt: bookedAt, device: "computer", leadId: "lead_booking",
    pages: [page("story", WED, 75), page("about", WED + 75 * SEC, 40)],
    chat: chat({ shown: [shownItem("fixes", WED + 4 * MIN)], offers: 1, result: "booking" }),
  });
  const booking = lead("booking", bookedAt, { visitId: "s_visit0000000000002" });
  const input = { person: "person_1", site: EXAMPLE_SITE, items: ITEMS };

  it("65-73 · after Monday: three parts open, 2 of 6 answered, and the client story is what to show next", () => {
    const o = entropyObject({ ...input, records: [monday], leads: [], told: [], until: mondayEnd });
    assert.deepEqual(opened(o), [[null, "site", MON], ["s_selling", "parent", MON], ["s_winter", "entry", MON]]);
    assert.equal(o.answered, 2);
    assert.equal(o.total, 6);
    assert.equal(o.ending, "left");
    assert.deepEqual(nextOpen(o), { questionId: "q_helped", itemId: "story" });
  });

  it("64 · Monday's object is the same when Wednesday's visit and booking are already known", () => {
    const then = entropyObject({ ...input, records: [monday], leads: [], told: [], until: mondayEnd });
    const later = entropyObject({ ...input, records: [monday, wednesday], leads: [booking], told: [worry], until: mondayEnd });
    assert.deepEqual(later, then);
  });

  it("63-72 · after Wednesday: 4 of 6 answered, booked, with their worry in their own words", () => {
    const o = entropyObject({ ...input, records: [monday, wednesday], leads: [booking], told: [worry], until: null });
    assert.deepEqual(o, {
      person: "person_1",
      until: bookedAt,
      parts: [
        { situationId: null, title: "About the owner", openedBy: "site", openedAt: MON, lines: [
          { questionId: "q_message", text: "What happens if I message them?", publicText: "What happens if I message them?", kind: "facts",
            status: "not_seen", seconds: 0, itemIds: [], freeItemIds: ["contact"], onlyGuide: false },
          { questionId: "q_like", text: "What are they like to work with?", publicText: "What are they like to work with?", kind: "agent",
            status: "read", seconds: 40, itemIds: ["about"], freeItemIds: ["about"], onlyGuide: false },
        ] },
        { situationId: "s_selling", title: "Selling", openedBy: "parent", openedAt: MON, lines: [
          { questionId: "q_fix", text: "What should I fix first?", publicText: "What should I fix first?", kind: "facts",
            status: "read", seconds: 90, itemIds: ["selling"], freeItemIds: ["fixes", "selling"], onlyGuide: false },
          { questionId: "q_cost", text: "What will it cost me?", publicText: "What will it cost me?", kind: "facts",
            status: "behind_email", seconds: 0, itemIds: [], freeItemIds: [], onlyGuide: true },
          { questionId: "q_helped", text: "Have they helped someone in my situation?", publicText: "Have they helped someone in my situation?", kind: "proof",
            status: "read", seconds: 75, itemIds: ["story"], freeItemIds: ["story"], onlyGuide: false },
        ] },
        { situationId: "s_winter", title: "Selling in winter", openedBy: "entry", openedAt: MON, lines: [
          { questionId: "q_winter", text: "Is now a bad time to sell?", publicText: "Is now a bad time to sell?", kind: "facts",
            status: "read", seconds: 48, itemIds: ["winter"], freeItemIds: ["winter"], onlyGuide: false },
        ] },
      ],
      told: [worry],
      asked: [],
      steps: [],
      answered: 4,
      total: 6,
      ending: "booked",
      lastItemId: "about",
    });
    const stillOpen = o.parts.flatMap((p) => p.lines).filter((l) => l.status !== "read").map((l) => l.text);
    assert.deepEqual(stillOpen, ["What happens if I message them?", "What will it cost me?"]);
  });

  it("63-70 · someone who reads only the winter post for 20 seconds: the same three parts, 1 of 6, left", () => {
    const records = [visit({ visitor: "v_visitor00000000002", startedAt: MON, entry: fromPost("winter"), pages: [page("winter", MON, 20)] })];
    const o = entropyObject({ ...input, person: "person_2", records, leads: [], told: [], until: null });
    assert.deepEqual(partIds(o), [null, "s_selling", "s_winter"]);
    assert.equal(o.answered, 1);
    assert.equal(o.total, 6);
    assert.equal(o.ending, "left");
  });

  it("80-82 · what that person would see after Monday: two covered, the client story next, then what's still open", () => {
    const o = entropyObject({ ...input, records: [monday], leads: [], told: [], until: mondayEnd });
    assert.deepEqual(visitorView(o, "yes").map((l) => [l.text, l.state, l.action, l.itemId]), [
      ["Is now a bad time to sell?", "covered", "read", "winter"],
      ["What should I fix first?", "covered", "read", "fixes"],
      ["Have they helped someone in my situation?", "next", "read", "story"],
      ["What will it cost me?", "open", "guide", null],
      ["What happens if I message them?", "open", "read", "contact"],
      ["What are they like to work with?", "open", "read", "about"],
    ]);
  });
});

describe("nextOpen", () => {
  it("73 · it looks at the newest part first and the owner part last", () => {
    const owner = part(null, [freeLine("o", "not_seen")]);
    const older = part("s_a", [freeLine("a", "not_seen")]);
    const newer = part("s_b", [freeLine("b", "not_seen")]);
    const nothingLeft = (p: ObjectPart) => ({ ...p, lines: p.lines.map((l) => ({ ...l, status: "read" as const })) });
    assert.deepEqual(nextOpen(object({ parts: [owner, older, newer] })), { questionId: "b", itemId: "item_b" });
    assert.deepEqual(nextOpen(object({ parts: [owner, older, nothingLeft(newer)] })), { questionId: "a", itemId: "item_a" });
    assert.deepEqual(nextOpen(object({ parts: [owner, nothingLeft(older), nothingLeft(newer)] })), { questionId: "o", itemId: "item_o" });
  });

  it("73 · inside a part it takes the first question that fits, whether they asked it or never got to it", () => {
    assert.deepEqual(nextOpen(object({ parts: [part(null, [freeLine("a", "read"), freeLine("b", "asked"), freeLine("c", "not_seen")])] })),
      { questionId: "b", itemId: "item_b" });
    assert.deepEqual(nextOpen(object({ parts: [part(null, [freeLine("a", "not_seen"), freeLine("b", "asked")])] })),
      { questionId: "a", itemId: "item_a" });
  });

  it("73 · a question with several free items gives the first one", () => {
    const parts = [part(null, [line("a", "not_seen", { freeItemIds: ["one", "two"] })])];
    assert.deepEqual(nextOpen(object({ parts })), { questionId: "a", itemId: "one" });
  });

  it("73 · something already shown is never repeated, and a question with nothing free to show is skipped", () => {
    const parts = [part(null, [freeLine("a", "shown"), line("b", "asked"), line("c", "behind_email"), line("d", "not_made"), freeLine("e", "not_seen")])];
    assert.deepEqual(nextOpen(object({ parts })), { questionId: "e", itemId: "item_e" });
  });

  it("73 · nothing left to show gives nothing", () => {
    const parts = [part(null, [freeLine("a", "read"), freeLine("b", "shown"), line("c", "behind_email"), line("d", "not_made"), line("e", "asked")])];
    assert.equal(nextOpen(object({ parts })), null);
    assert.equal(nextOpen(object({ parts: [part(null, [])] })), null);
  });
});

describe("whyStats", () => {
  /** One finished person: how it ended, and the parts they had with the status of each question. */
  function person(n: number, ending: Ending, parts: ObjectPart[], over: Partial<EntropyObject> = {}): EntropyObject {
    return object({ person: `person_${n}`, ending, parts, ...over });
  }
  const many = (count: number, ending: Ending, parts: ObjectPart[], from = 0) =>
    Array.from({ length: count }, (_, i) => person(from + i, ending, parts));
  function statOf(stats: WhyStats[], situationId: string | null): WhyStats {
    const found = stats.filter((s) => s.situationId === situationId);
    assert.equal(found.length, 1);
    return found[0]!;
  }

  it("74 · there is one entry per situation someone had open, most people first, and the owner part last", () => {
    const owner = part(null, []);
    const stats = whyStats([
      person(1, "left", [owner, part("s_a", []), part("s_b", [])]),
      person(2, "booked", [owner, part("s_b", [])]),
      person(3, "left", [owner]),
    ]);
    assert.deepEqual(stats.map((s) => [s.situationId, s.title, s.reachedOut, s.left]), [
      ["s_b", "Title s_b", 1, 1], ["s_a", "Title s_a", 0, 1], [null, "About the owner", 1, 2]]);
  });

  it("74 · situations with equally many people go A to Z by title", () => {
    const parts = [part(null, []), { ...part("s_a", []), title: "Renting" }, { ...part("s_b", []), title: "Buying" }];
    assert.deepEqual(whyStats([person(1, "left", parts)]).map((s) => s.title), ["Buying", "Renting", "About the owner"]);
  });

  it("74 · with no one to count there is nothing", () => {
    assert.deepEqual(whyStats([]), []);
  });

  it("74-78 · every ending except leaving counts as reaching out: one whole entry, worked out by hand", () => {
    const owner = (status: LineStatus) => [part(null, [line("q", status, { kind: "agent" })])];
    const stats = whyStats([
      person(1, "booked", owner("read"), { lastItemId: "b_item" }),
      person(2, "booked", owner("read"), { lastItemId: "a_item" }),
      person(3, "form", owner("read"), { lastItemId: "c_item" }),
      person(4, "guide", owner("shown"), { lastItemId: "c_item" }),
      person(5, "contact", owner("not_seen")),
      person(6, "left", owner("read"), { lastItemId: "a_item" }),
      person(7, "left", owner("shown")),
      person(8, "left", owner("asked")),
    ]);
    assert.deepEqual(stats, [{
      situationId: null, title: "About the owner", reachedOut: 5, left: 3, tooEarly: true,
      endings: { booked: 2, form: 1, guide: 1, contact: 1, left: 3 },
      lines: [{ questionId: "q", text: "Question q?", kind: "agent", readByReachedOut: 3, readByLeft: 1, openForLeft: 2 }],
      lastBefore: [{ itemId: "c_item", people: 2 }, { itemId: "a_item", people: 1 }, { itemId: "b_item", people: 1 }],
      asked: [],
    }]);
  });

  it("75 · each question counts who had read it, only among people who had that part open", () => {
    const owner = part(null, []);
    const a = (status: LineStatus) => part("s_a", [line("q", status)]);
    const stat = statOf(whyStats([
      person(1, "booked", [owner, a("read")]), person(2, "form", [owner, a("not_seen")]),
      person(3, "left", [owner, a("read")]), person(4, "left", [owner, a("shown")]), person(5, "left", [owner, a("behind_email")]),
      person(6, "left", [owner]),
    ]), "s_a");
    assert.deepEqual(stat.lines, [{ questionId: "q", text: "Question q?", kind: "facts", readByReachedOut: 1, readByLeft: 1, openForLeft: 2 }]);
  });

  it("75 · a question that belongs to two situations counts as read in both, wherever that person's object lists it", () => {
    const owner = part(null, []);
    const stats = whyStats([
      person(1, "booked", [owner, part("s_a", [line("q", "read")]), part("s_b", [])]),
      person(2, "left", [owner, part("s_b", [line("q", "not_seen")]), part("s_a", [])]),
      person(3, "left", [owner, part("s_a", [line("q", "read")]), part("s_b", [])]),
      person(4, "booked", [owner, part("s_a", [line("q", "read")])]),
    ]);
    const q = { questionId: "q", text: "Question q?", kind: "facts" };
    // s_a: 1 and 4 reached out, 2 and 3 left. s_b: only 1 reached out, since 4 never had it; 2 and 3 left.
    assert.deepEqual(statOf(stats, "s_a").lines, [{ ...q, readByReachedOut: 2, readByLeft: 1, openForLeft: 1 }]);
    assert.deepEqual(statOf(stats, "s_b").lines, [{ ...q, readByReachedOut: 1, readByLeft: 1, openForLeft: 1 }]);
    assert.deepEqual(statOf(stats, null).lines, []);
  });

  it("76 · the most telling question comes first, by share of people and not by head count", () => {
    // 1 reached out, 4 left. "tie": nobody read it, gap 0. "half": 1 of 1 against 2 of 4, gap 0.5. "all": 1 of 1 against 0 of 4, gap 1.
    const parts = (half: LineStatus, all: LineStatus) => [part(null, [line("tie", "not_seen"), line("half", half), line("all", all)])];
    const [stat] = whyStats([
      person(1, "booked", parts("read", "read")),
      ...many(2, "left", parts("read", "not_seen"), 10),
      ...many(2, "left", parts("not_seen", "not_seen"), 20),
    ]);
    assert.deepEqual(stat!.lines.map((l) => l.questionId), ["all", "half", "tie"]);
  });

  it("76 · questions with the same gap keep the order of the part", () => {
    const parts = [part(null, [line("z", "read"), line("m", "not_seen"), line("a", "read")])];
    const [stat] = whyStats([person(1, "booked", parts), person(2, "left", parts)]);
    assert.deepEqual(stat!.lines.map((l) => l.questionId), ["z", "m", "a"]);
  });

  it("76 · with the same gap, questions come in the order they first appear, going through the people as given", () => {
    const some = person(1, "left", [part(null, [line("b", "not_seen"), line("c", "not_seen")])]);
    const all = person(2, "left", [part(null, [line("a", "not_seen"), line("b", "not_seen"), line("c", "not_seen")])]);
    const order = (objects: EntropyObject[]) => whyStats(objects)[0]!.lines.map((l) => l.questionId);
    assert.deepEqual(order([some, all]), ["b", "c", "a"]);
    assert.deepEqual(order([all, some]), ["a", "b", "c"]);
  });

  it("76 · what the people who left read more than the others comes last, after what made no difference", () => {
    const parts = (leavers: LineStatus, reachers: LineStatus) => [part(null, [line("leavers", leavers), line("nobody", "not_seen"), line("reachers", reachers)])];
    const [stat] = whyStats([person(1, "booked", parts("not_seen", "read")), person(2, "left", parts("read", "not_seen"))]);
    assert.deepEqual(stat!.lines.map((l) => l.questionId), ["reachers", "nobody", "leavers"]);
  });

  it("76 · when nobody has left yet, or nobody has reached out, that share is 0 and the order still works", () => {
    const order = (ending: Ending, first: LineStatus, second: LineStatus) =>
      whyStats([person(1, ending, [part(null, [line("a", first), line("b", second)])])])[0]!.lines.map((l) => l.questionId);
    assert.deepEqual(order("booked", "not_seen", "read"), ["b", "a"]);
    assert.deepEqual(order("left", "read", "not_seen"), ["b", "a"]);
  });

  it("77 · it is too early to tell until 10 people reached out and 10 left, and the counts are there all the same", () => {
    const parts = [part(null, [line("q", "read")])];
    const after = (reachedOut: number, left: number) => whyStats([...many(reachedOut, "booked", parts), ...many(left, "left", parts, 100)])[0]!;
    assert.equal(after(9, 10).tooEarly, true);
    assert.equal(after(10, 9).tooEarly, true);
    assert.equal(after(10, 10).tooEarly, false);
    const early = after(9, 10);
    assert.equal(early.reachedOut, 9);
    assert.equal(early.left, 10);
    assert.equal(early.lines[0]!.readByReachedOut, 9);
    assert.equal(early.lines[0]!.readByLeft, 10);
  });

  it("77 · each situation is judged on its own people", () => {
    const owner = part(null, []);
    const a = part("s_a", []);
    const stats = whyStats([...many(10, "booked", [owner]), ...many(9, "left", [owner], 100), person(200, "left", [owner, a])]);
    assert.equal(statOf(stats, null).tooEarly, false);
    assert.equal(statOf(stats, "s_a").tooEarly, true);
  });

  it("78 · a situation's last things read come only from people who had that situation open", () => {
    const owner = part(null, []);
    const stats = whyStats([
      person(1, "booked", [owner, part("s_a", [])], { lastItemId: "x" }), person(2, "booked", [owner], { lastItemId: "y" }),
    ]);
    assert.deepEqual(statOf(stats, "s_a").lastBefore, [{ itemId: "x", people: 1 }]);
    assert.deepEqual(statOf(stats, null).lastBefore, [{ itemId: "x", people: 1 }, { itemId: "y", people: 1 }]);
  });

  it("78 · questions not on the list add up per question however they were typed, worded as first seen, most people first and then A to Z", () => {
    const parts = [part(null, [])];
    const [stat] = whyStats([
      person(1, "left", parts, { asked: ["Is parking free?", "Can I bring my dog?"] }),
      person(2, "booked", parts, { asked: ["do you work weekends"] }),
      person(3, "left", parts, { asked: ["Do you  work Weekends?"] }),
    ]);
    assert.deepEqual(stat!.asked, [
      { question: "do you work weekends", people: 2 }, { question: "Can I bring my dog?", people: 1 }, { question: "Is parking free?", people: 1 }]);
  });
});

describe("objectState", () => {
  const NOW = MON + DAY;
  const just = (o: EntropyObject) => objectState(o, NOW - MIN, NOW);
  const saidSomething = { told: [told("area", MON, "Dartmouth")] };
  const readOne = [part(null, [line("a", "read")])];

  it("79 · someone who just arrived, with only the owner part open, is \"new\"", () => {
    assert.equal(just(object({ parts: [part(null, [line("a", "not_seen")])] })), "new");
  });

  it("79 · once a situation is open it is \"open\"", () => {
    assert.equal(just(object({ parts: [part(null, [line("a", "not_seen")]), part("s_a", [line("b", "shown")])] })), "open");
  });

  it("79 · once a question is answered it is \"filling\", with or without a situation", () => {
    assert.equal(just(object({ parts: readOne })), "filling");
    assert.equal(just(object({ parts: [...readOne, part("s_a", [])] })), "filling");
  });

  it("79 · once they told the chatbot something, or asked something new, it is \"learning\", whatever they read", () => {
    assert.equal(just(object({ parts: readOne, ...saidSomething })), "learning");
    assert.equal(just(object({ parts: readOne, asked: ["Can I bring my dog?"] })), "learning");
    assert.equal(just(object(saidSomething)), "learning");
  });

  it("79 · asking a question that is on the list but got no answer makes it \"learning\" too", () => {
    assert.equal(just(object({ parts: [part(null, [line("a", "asked")])] })), "learning");
    assert.equal(just(object({ parts: [...readOne, part("s_a", [freeLine("b", "asked")])] })), "learning");
  });

  it("79 · exactly 30 quiet minutes isn't \"paused\" yet, a moment more is", () => {
    const o = object({ parts: readOne, ...saidSomething });
    assert.equal(objectState(o, NOW - 1_800_000, NOW), "learning");
    assert.equal(objectState(o, NOW - 1_800_001, NOW), "paused");
  });

  it("79 · coming back takes it out of \"paused\" with nothing else changed", () => {
    const o = object({ parts: readOne });
    assert.equal(objectState(o, MON, MON + DAY), "paused");
    assert.equal(objectState(o, MON + DAY, MON + DAY), "filling");
  });

  it("79 · someone who reached out in any way stays \"reached out\", however long ago", () => {
    for (const ending of ["booked", "form", "guide", "contact"] as Ending[]) {
      const o = object({ parts: readOne, ending, ...saidSomething });
      assert.equal(just(o), "reached_out", ending);
      assert.equal(objectState(o, MON, MON + 60 * DAY), "reached_out", ending);
    }
  });
});

describe("visitorView", () => {
  const states = (view: VisitorLine[]) => view.map((l) => [l.text, l.state]);

  it("80 · without a yes, only the owner's first four questions show, in their order, all simply open", () => {
    const view = visitorView(object({ parts: [
      part(null, [line("o1", "not_made"), freeLine("o2", "read"), freeLine("o3", "not_seen"), line("o4", "behind_email"), freeLine("o5", "not_seen")]),
      part("s_a", [freeLine("a", "read"), freeLine("b", "not_seen")])] }), "none");
    assert.deepEqual(states(view), [["Public o1?", "open"], ["Public o2?", "open"], ["Public o3?", "open"], ["Public o4?", "open"]]);
  });

  it("80 · at most two covered questions show, from the newest part first and the owner part last", () => {
    const owner = part(null, [freeLine("o", "read")]);
    const older = part("s_a", [freeLine("a1", "read"), freeLine("a2", "read")]);
    const newer = part("s_b", [freeLine("b", "read")]);
    assert.deepEqual(states(visitorView(object({ parts: [owner, older, newer] }), "yes")), [["Public b?", "covered"], ["Public a1?", "covered"]]);
    assert.deepEqual(states(visitorView(object({ parts: [owner, newer] }), "yes")), [["Public b?", "covered"], ["Public o?", "covered"]]);
  });

  it("80 · at most four questions that aren't covered show, after the covered ones", () => {
    const view = visitorView(object({ parts: [
      part(null, [freeLine("o", "not_seen")]),
      part("s_a", [freeLine("a1", "not_seen"), freeLine("a2", "not_seen"), freeLine("a3", "read"), freeLine("a4", "not_seen")]),
      part("s_b", [freeLine("b", "not_seen")])] }), "yes");
    assert.deepEqual(states(view), [["Public a3?", "covered"], ["Public b?", "next"], ["Public a1?", "open"], ["Public a2?", "open"], ["Public a4?", "open"]]);
  });

  it("80 · with nothing to read next, still only four of the questions that aren't covered show", () => {
    const o = object({ parts: [
      part(null, [line("o1", "not_made"), freeLine("o2", "shown"), line("o3", "not_made")]),
      part("s_a", [line("a1", "not_made"), freeLine("a2", "shown"), line("a3", "behind_email")])] });
    assert.equal(nextOpen(o), null);
    assert.deepEqual(states(visitorView(o, "yes")), [["Public a1?", "open"], ["Public a2?", "open"], ["Public a3?", "open"], ["Public o1?", "open"]]);
  });

  it("80 · a question that sits in two parts shows once, covered or not", () => {
    const shared = freeLine("shared", "read");
    const both = freeLine("both", "not_seen");
    const view = visitorView(object({ parts: [part(null, []), part("s_a", [shared, both]), part("s_b", [shared, both])] }), "yes");
    assert.deepEqual(states(view), [["Public shared?", "covered"], ["Public both?", "next"]]);
  });

  it("81 · the question to read next is the one nextOpen picks, moved to the front of those not covered", () => {
    const o = object({ parts: [part(null, [freeLine("o", "not_seen")]),
      part("s_a", [line("a1", "not_made"), freeLine("a2", "not_seen"), freeLine("a3", "not_seen")])] });
    assert.deepEqual(nextOpen(o), { questionId: "a2", itemId: "item_a2" });
    assert.deepEqual(states(visitorView(o, "yes")),
      [["Public a2?", "next"], ["Public a1?", "open"], ["Public a3?", "open"], ["Public o?", "open"]]);
  });

  it("81 · the question to read next always shows, even when four others come before it", () => {
    const o = object({ parts: [part(null, [freeLine("o", "not_seen")]),
      part("s_a", [line("a1", "not_made"), line("a2", "not_made"), line("a3", "not_made"), line("a4", "not_made")])] });
    assert.deepEqual(states(visitorView(o, "yes")),
      [["Public o?", "next"], ["Public a1?", "open"], ["Public a2?", "open"], ["Public a3?", "open"]]);
  });

  it("81 · when there is nothing to read next, the rest is simply open", () => {
    const view = visitorView(object({ parts: [part(null, [freeLine("a", "shown"), line("b", "not_made")])] }), "yes");
    assert.deepEqual(states(view), [["Public a?", "open"], ["Public b?", "open"]]);
  });

  it("82 · a question with something free leads to it, and one with no answer yet, or asked and unanswered, leads to the owner", () => {
    const view = visitorView(object({ parts: [part(null, [
      freeLine("done", "read"), line("next", "not_seen", { freeItemIds: ["one", "two"] }), freeLine("seen", "shown"), line("none", "not_made"), line("asked", "asked")])] }), "yes");
    assert.deepEqual(view, [
      { text: "Public done?", state: "covered", action: "read", itemId: "item_done" },
      { text: "Public next?", state: "next", action: "read", itemId: "one" },
      { text: "Public seen?", state: "open", action: "read", itemId: "item_seen" },
      { text: "Public none?", state: "open", action: "ask", itemId: null },
      { text: "Public asked?", state: "open", action: "ask", itemId: null },
    ]);
  });

  it("82 · a question they asked that has something free leads to it, not to the owner", () => {
    const view = visitorView(object({ parts: [part(null, [freeLine("a", "not_seen"), freeLine("b", "asked")])] }), "yes");
    assert.deepEqual(view, [
      { text: "Public a?", state: "next", action: "read", itemId: "item_a" },
      { text: "Public b?", state: "open", action: "read", itemId: "item_b" },
    ]);
  });

  it("82 · it leads to the first free item they haven't opened, or to the first one when they opened them all", () => {
    const itemFor = (status: LineStatus, itemIds: string[]) =>
      visitorView(object({ parts: [part(null, [line("a", status, { freeItemIds: ["one", "two", "three"], itemIds })])] }), "yes")[0]!.itemId;
    for (const status of ["read", "shown"] as LineStatus[]) {
      assert.equal(itemFor(status, ["one"]), "two", status);
      assert.equal(itemFor(status, ["two"]), "one", status);
      assert.equal(itemFor(status, ["one", "two", "three"]), "one", status);
    }
  });

  it("82 · a question answered only behind the email leads to the guide, also when they asked it or already read it", () => {
    const view = visitorView(object({ parts: [part(null, [
      line("a", "behind_email"), line("b", "asked", { onlyGuide: true }), line("c", "read", { onlyGuide: true, itemIds: ["guide"] })])] }), "yes");
    assert.deepEqual(view, [
      { text: "Public c?", state: "covered", action: "guide", itemId: null },
      { text: "Public a?", state: "open", action: "guide", itemId: null },
      { text: "Public b?", state: "open", action: "guide", itemId: null },
    ]);
  });

  it("82 · nothing else gets through: no seconds, no counts, none of the visitor's own words", () => {
    const view = visitorView(object({ parts: [part(null, [freeLine("a", "read"), freeLine("b", "not_seen"), line("c", "behind_email")])],
      told: [told("worry", MON, "stuck with two mortgages")], asked: ["Can I bring my dog?"], steps: ["step_a"] }), "yes");
    assert.equal(view.length, 3);
    for (const l of view) assert.deepEqual(Object.keys(l).sort(), ["action", "itemId", "state", "text"]);
    assert.doesNotMatch(JSON.stringify(view), /mortgages|dog|step_a|Question/);
  });
});

describe("nudge", () => {
  const vl = (text: string, state: VisitorLine["state"]): VisitorLine =>
    state === "open" ? { text, state, action: "ask", itemId: null } : { text, state, action: "read", itemId: `item_${text}` };
  const [c1, c2, next, o1, o2] = [vl("c1", "covered"), vl("c2", "covered"), vl("n", "next"), vl("o1", "open"), vl("o2", "open")] as
    [VisitorLine, VisitorLine, VisitorLine, VisitorLine, VisitorLine];
  const VIEW = [c1, c2, next, o1, o2];
  const NOW = MON + 60 * DAY;
  type Input = Parameters<typeof nudge>[0];
  /** A visitor on a computer for two minutes who may see a pop-up; each test changes one thing. */
  const ask = (trigger: Input["trigger"], over: Partial<Input> = {}) => nudge({ view: VIEW, trigger, device: "computer", secondsOnPage: 120,
    shownThisVisit: [], closedAt: null, now: NOW, chatOpen: false, reachedOut: false, consent: "yes", ...over });
  const TRIGGERS: Input["trigger"][] = ["page_end", "minute", "leaving"];

  it("83 · finishing a page, or a minute on it, offers the one thing to read next", () => {
    assert.deepEqual(ask("page_end"), { kind: "reading", lines: [next] });
    assert.deepEqual(ask("minute"), { kind: "reading", lines: [next] });
  });

  it("83 · leaving shows what they covered, the next thing to read, and one more that's open", () => {
    assert.deepEqual(ask("leaving"), { kind: "leaving", lines: [c1, c2, next, o1] });
  });

  it("83 · leaving with nothing to read next shows two open questions", () => {
    const o3 = vl("o3", "open");
    assert.deepEqual(ask("leaving", { view: [c1, o1, o2, o3] }), { kind: "leaving", lines: [c1, o1, o2] });
  });

  it("83 · leaving with everything covered still shows what they covered", () => {
    assert.deepEqual(ask("leaving", { view: [c1, c2] }), { kind: "leaving", lines: [c1, c2] });
  });

  it("83 · with nothing to read next, no reading pop-up; with nothing at all, no leaving pop-up", () => {
    assert.equal(ask("page_end", { view: [c1, o1] }), null);
    assert.equal(ask("minute", { view: [c1, o1] }), null);
    assert.equal(ask("leaving", { view: [] }), null);
  });

  it("83 · no pop-up of any kind without a yes, while the chat is open, or once they've reached out", () => {
    for (const trigger of TRIGGERS) {
      assert.equal(ask(trigger, { consent: "none" }), null, trigger);
      assert.equal(ask(trigger, { chatOpen: true }), null, trigger);
      assert.equal(ask(trigger, { reachedOut: true }), null, trigger);
    }
  });

  it("83 · each kind shows once per visit, and one kind doesn't use up the other", () => {
    assert.equal(ask("page_end", { shownThisVisit: ["reading"] }), null);
    assert.equal(ask("minute", { shownThisVisit: ["reading"] }), null);
    assert.equal(ask("leaving", { shownThisVisit: ["leaving"] }), null);
    assert.equal(ask("page_end", { shownThisVisit: ["leaving"] })?.kind, "reading");
    assert.equal(ask("leaving", { shownThisVisit: ["reading"] })?.kind, "leaving");
  });

  it("83 · closing it keeps it closed for 30 days, and on the 30th day it may show again", () => {
    for (const trigger of TRIGGERS) {
      assert.equal(ask(trigger, { closedAt: NOW - MIN }), null, trigger);
      assert.equal(ask(trigger, { closedAt: NOW - 30 * DAY + 1 }), null, trigger);
      assert.notEqual(ask(trigger, { closedAt: NOW - 30 * DAY }), null, trigger);
    }
  });

  it("83 · nothing in the first 15 seconds on a page", () => {
    assert.equal(ask("page_end", { secondsOnPage: 14 }), null);
    assert.equal(ask("leaving", { secondsOnPage: 14 }), null);
    assert.equal(ask("page_end", { secondsOnPage: 15 })?.kind, "reading");
    assert.equal(ask("leaving", { secondsOnPage: 15 })?.kind, "leaving");
  });

  it("83 · the minute pop-up needs the full 60 seconds", () => {
    assert.equal(ask("minute", { secondsOnPage: 59 }), null);
    assert.equal(ask("minute", { secondsOnPage: 60 })?.kind, "reading");
  });

  it("83 · a phone never gets the leaving pop-up, and still gets the reading one", () => {
    assert.equal(ask("leaving", { device: "phone" }), null);
    assert.equal(ask("page_end", { device: "phone" })?.kind, "reading");
    assert.equal(ask("minute", { device: "phone" })?.kind, "reading");
  });
});
