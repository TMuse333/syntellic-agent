import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { handleHit, handleLead, handleNoThanks, handleNotice, readBody, secretMatches, visitPreflight } from "../../lib/visitors/http";
import { connectionCoder } from "../../lib/visitors/connection";
import { POST, SECRET, SITE, T0, VISIT, VISITOR, bench, hit, request } from "./helpers";
import type { Bench } from "./helpers";

const send = async (b: Bench, body: unknown, headers?: Record<string, string>) => {
  const answer = await handleHit(request("POST", "/api/visit", body, headers), b.live);
  assert.equal(answer.status, 204);
  assert.equal(await answer.text(), "");
  assert.equal(answer.headers.get("access-control-allow-origin"), "*");
};
const dropped = async (b: Bench) => (await b.store.listSites(SITE.accountId))[0].dropped["2027-01-04"] ?? {};
const visits = (b: Bench) => b.store.listVisits(SITE.accountId, 100);

describe("POST /api/visit", () => {
  it("saves a hit, with the account from the site and the time from the server", async () => {
    const b = await bench();
    await send(b, hit({ accountId: "someone-else", at: 5, path: `/p/${POST.postId}` }));
    const [visit] = await visits(b);
    assert.equal(visit.accountId, SITE.accountId);
    assert.equal(visit.startedAt, T0);
    assert.equal(visit.entry.kind, "post_link");
    assert.deepEqual(await dropped(b), {});
  });

  it("takes the text/plain body that sendBeacon sends", async () => {
    const b = await bench();
    await send(b, hit(), { "content-type": "text/plain;charset=UTF-8" });
    assert.equal((await visits(b)).length, 1);
  });

  it("answers the same 204 to everything it drops, and counts why", async () => {
    const b = await bench();
    await send(b, hit(), { origin: "https://rehearsalrealty.ca.evil.com" });
    await send(b, hit(), { "user-agent": "Googlebot/2.1" });
    await send(b, hit({ type: "scroll" }));
    await send(b, `{"siteId":"${SITE.siteId}", not json`);
    await send(b, hit({ title: "x".repeat(3_000) }));
    await send(b, hit({ siteId: "st_nosuchsite99" }));
    await send(b, "");
    assert.deepEqual(await visits(b), []);
    assert.deepEqual(await dropped(b), { "wrong origin": 1, bot: 1, "bad shape": 2, "too big": 1 });
  });

  it("limits a connection to 60 a minute, a visit to 200 and a site to 20,000 a day", async () => {
    const b = await bench();
    await send(b, hit());
    assert.deepEqual(b.limits.map(({ key, max, windowSec }) => [key, max, windowSec]), [
      ["visit-conn:code", 60, 60],
      [`visit-one:${SITE.siteId}:${VISIT}`, 200, 86_400],
      [`visit-site:${SITE.siteId}`, 20_000, 86_400],
    ]);
    for (const over of ["visit-conn", "visit-one", "visit-site"]) {
      b.over.clear();
      b.over.add(over);
      await send(b, hit({ path: `/${over}` }));
    }
    assert.equal((await visits(b))[0].pages.length, 1);
    assert.deepEqual(await dropped(b), { "too many": 3 });
  });

  it("still answers 204 when the database is down, and keeps the visit when only the library is", async () => {
    const quiet = console.error;
    console.error = () => undefined;
    try {
      assert.equal((await handleHit(request("POST", "/api/visit", hit()), async () => { throw new Error("down"); })).status, 204);
    } finally {
      console.error = quiet;
    }
    const b = await bench();
    const deps = await b.live();
    await handleHit(request("POST", "/api/visit", hit()), async () => ({ ...deps, posts: async () => { throw new Error("down"); } }));
    assert.equal((await visits(b)).length, 1);
  });

  it("stops reading at the limit", async () => {
    const { text, isTooBig } = await readBody(request("POST", "/", "x".repeat(50_000)), 2_048);
    assert.equal(isTooBig, true);
    assert.equal(text.length, 2_048);
  });
});

describe("DELETE /api/visit", () => {
  const sayNo = (b: Bench, body: unknown, headers?: Record<string, string>) => handleNoThanks(request("DELETE", "/api/visit", body, headers), b.live);

  it("deletes that browser's visits, but not the one with a lead", async () => {
    const b = await bench();
    await send(b, hit());
    await handleLead(request("POST", "/api/visit/lead", { siteId: SITE.siteId, visitId: VISIT, name: "Jo", contact: "jo@example.com" }, { authorization: `Bearer ${SECRET}` }), b.live);
    b.clock.now += 3_600_000;
    await send(b, hit({ visit: "s_cccccccccccccccc" }));
    await send(b, hit({ visitor: "v_dddddddddddddddd", visit: "s_dddddddddddddddd" }));
    assert.equal((await sayNo(b, { siteId: SITE.siteId, visitor: VISITOR })).status, 204);
    assert.deepEqual((await visits(b)).map((v) => v.visit).sort(), [VISIT, "s_dddddddddddddddd"]);
  });

  it("only from the site's own pages", async () => {
    const b = await bench();
    await send(b, hit());
    assert.equal((await sayNo(b, { siteId: SITE.siteId, visitor: VISITOR }, { origin: "https://evil.com" })).status, 204);
    assert.equal((await sayNo(b, { siteId: SITE.siteId, visitor: { $ne: null } })).status, 204);
    assert.equal((await visits(b)).length, 1);
  });

  it("lets a browser ask first, and only for what it needs", () => {
    const answer = visitPreflight();
    assert.equal(answer.status, 204);
    assert.equal(answer.headers.get("access-control-allow-methods"), "POST, DELETE");
    assert.equal(answer.headers.get("access-control-allow-credentials"), null);
    assert.equal(answer.headers.get("access-control-allow-headers"), null);
  });
});

describe("GET /api/visit/notice", () => {
  const mode = async (b: Bench, headers: Record<string, string>, site = SITE.siteId) => {
    const answer = await handleNotice(request("GET", `/api/visit/notice?site=${site}`, undefined, headers), b.live);
    assert.equal(answer.headers.get("cache-control"), "no-store");
    return ((await answer.json()) as { mode: string }).mode;
  };

  it("goes by Vercel's headers and the browser's signal", async () => {
    const b = await bench();
    assert.equal(await mode(b, { "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "NS" }), "notice");
    assert.equal(await mode(b, { "x-vercel-ip-country": "US" }), "notice");
    assert.equal(await mode(b, { "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "QC" }), "ask");
    assert.equal(await mode(b, {}), "ask");
    assert.equal(await mode(b, { "x-vercel-ip-country": "US", "sec-gpc": "1" }), "off");
  });

  it("is off for an unknown site, and off and counted on another domain", async () => {
    const b = await bench();
    const inNovaScotia = { "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "NS" };
    assert.equal(await mode(b, inNovaScotia, "st_nosuchsite99"), "off");
    assert.equal(await mode(b, { ...inNovaScotia, origin: "https://elsewhere.com" }), "off");
    assert.deepEqual(await dropped(b), { "wrong origin": 1 });
  });
});

describe("POST /api/visit/lead", () => {
  const lead = { siteId: SITE.siteId, visitId: VISIT, name: "Jo Doe", contact: "Jo@Example.com" };
  const tie = (b: Bench, body: unknown, secret = SECRET) =>
    handleLead(request("POST", "/api/visit/lead", body, { authorization: `Bearer ${secret}`, origin: "" }), b.live);

  it("ties the visit and the earlier ones, and tells notify once, without a name or contact", async () => {
    const b = await bench();
    await send(b, hit({ visit: "s_eeeeeeeeeeeeeeee", path: `/p/${POST.postId}` }));
    b.clock.now += 7_200_000;
    await send(b, hit());
    const answer = await tie(b, lead);
    assert.equal(answer.status, 200);
    const { leadId, linked } = (await answer.json()) as { leadId: string; linked: boolean };
    assert.equal(linked, true);
    assert.deepEqual((await visits(b)).map((v) => v.leadId), [leadId, leadId]);
    await b.settle();
    assert.deepEqual(b.told, [{
      accountId: SITE.accountId, event: "journey.linked", visibility: "internal",
      data: { leadId, siteId: SITE.siteId, entryKind: "post_link", postId: POST.postId, visits: 2, pages: 2 },
      idempotencyKey: `${SITE.accountId}:${leadId}:journey`,
    }]);
    assert.doesNotMatch(JSON.stringify(b.told), /jo doe|example\.com/i);

    await tie(b, lead);
    await b.settle();
    assert.equal(b.told.length, 1);
    assert.equal((await b.store.listLeads(SITE.accountId)).length, 1);
  });

  it("tells notify again on the next call when it couldn't be reached", async () => {
    const b = await bench();
    await send(b, hit());
    b.notify.ok = false;
    await tie(b, { ...lead, leadId: "form-17" });
    await b.settle();
    b.notify.ok = true;
    await tie(b, { ...lead, leadId: "form-17" });
    await b.settle();
    assert.deepEqual(b.told.map((sent) => sent.idempotencyKey), Array(2).fill(`${SITE.accountId}:form-17:journey`));
  });

  it("refuses a wrong secret and an unknown site with the same answer", async () => {
    const b = await bench();
    await send(b, hit());
    for (const answer of [await tie(b, lead, "fs_wrong"), await tie(b, lead, " "), await tie(b, { ...lead, siteId: "st_nosuchsite99" })]) {
      assert.equal(answer.status, 401);
      assert.deepEqual(await answer.json(), { error: "Wrong site or form secret" });
    }
    assert.deepEqual(await b.store.listLeads(SITE.accountId), []);
    assert.equal(secretMatches(null, null), false);
    assert.equal(secretMatches("Bearer ", null), false);
  });

  it("keeps nothing about someone whose visit isn't there", async () => {
    const b = await bench();
    const answer = await tie(b, lead);
    assert.deepEqual(await answer.json(), { ok: true, linked: false });
    assert.deepEqual(await b.store.listLeads(SITE.accountId), []);
  });

  it("needs a visit id and a contact", async () => {
    const b = await bench();
    for (const body of [{ ...lead, visitId: "" }, { ...lead, visitId: { $gt: "" } }, { ...lead, contact: " " }, { ...lead, contact: "x".repeat(201) }]) {
      assert.equal((await tie(b, body)).status, 400);
    }
  });
});

describe("the code for a connection", () => {
  it("is the same all day, different the next, and never holds the address", async () => {
    const salts = new Map<string, string>();
    const code = connectionCoder(async (day, fresh) => salts.get(day) ?? (salts.set(day, fresh), fresh));
    const now = Date.UTC(2026, 11, 29, 1);
    const first = await code("203.0.113.9", now);
    assert.match(first, /^[0-9a-f]{32}$/);
    assert.equal(await code("203.0.113.9", now + 3_600_000), first);
    assert.notEqual(await code("203.0.113.10", now), first);
    assert.notEqual(await code("203.0.113.9", now + 86_400_000), first);
  });

  it("still works when the shared value can't be read", async () => {
    const code = connectionCoder(async () => { throw new Error("down"); });
    assert.match(await code("203.0.113.9", T0), /^[0-9a-f]{32}$/);
  });
});
