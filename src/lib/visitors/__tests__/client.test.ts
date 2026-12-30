import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { nextVisit, pageHit, consentMode } from "../client";
import type { Stored } from "../client";

// ── helpers (made-up data only) ──

const MINUTE = 60_000;
const HALF_HOUR = 30 * MINUTE;
const T0 = Date.UTC(2027, 0, 4, 23, 12, 0);

const mint = (prefix: "v" | "s"): string => `${prefix}_minted`;

const stored = (over: Partial<Stored> = {}): Stored => ({
  visitor: "v_old",
  visit: "s_old",
  last: T0,
  tag: null,
  ...over,
});

const hitFor = (url: string, referrer = "", title = "Selling") => pageHit({ url, referrer, title });

// ── nextVisit ──

describe("nextVisit: is this the same visit or a new one", () => {
  it("1 · a browser with nothing stored gets a new visitor id and a new visit id", () => {
    assert.deepEqual(nextVisit(null, T0, null, mint), {
      stored: { visitor: "v_minted", visit: "s_minted", last: T0, tag: null },
      isNew: true,
    });
  });

  it("2 · a gap of exactly 30 minutes is still the same visit", () => {
    const now = T0 + HALF_HOUR;
    assert.deepEqual(nextVisit(stored(), now, null, mint), {
      stored: { visitor: "v_old", visit: "s_old", last: now, tag: null },
      isNew: false,
    });
  });

  it("2 · one millisecond past 30 minutes is a new visit by the same visitor", () => {
    const now = T0 + HALF_HOUR + 1;
    assert.deepEqual(nextVisit(stored(), now, null, mint), {
      stored: { visitor: "v_old", visit: "s_minted", last: now, tag: null },
      isNew: true,
    });
  });

  it("3 · coming in on a different link starts a new visit even a minute later", () => {
    const now = T0 + MINUTE;
    assert.deepEqual(nextVisit(stored({ tag: "link-one" }), now, "link-two", mint), {
      stored: { visitor: "v_old", visit: "s_minted", last: now, tag: "link-two" },
      isNew: true,
    });
  });

  it("3 · coming in on a link after a visit that had none starts a new visit", () => {
    const now = T0 + MINUTE;
    assert.deepEqual(nextVisit(stored({ tag: null }), now, "link-one", mint), {
      stored: { visitor: "v_old", visit: "s_minted", last: now, tag: "link-one" },
      isNew: true,
    });
  });

  it("3 · reloading the same link within 30 minutes stays the same visit", () => {
    const now = T0 + MINUTE;
    assert.deepEqual(nextVisit(stored({ tag: "link-one" }), now, "link-one", mint), {
      stored: { visitor: "v_old", visit: "s_old", last: now, tag: "link-one" },
      isNew: false,
    });
  });

  it("4 · moving on to a page without a link keeps the visit's link", () => {
    const now = T0 + MINUTE;
    assert.deepEqual(nextVisit(stored({ tag: "link-one" }), now, null, mint), {
      stored: { visitor: "v_old", visit: "s_old", last: now, tag: "link-one" },
      isNew: false,
    });
  });

  it("4 · a new visit that came without a link forgets the old visit's link", () => {
    const now = T0 + HALF_HOUR + 1;
    assert.deepEqual(nextVisit(stored({ tag: "link-one" }), now, null, mint), {
      stored: { visitor: "v_old", visit: "s_minted", last: now, tag: null },
      isNew: true,
    });
  });

  it("4 · opening the same link again after more than 30 minutes is a new visit with that link", () => {
    const now = T0 + HALF_HOUR + 1;
    assert.deepEqual(nextVisit(stored({ tag: "link-one" }), now, "link-one", mint), {
      stored: { visitor: "v_old", visit: "s_minted", last: now, tag: "link-one" },
      isNew: true,
    });
  });

  it("4 · a first-ever visit remembers the link it came in on", () => {
    assert.deepEqual(nextVisit(null, T0, "link-one", mint), {
      stored: { visitor: "v_minted", visit: "s_minted", last: T0, tag: "link-one" },
      isNew: true,
    });
  });
});

// ── pageHit ──

describe("pageHit: what leaves the browser about a page", () => {
  it("5 · only the page's path is kept, without anything after ? or #", () => {
    assert.equal(hitFor("https://example.com/selling").path, "/selling");
    assert.equal(hitFor("https://example.com/selling?step=2").path, "/selling");
    assert.equal(hitFor("https://example.com/selling#top").path, "/selling");
    assert.equal(hitFor("https://example.com/selling/fees?step=2#top").path, "/selling/fees");
    assert.equal(hitFor("https://example.com/").path, "/");
  });

  it("5 · the full address appears nowhere in the result", () => {
    const url = "https://example.com/selling?utm_source=facebook&step=2#top";
    const text = JSON.stringify(hitFor(url));
    assert.equal(text.includes(url), false);
    assert.equal(text.includes("example.com/selling"), false);
    assert.equal(text.includes("?"), false);
    assert.equal(text.includes("#"), false);
  });

  it("5 · the page's title comes back exactly as it was", () => {
    for (const title of ["", "  Selling: what comes first?  ", "Prix & délais #2", "t".repeat(300)]) {
      assert.equal(hitFor("https://example.com/selling", "", title).title, title);
    }
  });

  it("5 · a part of the path that holds an email is removed before it leaves the browser", () => {
    assert.equal(hitFor("https://example.com/thanks/pat@example.com/next").path, "/thanks/[removed]/next");
    assert.equal(hitFor("https://example.com/thanks/pat%40example.com").path, "/thanks/[removed]");
  });

  it("5 · a phone number in the path is removed before it leaves the browser, however it is written", () => {
    for (const number of ["9025550142", "902-555-0142", "(902)555-0142", "902%20555%200142", "%2B1%20902%20555%200142"]) {
      const hit = hitFor(`https://example.com/call/${number}/now?utm_source=email`);
      assert.equal(hit.path, "/call/[removed]/now", number);
      assert.equal(JSON.stringify(hit).includes("0142"), false, number);
    }
  });

  it("5 · listing numbers, dates and post ids in the path are kept", () => {
    for (const path of [
      "/listing/123456789", "/blog/2027-01-04", "/open-house-2027-01-04-1230", "/p/0123456789abcdef0123456789abcdef",
      "/p/01234567-89ab-cdef-0123-456789abcdef",
    ]) {
      assert.equal(hitFor(`https://example.com${path}`).path, path);
    }
  });

  it("6 · the four link labels are read from the address", () => {
    const hit = hitFor(
      "https://example.com/selling?utm_source=facebook&utm_medium=post&utm_campaign=spring&utm_content=abc123",
    );
    assert.deepEqual(hit.link, { source: "facebook", medium: "post", campaign: "spring", content: "abc123" });
  });

  it("6 · labels that are missing or empty are left out", () => {
    const hit = hitFor("https://example.com/selling?utm_source=facebook&utm_medium=");
    assert.deepEqual(hit.link, { source: "facebook" });
  });

  it("6 · an address with no link labels, or only empty ones, has no link", () => {
    assert.equal(hitFor("https://example.com/selling").link, null);
    assert.equal(hitFor("https://example.com/selling?step=2").link, null);
    assert.equal(hitFor("https://example.com/selling?utm_source=&utm_content=").link, null);
  });

  it("6 · labels are read back into plain words", () => {
    const hit = hitFor("https://example.com/selling?utm_source=facebook&utm_campaign=buy%26sell%20in%20spring");
    assert.deepEqual(hit.link, { source: "facebook", campaign: "buy&sell in spring" });
  });

  it("6 · a label of only spaces is left out", () => {
    assert.deepEqual(hitFor("https://example.com/selling?utm_source=facebook&utm_medium=%20%20").link, { source: "facebook" });
    assert.equal(hitFor("https://example.com/selling?utm_source=%20").link, null);
  });

  it("6 · a label that holds an email address is dropped, however the @ is written", () => {
    for (const email of ["pat@example.com", "pat%40example.com"]) {
      const hit = hitFor(`https://example.com/selling?utm_source=facebook&utm_campaign=${email}`);
      assert.deepEqual(hit.link, { source: "facebook" }, email);
      assert.equal(JSON.stringify(hit).includes("example"), false, email);
      assert.equal(hitFor(`https://example.com/selling?utm_content=${email}`).link, null, email);
    }
  });

  it("6 · when a label is there twice, the first one counts", () => {
    const hit = hitFor("https://example.com/selling?utm_source=facebook&utm_medium=post&utm_source=email");
    assert.deepEqual(hit.link, { source: "facebook", medium: "post" });
  });

  it("6 · an email, a name or an ad tracking code in the address appears nowhere", () => {
    const hit = hitFor(
      "https://example.com/selling?email=pat@example.com&name=Patsample&fbclid=FBCODE1&gclid=GCODE2" +
        "&utm_term=TERMWORD&utm_source=facebook",
    );
    assert.deepEqual(hit.link, { source: "facebook" });
    const text = JSON.stringify(hit);
    for (const secret of ["pat@", "Patsample", "FBCODE1", "GCODE2", "TERMWORD", "fbclid", "gclid", "email"]) {
      assert.equal(text.includes(secret), false, `${secret} must not leave the browser`);
    }
  });

  it("7 · the site they came from is kept as its name only, in lower case and without www", () => {
    const from = (referrer: string) => hitFor("https://example.com/selling", referrer).from;
    assert.equal(from("https://www.google.com/search?q=private+words"), "google.com");
    assert.equal(from("https://L.Instagram.com/some/path"), "l.instagram.com");
    assert.equal(from("https://WWW.Facebook.com/"), "facebook.com");
  });

  it("7 · another part of the web that shares the ending is still somewhere else", () => {
    assert.equal(hitFor("https://example.com/selling", "https://blog.example.com/a").from, "blog.example.com");
  });

  it("7 · no previous page means no 'from'", () => {
    assert.equal(hitFor("https://example.com/selling", "").from, null);
  });

  it("7 · a previous page that isn't a web address means no 'from'", () => {
    assert.equal(hitFor("https://example.com/selling", "not an address").from, null);
    assert.equal(hitFor("https://example.com/selling", "android-app://com.example.mail/").from, null);
  });

  it("7 · moving around the same site means no 'from', with or without www", () => {
    const from = (url: string, referrer: string) => hitFor(url, referrer).from;
    assert.equal(from("https://example.com/selling", "https://example.com/about"), null);
    assert.equal(from("https://www.example.com/selling", "https://www.example.com/about"), null);
    assert.equal(from("https://example.com/selling", "https://www.example.com/about"), null);
    assert.equal(from("https://www.example.com/selling", "https://Example.com/about"), null);
    assert.equal(from("https://example.com:3000/selling", "https://example.com:3000/about"), null);
  });

  it("7 · a port number is left off the site they came from", () => {
    assert.equal(hitFor("https://example.com/selling", "https://www.example.org:8443/a").from, "example.org");
  });

  it("8 · an address that can't be read counts as the home page with no link", () => {
    for (const url of ["", "not an address"]) {
      const hit = hitFor(url);
      assert.equal(hit.path, "/");
      assert.equal(hit.link, null);
    }
  });

  it("8 · even then, the site they came from is still read", () => {
    assert.equal(hitFor("not an address", "https://www.google.com/search?q=private").from, "google.com");
    assert.equal(hitFor("not an address", "").from, null);
  });
});

// ── consentMode ──

describe("consentMode: tell people, ask people, or stay off", () => {
  it("9 · a browser that says 'do not track me' is never tracked, wherever it is", () => {
    const places: [string | null, string | null][] = [
      ["CA", "NS"], ["CA", "QC"], ["US", "MA"], ["FR", null], [null, null],
    ];
    for (const [country, region] of places) {
      assert.equal(consentMode({ country, region, signal: true }), "off");
    }
  });

  it("10 · Canada outside Quebec gets the notice", () => {
    for (const region of ["NS", "PE", "ON", "BC"]) {
      assert.equal(consentMode({ country: "CA", region, signal: false }), "notice");
    }
  });

  it("10 · the United States gets the notice, whether or not the state is known", () => {
    assert.equal(consentMode({ country: "US", region: "MA", signal: false }), "notice");
    assert.equal(consentMode({ country: "US", region: null, signal: false }), "notice");
  });

  it("10 · small or capital letters in the place make no difference", () => {
    assert.equal(consentMode({ country: "ca", region: "ns", signal: false }), "notice");
    assert.equal(consentMode({ country: "us", region: "ma", signal: false }), "notice");
    assert.equal(consentMode({ country: "ca", region: "qc", signal: false }), "ask");
  });

  it("11 · Quebec is asked first", () => {
    assert.equal(consentMode({ country: "CA", region: "QC", signal: false }), "ask");
  });

  it("11 · Canada with an unknown or blank province is asked first", () => {
    for (const region of [null, "", " "]) assert.equal(consentMode({ country: "CA", region, signal: false }), "ask");
  });

  it("11 · any other country is asked first", () => {
    assert.equal(consentMode({ country: "FR", region: null, signal: false }), "ask");
    assert.equal(consentMode({ country: "GB", region: "ENG", signal: false }), "ask");
  });

  it("11 · an unknown country is asked first", () => {
    assert.equal(consentMode({ country: null, region: null, signal: false }), "ask");
    assert.equal(consentMode({ country: null, region: "NS", signal: false }), "ask");
  });
});
