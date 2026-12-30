import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { applyHit } from "../../lib/visitors/journey";
import type { Hit } from "../../lib/visitors/journey";
import { MemoryVisitorStore, changeVisit, saveHit, utcDay } from "../../lib/visitors/store";
import { SITE, T0, VISIT, VISITOR } from "./helpers";

const pageHit = (path: string, more: Partial<Hit> = {}): Hit => ({
  siteId: SITE.siteId, visitor: VISITOR, visit: VISIT, type: "page", path, title: path,
  link: null, from: null, seconds: null, tap: null, ref: null, device: "phone", ...more,
});
const noPause = async () => undefined;
const ctx = (now: () => number) => ({ site: SITE, posts: [], now });

describe("saving hits", () => {
  it("keeps every one of several hits that arrive at the same moment", async () => {
    const store = new MemoryVisitorStore();
    const paths = ["/a", "/b", "/c", "/d", "/e"];
    const saved = await Promise.all(paths.map((path) => saveHit(store, pageHit(path), ctx(() => T0))));
    assert.deepEqual(saved, [true, true, true, true, true]);
    const { visit, rev } = (await store.readVisit(SITE.siteId, VISIT))!;
    assert.deepEqual(visit.pages.map((page) => page.path).sort(), paths);
    assert.equal(rev, 5);
  });

  it("starts over on the newer copy when someone saved in between", async () => {
    const store = new MemoryVisitorStore();
    await saveHit(store, pageHit("/a"), ctx(() => T0));
    let isFirst = true;
    const replace = store.replaceVisit.bind(store);
    store.replaceVisit = async (visit, rev) => {
      if (isFirst) {
        isFirst = false;
        const other = applyHit((await store.readVisit(SITE.siteId, VISIT))!.visit, pageHit("/other"), { site: SITE, posts: [], now: T0 + 5_000 });
        await replace(other, rev);
      }
      return replace(visit, rev);
    };
    assert.equal(await saveHit(store, pageHit("/b"), ctx(() => T0 + 6_000), noPause), true);
    const { visit } = (await store.readVisit(SITE.siteId, VISIT))!;
    assert.deepEqual(visit.pages.map((page) => page.path), ["/a", "/other", "/b"]);
  });

  it("gives up after a few tries instead of going on for ever", async () => {
    const store = new MemoryVisitorStore();
    await saveHit(store, pageHit("/a"), ctx(() => T0));
    let tries = 0;
    store.replaceVisit = async () => {
      tries += 1;
      return false;
    };
    assert.equal(await saveHit(store, pageHit("/b"), ctx(() => T0), noPause), false);
    assert.ok(tries > 1 && tries < 20, `${tries} tries`);
  });

  it("never lets time run backwards inside a visit, even when two servers' clocks differ", async () => {
    const store = new MemoryVisitorStore();
    await saveHit(store, pageHit("/a"), ctx(() => T0));
    await saveHit(store, pageHit("/b"), ctx(() => T0 - 300));
    const { visit } = (await store.readVisit(SITE.siteId, VISIT))!;
    assert.deepEqual(visit.pages.map((page) => page.at), [T0, T0]);
  });

  it("leaves a visit alone when another visitor uses its id", async () => {
    const store = new MemoryVisitorStore();
    await saveHit(store, pageHit("/a"), ctx(() => T0));
    await saveHit(store, pageHit("/b", { visitor: "v_zzzzzzzzzzzzzzzz" }), ctx(() => T0 + 5_000));
    assert.deepEqual((await store.readVisit(SITE.siteId, VISIT))!.visit.pages.map((page) => page.path), ["/a"]);
  });

  it("saves nothing when the change says so", async () => {
    const store = new MemoryVisitorStore();
    assert.equal(await changeVisit(store, { siteId: SITE.siteId, visit: VISIT }, () => null), true);
    assert.equal(await store.readVisit(SITE.siteId, VISIT), null);
  });
});

describe("what an account can read", () => {
  it("only its own visits, sites and leads", async () => {
    const store = new MemoryVisitorStore();
    await store.addSite({ ...SITE, createdAt: T0, dropped: {} }, "hash");
    await saveHit(store, pageHit("/a"), ctx(() => T0));
    await store.addLead({ leadId: "l1", accountId: SITE.accountId, visitId: VISIT, name: "Jo", contact: "jo@example.com", leadType: "website_form", createdAt: T0, siteId: SITE.siteId, reported: false });
    assert.equal((await store.listVisits(SITE.accountId, 10)).length, 1);
    for (const list of [store.listVisits("other", 10), store.listSites("other"), store.listLeads("other"), store.visitsBehind("other", await store.listLeads(SITE.accountId))]) {
      assert.deepEqual(await list, []);
    }
    assert.deepEqual(await store.lastHits("other"), {});
  });

  it("days are counted in UTC", () => {
    assert.equal(utcDay(Date.UTC(2026, 11, 29, 23, 59, 59)), "2026-12-29");
  });
});
