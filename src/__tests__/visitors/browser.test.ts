import { afterEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { acceptHit } from "../../lib/visitors/journey";
import { El, openPage, restoreClock } from "./fake-page";
import { SITE } from "./helpers";

const HOME = "https://rehearsalrealty.ca/";
const NOTICE = { method: "GET", path: "/api/visit/notice?site=st_k3f9x2m7q1ab", body: null };
const field = (attributes: Record<string, string>, value = "") => Object.assign(new El("input", attributes), { value });

describe("/w.js on a client's site", () => {
  afterEach(restoreClock);

  describe("asks first", () => {
    it("stores nothing and sends no hit before it knows the mode", async () => {
      let answer: () => void = () => undefined;
      const page = await openPage(HOME, { server: () => new Promise((done) => { answer = () => done(undefined); }) });
      assert.deepEqual(page.sent, [NOTICE]);
      assert.equal(page.storage.size, 0);
      assert.equal(page.bar(), null);
      assert.equal(page.waterline()!.visitId(), null);
      answer();
      await page.settle();
      assert.deepEqual(page.hits(), [{ type: "page", path: "/", title: "Home", link: null, from: null }]);
    });

    it("tells: counts from the start, and the bar goes once they press OK, for good", async () => {
      const page = await openPage(HOME);
      assert.equal(page.hits().length, 1);
      assert.deepEqual(page.bar()?.buttons, ["OK", "No thanks"]);
      await page.press("OK");
      assert.equal(page.bar(), null);
      const next = await page.open(`${HOME}about`);
      assert.equal(next.bar(), null);
      assert.equal(next.hits().length, 1);
      assert.equal(next.sent[1].body!.visit, page.sent[1].body!.visit);
    });

    it("asks: nothing at all until Yes", async () => {
      const page = await openPage(HOME, { mode: "ask", body: [new El("a", { href: "tel:1" })] });
      assert.deepEqual(page.bar()?.buttons, ["Yes", "No thanks"]);
      page.click(page.body.children[0]);
      page.wait(60_000);
      page.hide();
      page.show();
      assert.deepEqual(page.sent, [NOTICE]);
      assert.equal(page.storage.size, 0);
      await page.press("Yes");
      assert.deepEqual(page.hits().map((hit) => hit.type), ["page"]);
      const next = await page.open(`${HOME}about`);
      assert.equal(next.bar(), null);
      assert.equal(next.hits().length, 1);
    });

    it("OK in one place isn't Yes in another", async () => {
      const page = await openPage(HOME);
      await page.press("OK");
      const elsewhere = await page.open(HOME, { mode: "ask" });
      assert.deepEqual(elsewhere.bar()?.buttons, ["Yes", "No thanks"]);
      assert.deepEqual(elsewhere.hits(), []);
    });

    it("off: no bar, nothing stored, nothing sent", async () => {
      const page = await openPage(HOME, { mode: "off" });
      assert.deepEqual([page.bar(), page.storage.size, page.sent], [null, 0, [NOTICE]]);
      const signalled = await openPage(HOME, { signal: true });
      assert.deepEqual([signalled.bar(), signalled.storage.size, signalled.sent], [null, 0, []]);
    });
  });

  describe("No thanks", () => {
    it("deletes this browser's visits after every hit has arrived, clears the form and is remembered", async () => {
      const waiting: (() => void)[] = [];
      const form = new El("form", {}, [field({ type: "hidden", name: "visitId" })]);
      const page = await openPage(HOME, { body: [form], server: (one) => (one.method === "POST" ? new Promise((done) => waiting.push(() => done(undefined))) : Promise.resolve()) });
      const { visitor } = page.sent[1].body!;
      assert.notEqual(form.children[0].value, "");
      await page.press("No thanks");
      assert.deepEqual(page.sent.map((one) => one.method), ["GET", "POST"]);
      waiting.forEach((arrive) => arrive());
      await page.settle();
      assert.deepEqual(page.sent[2], { method: "DELETE", path: "/api/visit", body: { siteId: SITE.siteId, visitor } });
      assert.equal(form.children[0].value, "");
      assert.deepEqual([...page.storage], [["w_answer", "no"]]);

      page.go("/about");
      page.wait(60_000);
      page.hide();
      assert.equal(page.hits().length, 1);
      const next = await page.open(HOME);
      assert.deepEqual([next.sent, next.bar()], [[], null]);
    });

    it("is asked for again on the next page when the request was lost", async () => {
      const page = await openPage(HOME, { server: async (one) => { if (one.method === "DELETE") throw new Error("offline"); } });
      const { visitor } = page.sent[1].body!;
      await page.press("No thanks");
      const next = await page.open(HOME);
      assert.deepEqual(next.sent, [{ method: "DELETE", path: "/api/visit", body: { siteId: SITE.siteId, visitor } }]);
      assert.deepEqual([...page.storage.keys()], ["w_answer"]);
    });

    it("before a Yes has nothing to delete", async () => {
      const page = await openPage(HOME, { mode: "ask" });
      await page.press("No thanks");
      assert.deepEqual(page.sent, [NOTICE]);
      assert.deepEqual([...page.storage], [["w_answer", "no"]]);
    });

    it("in one tab stops the other", async () => {
      const first = await openPage(HOME);
      const second = await first.open(`${HOME}about`);
      await second.press("No thanks");
      first.wait(30_000);
      first.hide();
      first.go("/selling");
      first.wait(1_000);
      assert.equal(first.hits().length, 1);
      assert.equal(first.waterline()!.visitId(), null);
      assert.deepEqual([...first.storage.keys()], ["w_answer"]);
    });

    it("can also be a button on the privacy page", async () => {
      const page = await openPage(HOME);
      page.waterline()!.stop();
      await page.settle();
      assert.equal(page.sent.at(-1)!.method, "DELETE");
      assert.equal(page.bar(), null);
    });
  });

  describe("pages and time", () => {
    it("sends the link's labels, the site before this one, and nothing else of either address", async () => {
      const page = await openPage(`${HOME}p/1?utm_source=facebook&utm_medium=post&email=jo@example.com&fbclid=x#top`, { referrer: "https://l.facebook.com/l.php?u=secret", title: "T".repeat(500) });
      assert.deepEqual(page.hits(), [{ type: "page", path: "/p/1", title: "T".repeat(120), link: { source: "facebook", medium: "post" }, from: "l.facebook.com" }]);
      assert.ok(!JSON.stringify(page.sent).match(/jo@|secret|fbclid/));
    });

    it("counts only the seconds the page is on screen", async () => {
      const page = await openPage(HOME);
      page.wait(20_400);
      page.hide();
      page.wait(600_000);
      page.show();
      page.wait(5_700);
      page.hide();
      page.hide();
      assert.deepEqual(page.hits().slice(1), [{ type: "leave", path: "/", seconds: 20 }, { type: "leave", path: "/", seconds: 6 }]);
    });

    it("waits for a tab that was opened in the background", async () => {
      const page = await openPage(HOME, { hidden: true });
      page.wait(60_000);
      assert.deepEqual([page.hits(), page.storage.size], [[], 0]);
      page.show();
      assert.deepEqual(page.hits().map((hit) => hit.type), ["page"]);
    });

    it("follows a single-page app, with the new title, and leaves the site's own call alone", async () => {
      const page = await openPage(HOME);
      page.wait(8_000);
      page.go("/selling", "Selling");
      page.go("/selling?tab=2");
      page.wait(200);
      page.wait(4_800);
      page.hide();
      assert.deepEqual(page.hits().slice(1), [
        { type: "leave", path: "/", seconds: 8 },
        { type: "page", path: "/selling", title: "Selling", link: null, from: null },
        { type: "leave", path: "/selling", seconds: 5 },
      ]);
    });

    it("doesn't count a page that was only passed through", async () => {
      const page = await openPage(HOME);
      page.wait(3_000);
      page.go("/redirect");
      page.wait(50);
      page.go("/selling", "Selling");
      page.wait(300);
      assert.deepEqual(page.hits().map((hit) => hit.path), ["/", "/", "/selling"]);
    });

    it("starts a new visit after a quiet half hour, on the page they are on", async () => {
      const page = await openPage(HOME);
      page.wait(10_000);
      page.hide();
      page.wait(31 * 60_000);
      page.show();
      const [first, , again] = page.sent.slice(1).map((one) => one.body!);
      assert.equal(again.type, "page");
      assert.equal(again.visitor, first.visitor);
      assert.notEqual(again.visit, first.visit);
      assert.equal(page.waterline()!.visitId(), again.visit);
    });

    it("keeps the time of a page that was on screen for longer than that", async () => {
      const page = await openPage(HOME, { body: [new El("button", { "data-w": "booking" })] });
      page.wait(40 * 60_000);
      page.click(page.body.children[0]);
      const bodies = page.sent.slice(1).map((one) => one.body!);
      assert.deepEqual(bodies.map((body) => [body.type, body.seconds, body.visit === bodies[0].visit]), [
        ["page", undefined, true], ["leave", 2_400, true], ["page", undefined, false], ["tap", undefined, false],
      ]);
    });
  });

  describe("taps and forms", () => {
    it("knows the marked buttons, phone and mail links, and nothing else", async () => {
      const inside = new El("span");
      const taps = [
        new El("button", { "data-w": "booking" }, [inside]), new El("a", { href: "tel:+19025550100" }), new El("a", { href: "MAILTO:jo@example.com" }),
        new El("div", { "data-w": "guide:selling costs" }, [new El("a", { href: "/guide" })]), new El("button", { "data-w": "step:s1" }),
        new El("a", { href: "/about" }), new El("button"), new El("button", { "data-w": "nonsense" }),
      ];
      const page = await openPage(HOME, { body: taps });
      page.click(inside);
      page.click(taps[3].children[0]);
      for (const one of taps.slice(1, 3).concat(taps.slice(4))) page.click(one);
      assert.deepEqual(page.hits().slice(1).map((hit) => [hit.tap, hit.ref]), [["booking", null], ["guide", "selling costs"], ["call", null], ["email", null], ["step", "s1"]]);
      assert.ok(!JSON.stringify(page.sent).match(/902|jo@/));
    });

    it("a sent form is only that, and carries the visit id in its hidden field", async () => {
      const typed = field({ name: "email", type: "email" }, "jo@example.com");
      Object.defineProperty(typed, "value", { get: () => { throw new Error("a field was read"); }, set: () => { throw new Error("a field was written"); } });
      const hidden = field({ name: "visitId", type: "hidden" });
      const shown = field({ name: "visitId", type: "text" }, "theirs");
      const form = new El("form", {}, [typed, hidden, shown]);
      const page = await openPage(HOME, { body: [form] });
      assert.equal(hidden.value, page.waterline()!.visitId());
      assert.equal(shown.value, "theirs");
      page.submit(form);
      assert.deepEqual(page.hits().slice(1), [{ type: "form_sent", path: "/" }]);
    });

    it("fills a form that came onto the page later", async () => {
      const page = await openPage(HOME);
      const hidden = field({ name: "visitId", type: "hidden" });
      page.body.append(new El("form", {}, [hidden]));
      page.focus();
      assert.equal(hidden.value, page.waterline()!.visitId());
    });

    it("a search box isn't a form", async () => {
      const forms = [new El("form", { role: "search" }), new El("form", {}, [field({ type: "search" })])];
      const page = await openPage(HOME, { body: forms });
      forms.forEach(page.submit);
      assert.equal(page.hits().length, 1);
    });
  });

  it("stays out of the way when the browser blocks storage or the server is down", async () => {
    const blocked = await openPage(HOME, { brokenStorage: true });
    assert.deepEqual([blocked.sent, blocked.bar()], [[], null]);
    blocked.waterline()!.stop();
    assert.equal(blocked.waterline()!.visitId(), null);
    const down = await openPage(HOME, { server: async () => { throw new Error("down"); } });
    down.go("/about");
    assert.equal(down.bar(), null);
  });

  it("sends only hits that the server takes", async () => {
    const buttons = ["call", "email", "booking", "chat_open", "step:s1", "guide:g1"].map((name) => new El("button", { "data-w": name }));
    const form = new El("form");
    const page = await openPage(`${HOME}?utm_source=${"x".repeat(400)}`, { body: [...buttons, form], title: "" });
    buttons.forEach(page.click);
    page.submit(form);
    page.wait(5_000);
    page.hide();
    const hits = page.sent.filter((one) => one.method === "POST");
    assert.equal(hits.length, 9);
    for (const { body } of hits) {
      assert.ok(acceptHit(body, { site: SITE, origin: "https://rehearsalrealty.ca", userAgent: "Mozilla/5.0" }).ok, JSON.stringify(body));
      assert.ok(JSON.stringify(body).length < 2_048);
      assert.equal(Object.keys(body!)[0], "siteId");
    }
  });
});
