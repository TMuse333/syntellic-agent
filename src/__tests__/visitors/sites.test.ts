import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { appOrigin, jsonBody } from "../../lib/visitors/admin";
import { hashSecret } from "../../lib/visitors/http";
import { itemRefs, postRefs, readPages, situationsByItem } from "../../lib/visitors/items";
import type { SiteObject, SitePart } from "../../lib/visitors/entropy";
import { readSiteObject, siteObjectReader } from "../../lib/visitors/site-object";
import { addSite, dropsSince, hostFrom, siteSummaries } from "../../lib/visitors/sites";
import { MemoryVisitorStore } from "../../lib/visitors/store";
import type { DropCounts } from "../../lib/visitors/store";
import { T0 } from "./helpers";

const gaps = { noContent: [], onlyBehindEmail: [], missing: null };
const part = (situationId: string | null, parentId: string | null, itemIds: string[], gatedItemIds: string[] = []): SitePart => ({
  situationId, parentId, title: situationId ?? "About the owner", gaps,
  lines: [{ questionId: `q_${situationId}`, text: "?", publicText: "?", kind: "facts", itemIds, gatedItemIds, alsoAsked: [] }],
});
const object: SiteObject = {
  owner: part(null, null, ["about"]),
  situations: [
    part("selling", null, ["fixes", "both"]), part("winter", "selling", ["cold", "both", "seasons"], ["guide"]),
    part("summer", "selling", ["seasons"]), part("buying", null, ["cold-buyers", "anyone"]), part("renting", null, ["anyone"]),
  ],
};

describe("adding a site", () => {
  it("takes a domain however it was typed, and nothing else", () => {
    assert.equal(hostFrom(" https://www.PEIslandRealty.ca/about?x=1 "), "www.peislandrealty.ca");
    assert.equal(hostFrom("rehearsal-realty.vercel.app"), "rehearsal-realty.vercel.app");
    for (const typed of ["", "greg", "a b.com", "javascript:alert(1)", "me@example.com", "10.0.0.1", "<script>.com"]) assert.equal(hostFrom(typed), null, typed);
  });

  it("answers a random site id, the script line and a secret, and keeps only the secret's hash", async () => {
    const store = new MemoryVisitorStore();
    const added = await addSite(store, { accountId: "greg", host: "peislandrealty.ca", now: T0 });
    assert.ok(added.ok);
    assert.match(added.site.siteId, /^st_[a-z0-9]{16}$/);
    assert.match(added.formSecret, /^fs_[0-9a-f]{64}$/);
    assert.equal(await store.getSecretHash(added.site.siteId), hashSecret(added.formSecret));
    assert.ok(!JSON.stringify([...store.sites]).includes(added.formSecret));
    const [summary] = await siteSummaries(store, "greg", "https://agent.syntellic.ai");
    assert.equal(summary.script, `<script async src="https://agent.syntellic.ai/w.js" data-site="${added.site.siteId}"></script>`);
    assert.equal(summary.lastHitAt, null);
    assert.ok(!JSON.stringify(summary).includes(hashSecret(added.formSecret)));
  });

  it("doesn't add the same domain twice", async () => {
    const store = new MemoryVisitorStore();
    await addSite(store, { accountId: "greg", host: "peislandrealty.ca", now: T0 });
    assert.deepEqual(await addSite(store, { accountId: "greg", host: "www.peislandrealty.ca", now: T0 }), { ok: false, why: "already added" });
  });

  it("adds up what was dropped since a day", () => {
    const sites: { dropped: DropCounts }[] = [{ dropped: { "2026-12-01": { bot: 9 }, "2026-12-28": { bot: 1, "too big": 2 } } }, { dropped: { "2026-12-29": { bot: 3 } } }];
    assert.deepEqual(dropsSince(sites, "2026-12-28"), [{ why: "bot", hits: 4 }, { why: "too big", hits: 2 }]);
  });

  it("only takes bodies sent as JSON", async () => {
    const post = (type: string, body: string) => new Request("https://agent.example/", { method: "POST", headers: { "content-type": type }, body });
    assert.deepEqual(await jsonBody(post("application/json", '{"a":1}')), { a: 1 });
    assert.equal(await jsonBody(post("text/plain", '{"a":1}')), null);
    assert.equal(await jsonBody(post("application/json", "[1]")), null);
    assert.equal(await jsonBody(post("application/json", "{")), null);
  });

  it("uses the address this app was reached at", () => {
    assert.equal(appOrigin(new Headers({ host: "agent.syntellic.ai", "x-forwarded-proto": "https" })), "https://agent.syntellic.ai");
    assert.equal(appOrigin(new Headers({ host: "localhost:3000" })), "http://localhost:3000");
  });
});

describe("the library items", () => {
  it("take their subject from the topic, their path from the address and their kind as stored", () => {
    const docs = [
      { sourceId: "p1", kind: "post", title: "Winter", topicId: "t1", topicTitle: "old name", url: "/p/p1" },
      { sourceId: "l1", kind: "listing", title: "12 Elm", url: "https://example.ca/listings/12-elm?x=1", gated: false },
      { sourceId: "old", post: "From before kinds", topicTitle: "Loose" },
      { sourceId: "g1", kind: "guide", title: "Guide", gated: true, url: "not an address" },
    ];
    const items = itemRefs({ docs, topics: new Map([["t1", "Timing the sale"]]), pages: [{ path: "/selling", title: "Selling", subject: "Preparing" }], site: null });
    assert.deepEqual(items.map((i) => [i.id, i.kind, i.subject, i.path, i.gated]), [
      ["p1", "post", "Timing the sale", "/p/p1", false], ["l1", "listing", null, "/listings/12-elm", false],
      ["old", "post", "Loose", null, false], ["g1", "guide", null, null, true], ["page:/selling", "page", "Preparing", "/selling", false],
    ]);
    assert.deepEqual(postRefs(docs), [{ postId: "p1", title: "Winter" }, { postId: "old", title: "From before kinds" }]);
  });

  it("belong to the narrowest situation that holds every question they answer, or to none", () => {
    assert.deepEqual(Object.fromEntries(situationsByItem(object)), {
      fixes: "selling", both: "selling", cold: "winter", seasons: "selling", guide: "winter", "cold-buyers": "buying",
    });
  });

  it("don't hang on situations that are each other's parent", () => {
    const loop = { owner: object.owner, situations: [part("a", "b", ["x"]), part("b", "a", ["y"])] };
    assert.deepEqual(Object.fromEntries(situationsByItem(loop)), { x: "a", y: "b" });
  });

  it("plain pages need a path and a subject", () => {
    assert.deepEqual(readPages([{ path: " /selling?x=1 ", subject: " Preparing " }, { path: "/selling", subject: "again" }]), [{ path: "/selling", subject: "Preparing", title: "/selling" }]);
    for (const bad of [null, {}, [{ path: "selling", subject: "x" }], [{ path: "//evil.com", subject: "x" }], [{ path: "/a", subject: " " }], [null]]) assert.equal(readPages(bad), null);
  });
});

describe("reading the site's questions from strategy", () => {
  const env = { STRATEGY_APP_URL: "https://strategy.example/", STRATEGY_READ_KEY: "k".repeat(20) };
  const reader = (answer: () => Promise<Response>, more: { env?: typeof env | object; store?: MemoryVisitorStore; clock?: { now: number } } = {}) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const read = siteObjectReader({
      env: more.env ?? env, store: more.store ?? new MemoryVisitorStore(), now: () => (more.clock ?? { now: T0 }).now,
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return answer();
      }) as unknown as typeof fetch,
    });
    return { read, calls };
  };
  const good = async () => Response.json({ siteObject: object });

  it("asks with the key, and keeps the answer a few minutes", async () => {
    const clock = { now: T0 };
    const { read, calls } = reader(good, { clock });
    assert.deepEqual(await read("greg caseley"), { object, fetchedAt: T0, from: "live", problem: null });
    assert.equal(calls[0].url, "https://strategy.example/api/accounts/greg%20caseley/site-object");
    assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${env.STRATEGY_READ_KEY}`);
    await read("greg caseley");
    assert.equal(calls.length, 1);
    clock.now += 4 * 60_000;
    await read("greg caseley");
    assert.equal(calls.length, 2);
  });

  it("falls back on the last good copy when strategy is down, also after a restart", async () => {
    const store = new MemoryVisitorStore();
    await reader(good, { store }).read("greg");
    const down = await reader(async () => { throw new Error("down"); }, { store, clock: { now: T0 + 86_400_000 } }).read("greg");
    assert.deepEqual([down.from, down.fetchedAt, down.problem], ["copy", T0, "the strategy app can't be reached right now"]);
    assert.deepEqual(down.object, object);
    const odd = await reader(async () => Response.json({ siteObject: { owner: null } }), { store }).read("greg");
    assert.equal(odd.from, "copy");
  });

  it("says plainly what is missing", async () => {
    const { read, calls } = reader(good, { env: {} });
    assert.deepEqual(await read("greg"), { object: null, fetchedAt: null, from: "missing", problem: "STRATEGY_APP_URL and STRATEGY_READ_KEY aren't set in this app" });
    assert.equal(calls.length, 0);
    const refused = await reader(async () => new Response(null, { status: 401 })).read("greg");
    assert.equal(refused.problem, "the strategy app doesn't accept STRATEGY_READ_KEY");
  });

  it("only lets the shape through that it knows", () => {
    assert.deepEqual(readSiteObject(object), object);
    assert.deepEqual(readSiteObject({ ...object, extra: 1 }), object);
    for (const bad of [null, [], { owner: object.owner }, { ...object, owner: object.situations[0] }, { ...object, situations: [object.owner] }]) assert.equal(readSiteObject(bad), null);
  });
});

