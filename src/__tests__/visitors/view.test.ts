import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { forgetPerson } from "../../lib/visitors/forget";
import type { SiteObject, SitePart } from "../../lib/visitors/entropy";
import { applyHit, linkLead } from "../../lib/visitors/journey";
import type { Hit, ItemRef, LeadRef, Visit } from "../../lib/visitors/journey";
import { MemoryVisitorStore } from "../../lib/visitors/store";
import { ago, minutes, peopleIn, visitorsView } from "../../lib/visitors/view";
import { SITE, T0 } from "./helpers";

const MIN = 60_000;
const DAY = 86_400_000;
const site = SITE;
const id = (prefix: "v" | "s", letter: string) => `${prefix}_${letter.repeat(16)}`;

/** A visit of a few pages, each on screen for some seconds. */
function visit(name: string, visitor: string, at: number, pages: [path: string, seconds: number][]): Visit {
  let made: Visit | null = null;
  let now = at;
  const base = { siteId: site.siteId, visitor: id("v", visitor), visit: id("s", name), link: null, from: null, seconds: null, tap: null, ref: null, device: "phone" } as const;
  for (const [path, seconds] of pages) {
    const page: Hit = { ...base, type: "page", path, title: path };
    made = applyHit(made, page, { now, site, posts: [] });
    now += seconds * 1000;
    made = applyHit(made, { ...page, type: "leave", seconds }, { now, site, posts: [] });
  }
  return made!;
}
const lead = (leadId: string, visitName: string, createdAt: number, more: Partial<LeadRef> = {}): LeadRef => ({
  leadId, accountId: site.accountId, visitId: id("s", visitName), name: "Jo Doe", contact: "jo@example.com", leadType: "website_form", createdAt, ...more,
});

const line = (questionId: string, itemIds: string[]) => ({ questionId, text: questionId, publicText: questionId, kind: "facts" as const, itemIds, gatedItemIds: [], alsoAsked: [] });
const sitePart = (situationId: string | null, lines: SitePart["lines"]): SitePart => ({
  situationId, parentId: null, title: situationId ?? "About the owner", lines, gaps: { noContent: [], onlyBehindEmail: [], missing: null },
});
const questions: SiteObject = { owner: sitePart(null, [line("who", ["page:/about"])]), situations: [sitePart("selling", [line("fix", ["page:/selling"]), line("cost", [])])] };
const items: ItemRef[] = [["/about", null], ["/selling", "selling"]].map(([path, situationId]) => ({
  id: `page:${path}`, title: path!, subject: path!, path: path!, situationId, gated: false, kind: "page",
}));
const view = (visits: Visit[], leads: LeadRef[] = [], more: Partial<Parameters<typeof visitorsView>[0]> = {}) =>
  visitorsView({ visits, leads, items, site: questions, chat: [], days: 7, now: T0 + 2 * DAY, ...more });

describe("the visits table", () => {
  it("shows each visit with that person's object as it stood after it, and what it added", () => {
    const monday = visit("a", "x", T0, [["/selling", 90]]);
    const tuesday = visit("b", "x", T0 + DAY, [["/about", 40], ["/selling", 5]]);
    const form = lead("l1", "b", tuesday.lastAt + 400);
    const { rows, stats, endings } = view(linkLead([monday, tuesday], form), [form]);
    assert.deepEqual(rows.map((row) => [row.stored.visit, row.object?.answered, row.object?.total, row.added, row.ended, row.name]), [
      [id("s", "b"), 2, 3, 1, "form", "Jo Doe"],
      [id("s", "a"), 1, 3, 1, "came_back", "Jo Doe"],
    ]);
    // Counting the rows by hand gives the same numbers.
    assert.equal(stats.visits, rows.length);
    assert.equal(stats.seconds, rows.reduce((sum, row) => sum + row.record.seconds, 0));
    assert.deepEqual(endings, { form: 1, came_back: 1 });
  });

  it("says who left, and who may still be there", () => {
    const now = T0 + DAY;
    const { rows } = view([visit("a", "x", T0, [["/selling", 5]]), visit("b", "y", now - 10 * MIN, [["/selling", 5]])], [], { now });
    assert.deepEqual(rows.map((row) => row.ended), ["here_now", "left"]);
  });

  it("lists every hit in the order it came", () => {
    let one = visit("a", "x", T0, [["/selling", 20], ["/about", 10]]);
    const tap: Hit = { siteId: site.siteId, visitor: one.visitor, visit: one.visit, type: "tap", path: "/about", title: "", link: null, from: null, seconds: null, tap: "guide", ref: "costs", device: "phone" };
    one = applyHit(one, tap, { now: T0 + 25_000, site, posts: [] });
    assert.deepEqual(view([one]).rows[0].hits.map((hit) => hit.what), [
      "Arrived on /selling", 'Page /selling "/selling", on screen 20 s', 'Page /about "/about", on screen 10 s', "Tapped guide (costs)",
    ]);
  });

  it("still shows the raw visits and the counts without the site's questions", () => {
    const { rows, why, stats } = view([visit("a", "x", T0, [["/selling", 90]])], [], { site: null });
    assert.equal(rows[0].object, null);
    assert.equal(rows[0].ended, "left");
    assert.equal(why, null);
    assert.equal(stats.visits, 1);
  });

  it("keeps to the period, but knows someone came before it", () => {
    const { rows, stats } = view([visit("a", "x", T0 - 30 * DAY, [["/selling", 90]]), visit("b", "x", T0, [["/about", 20]])]);
    assert.deepEqual(rows.map((row) => row.stored.visit), [id("s", "b")]);
    assert.equal(rows[0].object?.answered, 2);
    assert.equal(rows[0].added, 1);
    assert.equal(stats.returning, 1);
  });

  it("cuts a very long table, and counts all of it", () => {
    const many = Array.from({ length: 230 }, (_none, i) => {
      const one = visit("a", "x", T0 + i * MIN, [["/selling", 1]]);
      return { ...one, visit: `s_${String(i).padStart(16, "0")}`, visitor: `v_${String(i).padStart(16, "0")}` };
    });
    const { rows, notShown, stats, endings } = view(many);
    assert.deepEqual([rows.length, notShown, stats.visits, endings.left], [200, 30, 230, 230]);
  });

  it("puts people who reached out beside those who left", () => {
    const reached = visit("a", "x", T0, [["/selling", 90]]);
    const form = lead("l1", "a", reached.lastAt + 1);
    const { why } = view([...linkLead([reached], form), visit("b", "y", T0, [["/selling", 20]])], [form]);
    assert.deepEqual(why?.map((part) => [part.title, part.reachedOut, part.left, part.tooEarly]), [["selling", 1, 1, true], ["About the owner", 1, 1, true]]);
  });
});

describe("who is one person", () => {
  const visits = [visit("a", "x", T0, [["/a", 1]]), visit("b", "y", T0 + DAY, [["/b", 1]]), visit("c", "z", T0 + 2 * DAY, [["/c", 1]])];
  const grouped = (all: Visit[], leads: LeadRef[]) => peopleIn(all, leads).map((person) => person.visits.map((v) => v.visit.slice(-1)).join("")).sort();

  it("one browser, until two of them give the same email or phone", () => {
    assert.deepEqual(grouped(visits, []), ["a", "b", "c"]);
    const first = lead("l1", "a", T0 + MIN);
    const second = lead("l2", "c", T0 + 2 * DAY + MIN, { contact: " JO@example.com " });
    assert.deepEqual(grouped(linkLead(linkLead(visits, first), second), [first, second]), ["ac", "b"]);
  });

  it("whatever order the visits come in, and also when a third one joins two", () => {
    const leads = [lead("l1", "a", T0, { contact: "902 555 0100" }), lead("l2", "b", T0, { contact: "jo@example.com" }), lead("l3", "c", T0, { contact: "jo@example.com" }), lead("l4", "c", T0, { contact: "+1 (902) 555-0100" })];
    assert.deepEqual(grouped([...visits].reverse(), leads), ["abc"]);
    assert.deepEqual(peopleIn(visits, leads)[0].leads.map((one) => one.leadId).sort(), ["l1", "l2", "l3", "l4"]);
  });
});

describe("words", () => {
  it("minutes and how long ago", () => {
    assert.deepEqual([minutes(0), minutes(138), minutes(3_605)], ["0:00", "2:18", "60:05"]);
    assert.deepEqual([ago(T0, T0 + 20_000), ago(T0, T0 + 4 * MIN), ago(T0, T0 + 3 * 60 * MIN), ago(T0, T0 + 5 * DAY)], ["just now", "4 min ago", "3 h ago", "5 days ago"]);
  });
});

describe("forgetting someone", () => {
  async function filled() {
    const store = new MemoryVisitorStore();
    const before = visit("a", "x", T0, [["/a", 5]]);
    const form = lead("l1", "a", before.lastAt + 1);
    const [tied] = linkLead([before], form);
    const later = visit("b", "x", T0 + DAY, [["/b", 5]]);
    for (const one of [tied, later, visit("c", "y", T0, [["/c", 5]])]) await store.insertVisit(one);
    await store.addLead({ ...form, siteId: site.siteId, reported: true });
    await store.addLead({ ...lead("l9", "c", T0), contact: "sam@example.com", siteId: site.siteId, reported: true });
    store.chatContacts = [
      { accountId: site.accountId, leadId: "lead_c1", conversationId: "c1", name: "Jo", contact: "JO@example.com", leadType: "booking", createdAt: T0 },
      { accountId: site.accountId, leadId: null, conversationId: "c2", name: "", contact: "jo@example.com", leadType: "nurture", createdAt: T0 },
      { accountId: "other", leadId: "lead_c3", conversationId: "c3", name: "Jo", contact: "jo@example.com", leadType: "booking", createdAt: T0 },
    ];
    return store;
  }
  const ask = (store: MemoryVisitorStore, code: string | null, contact = "Jo@Example.com") => forgetPerson(store, { accountId: site.accountId, contact, code });

  it("shows everything first, then deletes exactly that and nobody else's", async () => {
    const store = await filled();
    const shown = await ask(store, null);
    assert.ok(shown.status === "shown");
    assert.deepEqual(shown.preview.visits.map((v) => v.landing), ["/a", "/b"]);
    assert.deepEqual(shown.preview.leads.map((one) => one.leadId), ["l1", "lead_c1"]);
    assert.equal(shown.preview.conversations, 2);
    assert.equal((await store.listVisits(site.accountId, 10)).length, 3);

    assert.equal((await ask(store, shown.preview.code)).status, "deleted");
    assert.deepEqual((await store.listVisits(site.accountId, 10)).map((v) => v.landing.path), ["/c"]);
    assert.deepEqual((await store.listLeads(site.accountId)).map((one) => one.leadId), ["l9"]);
    assert.deepEqual(store.chatContacts.map((one) => one.conversationId), ["c3"]);
  });

  it("deletes nothing when the list has changed since it was shown", async () => {
    const store = await filled();
    const shown = await ask(store, null);
    assert.ok(shown.status === "shown");
    await store.insertVisit(visit("d", "x", T0 + 2 * DAY, [["/d", 5]]));
    const again = await ask(store, shown.preview.code);
    assert.ok(again.status === "changed");
    assert.equal(again.preview.visits.length, 3);
    assert.equal((await store.listVisits(site.accountId, 10)).length, 4);
  });

  it("needs an email or a whole phone number", async () => {
    assert.deepEqual(await ask(await filled(), null, "Jo"), { status: "not a contact" });
  });
});
