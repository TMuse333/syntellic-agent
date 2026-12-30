/**
 * /w.js: WHAT RUNS ON A CLIENT'S SITE. scripts/build-w.mjs turns this file and
 * client.ts into public/w.js; run `npm run build:w` after changing either.
 *
 * The rules it keeps:
 * - It asks for the mode first. Before that nothing is stored and no hit is sent.
 * - It never reads what someone types: a sent form is only "form sent".
 * - It never throws into the page, and never holds it up.
 * - Same limits as client.ts: nothing newer than ES2017 at runtime.
 * Spec: visitorJourney() §6.
 */
import { consentMode, nextVisit, pageHit } from "./client";
import type { LinkTag, Stored } from "./client";

type Answer = "ok" | "yes" | "no";
interface Bar { text: string; yes: string; onYes: () => void }

/** What the rest of the page may use. */
export interface Waterline {
  /** For the chat widget: which visit this is, or null while nothing is being recorded. */
  visitId: () => string | null;
  /** The same as pressing "No thanks", for a button on the site's privacy page. */
  stop: () => void;
}

const VISIT_KEY = "w_visit";
const ANSWER_KEY = "w_answer";
/** Single-page apps set the new title a moment after the address. */
const TITLE_WAIT_MS = 200;
/** The server cuts to these too. Cut here as well, so a hit always fits in 2 KB. */
const MAX_CHARS = { path: 200, title: 120, label: 100 };
const TAP_NAMES = ["call", "email", "booking", "chat_open", "step", "guide"];

export function start(win: Window & typeof globalThis & { waterline?: Waterline }, doc: Document, script: Element | null): void {
  const siteId = script ? script.getAttribute("data-site") : null;
  if (win.waterline || !script || !siteId) return;
  const server = new URL((script as HTMLScriptElement).src).origin;

  let isOn = false;
  /** The visit this page was opened in. */
  let current: Stored | null = null;
  let path = "";
  let visibleSince: number | null = null;
  let unsentMs = 0;
  let waitingPage: number | null = null;
  let closeBar: () => void = () => undefined;
  /** Settles once every hit so far has arrived, so "No thanks" can't be overtaken by one. */
  let arrived: Promise<unknown> = Promise.resolve();

  win.waterline = { visitId: () => (isAllowed() && current ? current.visit : null), stop: safely(sayNo) };
  safely(askMode)();

  // ── may we? ──

  /** Also false once they said no in another tab. */
  function isAllowed(): boolean {
    if (isOn && readAnswer() === "no") isOn = false;
    return isOn;
  }

  function askMode(): void {
    const signal = (win.navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
    if (consentMode({ country: null, region: null, signal }) === "off") return;
    if (readAnswer() === "no") return forgetVisitor(); // only does something when it couldn't be done at the time
    win.fetch(server + "/api/visit/notice?site=" + encodeURIComponent(siteId!), { credentials: "omit", referrerPolicy: "no-referrer" })
      .then((answer) => answer.json())
      .then(safely((said: { mode?: string }) => decide(said.mode)))
      .catch(nothing);
  }

  function decide(mode: string | undefined): void {
    const answer = readAnswer();
    if (answer === "no") return;
    if (mode === "notice") {
      begin();
      if (answer === null) {
        showBar({
          text: "This site remembers the pages you read, to see what helps. If you contact us, we see them with your message.",
          yes: "OK",
          onYes: () => saveAnswer("ok"),
        });
      }
    } else if (mode === "ask") {
      if (answer === "yes") return begin();
      showBar({
        text: "Can this site remember the pages you read, to see what helps? If you contact us, we would see them with your message.",
        yes: "Yes",
        onYes: () => {
          saveAnswer("yes");
          begin();
        },
      });
    }
  }

  function sayNo(): void {
    saveAnswer("no");
    closeBar();
    isOn = false;
    if (waitingPage !== null) win.clearTimeout(waitingPage);
    fillVisitIds("");
    forgetVisitor();
  }

  /** The id stays in the browser until the server has answered, so a lost request is made again on the next page. */
  function forgetVisitor(): void {
    const known = readVisit() || current;
    current = null;
    if (!known) return;
    arrived.then(() =>
      win.fetch(server + "/api/visit", {
        method: "DELETE", credentials: "omit", referrerPolicy: "no-referrer",
        body: JSON.stringify({ siteId, visitor: known.visitor }),
      })
    ).then(safely(() => win.localStorage.removeItem(VISIT_KEY))).catch(nothing);
  }

  // ── what is remembered in the browser ──

  function readAnswer(): Answer | null {
    return win.localStorage.getItem(ANSWER_KEY) as Answer | null;
  }

  function saveAnswer(answer: Answer): void {
    win.localStorage.setItem(ANSWER_KEY, answer);
  }

  function readVisit(): Stored | null {
    try {
      const known = JSON.parse(win.localStorage.getItem(VISIT_KEY) || "null") as Stored | null;
      const isWhole = known && /^v_[a-z0-9]{16,32}$/.test(known.visitor) && /^s_[a-z0-9]{16,32}$/.test(known.visit) && typeof known.last === "number";
      return isWhole ? known : null;
    } catch (_error) { // eslint-disable-line @typescript-eslint/no-unused-vars -- `catch {` is newer than ES2017
      return null;
    }
  }

  function saveVisit(visit: Stored): void {
    win.localStorage.setItem(VISIT_KEY, JSON.stringify(visit));
  }

  /** They're on this page now. Another tab may be in a newer visit by now; that one is left alone. */
  function keepAlive(): void {
    if (!current) return;
    current.last = Date.now();
    const known = readVisit();
    if (known && known.visit === current.visit) saveVisit(current);
  }

  function mint(prefix: "v" | "s"): string {
    const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
    return prefix + "_" + Array.from(win.crypto.getRandomValues(new Uint8Array(20)), (n) => letters[n % letters.length]).join("");
  }

  // ── sending ──

  function send(hit: { type: string; [field: string]: unknown }): void {
    if (!current || !isAllowed()) return;
    const body = JSON.stringify(Object.assign({ siteId, visitor: current.visitor, visit: current.visit }, hit));
    const url = server + "/api/visit";
    // `keepalive` lets a hit outlive the page. A browser without it has sendBeacon for the last one.
    if (hit.type === "leave" && !("keepalive" in win.Request.prototype) && win.navigator.sendBeacon) {
      win.navigator.sendBeacon(url, body);
      return;
    }
    const sent = win.fetch(url, { method: "POST", body, keepalive: true, credentials: "omit", referrerPolicy: "no-referrer" }).catch(nothing);
    arrived = Promise.all([arrived, sent]);
  }

  // ── pages and time ──

  function begin(): void {
    if (isOn) return;
    // A tab opened in the background, or made ready ahead of time, hasn't been seen yet.
    if (doc.visibilityState === "hidden") {
      doc.addEventListener("visibilitychange", safely(begin), { once: true });
      return;
    }
    isOn = true;
    if (!isAllowed()) return;
    openPage(doc.referrer);
    listen();
  }

  function openPage(referrer: string): void {
    if (!isAllowed()) return;
    const page = pageHit({ url: win.location.href, referrer, title: doc.title });
    const link = page.link ? cutLabels(page.link) : null;
    current = nextVisit(readVisit(), Date.now(), link ? JSON.stringify(link) : null, mint).stored;
    saveVisit(current);
    path = page.path.slice(0, MAX_CHARS.path);
    startClock();
    send({ type: "page", path, title: page.title.slice(0, MAX_CHARS.title), link, from: page.from });
    fillVisitIds(current.visit);
  }

  function cutLabels(link: LinkTag): LinkTag {
    (Object.keys(link) as (keyof LinkTag)[]).forEach((label) => {
      link[label] = String(link[label]).slice(0, MAX_CHARS.label);
    });
    return link;
  }

  function startClock(): void {
    unsentMs = 0;
    visibleSince = doc.visibilityState === "hidden" ? null : Date.now();
  }

  /** The seconds this page was on screen since the last time they were sent. */
  function sendSeconds(): void {
    sendWaitingPage();
    if (visibleSince !== null) {
      const now = Date.now();
      unsentMs += now - visibleSince;
      visibleSince = doc.visibilityState === "hidden" ? null : now;
    }
    const seconds = Math.floor(unsentMs / 1000);
    if (seconds < 1) return;
    unsentMs -= seconds * 1000;
    send({ type: "leave", path, seconds });
  }

  /** A single-page app changed the address. Only another path is another page. */
  function addressChanged(): void {
    if (!isAllowed()) return;
    const next = pageHit({ url: win.location.href, referrer: "", title: "" }).path.slice(0, MAX_CHARS.path);
    if (next === path) return;
    // A page that was replaced before its title was set was only passed through.
    if (waitingPage !== null) win.clearTimeout(waitingPage);
    else sendSeconds();
    path = next;
    startClock();
    waitingPage = win.setTimeout(safely(sendWaitingPage), TITLE_WAIT_MS);
  }

  function sendWaitingPage(): void {
    if (waitingPage === null) return;
    win.clearTimeout(waitingPage);
    waitingPage = null;
    const opened = visibleSince;
    openPage("");
    visibleSince = opened; // the wait for the title counts too
  }

  /** After a quiet half hour this is a new visit, and the page they're on is its first. */
  function stillHere(): void {
    sendWaitingPage();
    if (!current) return;
    if (nextVisit(current, Date.now(), null, mint).isNew) {
      sendSeconds(); // for the visit that ended
      openPage("");
    } else keepAlive();
  }

  // ── listening ──

  function listen(): void {
    on(doc, "visibilitychange", () => {
      if (doc.visibilityState === "hidden") {
        sendSeconds();
        return keepAlive(); // they were here until now
      }
      stillHere();
      if (visibleSince === null) visibleSince = Date.now();
    });
    on(win, "pagehide", () => {
      sendSeconds();
      keepAlive();
      visibleSince = null;
    });
    // Back to a page the browser had kept whole: it is opened again.
    on(win, "pageshow", (event) => {
      if ((event as PageTransitionEvent).persisted) openPage("");
    });
    on(win, "popstate", addressChanged);
    (["pushState", "replaceState"] as const).forEach((name) => {
      const original = win.history[name];
      win.history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
        const result = original.apply(this, args);
        safely(addressChanged)();
        return result;
      };
    });
    on(doc, "click", (event) => sendTap(event.target as Element | null));
    on(doc, "submit", (event) => sendForm(event.target as HTMLFormElement));
    // A form that came onto the page later gets its visit id as soon as someone is in it.
    on(doc, "focusin", () => fillVisitIds(current ? current.visit : ""));
  }

  /** Before the page's own handlers, and without a way to stop or slow the event. */
  function on(target: EventTarget, name: string, handle: (event: Event) => void): void {
    target.addEventListener(name, safely((event: Event) => {
      if (isAllowed()) handle(event);
    }), { capture: true, passive: true });
  }

  function sendTap(target: Element | null): void {
    const found = target && target.closest ? target.closest("[data-w],a[href]") : null;
    if (!found) return;
    const marked = found.getAttribute("data-w") || nameFromLink(found) || "";
    const colon = marked.indexOf(":");
    const tap = colon < 0 ? marked : marked.slice(0, colon);
    if (TAP_NAMES.indexOf(tap) < 0) return;
    stillHere();
    send({ type: "tap", path, tap, ref: colon < 0 ? null : marked.slice(colon + 1) });
  }

  /** A plain link inside a marked button still counts as that button. */
  function nameFromLink(link: Element): string | null {
    const href = link.getAttribute("href") || "";
    if (/^\s*tel:/i.test(href)) return "call";
    if (/^\s*mailto:/i.test(href)) return "email";
    const around = link.closest("[data-w]");
    return around ? around.getAttribute("data-w") : null;
  }

  /** Only that it was sent. A search box isn't a form someone reaches out with. */
  function sendForm(form: HTMLFormElement): void {
    if (!form.querySelector || form.closest("[role=search]") || form.querySelector("input[type=search]")) return;
    stillHere();
    fillVisitIds(current ? current.visit : "");
    send({ type: "form_sent", path });
  }

  /** Writes to the site's own hidden `visitId` fields. Nothing is ever read from a field. */
  function fillVisitIds(visit: string): void {
    doc.querySelectorAll<HTMLInputElement>('input[type=hidden][name="visitId"]').forEach((field) => {
      field.value = visit;
    });
  }

  // ── the notice bar ──

  function showBar(bar: Bar): void {
    if (!doc.body) {
      doc.addEventListener("DOMContentLoaded", safely(() => showBar(bar)), { once: true });
      return;
    }
    const holder = doc.createElement("div");
    const root = holder.attachShadow({ mode: "open" }); // the site's styles stay out, and ours stay in
    closeBar = () => holder.remove();

    addStyle(root);
    const box = doc.createElement("div");
    box.className = "bar";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "What this site remembers");
    const text = doc.createElement("p");
    text.textContent = bar.text;
    box.append(text, barButton(bar.yes, () => {
      closeBar();
      bar.onYes();
    }), barButton("No thanks", sayNo));
    root.appendChild(box);
    doc.body.appendChild(holder);
  }

  /** A sheet made in code also works on a site whose rules forbid inline styles. */
  function addStyle(root: ShadowRoot): void {
    if (root.adoptedStyleSheets && win.CSSStyleSheet && "replaceSync" in win.CSSStyleSheet.prototype) {
      const sheet = new win.CSSStyleSheet();
      sheet.replaceSync(BAR_STYLE);
      root.adoptedStyleSheets = [sheet];
      return;
    }
    const style = doc.createElement("style");
    style.textContent = BAR_STYLE;
    root.appendChild(style);
  }

  function barButton(label: string, press: () => void): HTMLButtonElement {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", safely(press));
    return button;
  }
}

/** A mistake in here, or a browser that blocks something, never reaches the site. */
function safely<Args extends unknown[]>(work: (...args: Args) => void): (...args: Args) => void {
  return (...args) => {
    try {
      work(...args);
    } catch (_error) { // eslint-disable-line @typescript-eslint/no-unused-vars -- see above
      // Not measured, and that's all.
    }
  };
}

function nothing(): void {
  // A lost hit is a lost hit.
}

/** Small, in the corner away from the usual chat button. A site sets its colours with the --w-... variables. */
const BAR_STYLE = `
:host { all: initial; }
.bar {
  position: fixed; z-index: 2147483000; left: 12px; bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box; width: 340px; max-width: calc(100vw - 24px); padding: 12px 14px;
  font: 14px/1.45 var(--w-font, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  color: var(--w-text, #1c1c1c); background: var(--w-background, #ffffff);
  border: 1px solid var(--w-border, #c9c9c9); border-radius: var(--w-radius, 10px);
  box-shadow: 0 2px 12px rgba(0, 0, 0, .15);
}
p { margin: 0 0 10px; }
button {
  min-height: 40px; margin: 0 8px 0 0; padding: 0 16px; font: inherit; font-weight: 600; cursor: pointer;
  color: var(--w-button-text, #1c1c1c); background: var(--w-button-background, #ececec);
  border: 1px solid var(--w-border, #c9c9c9); border-radius: var(--w-radius, 10px);
}
button:focus-visible { outline: 2px solid var(--w-text, #1c1c1c); outline-offset: 2px; }
@media print { .bar { display: none; } }
`;
