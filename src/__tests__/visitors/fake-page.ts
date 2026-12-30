/**
 * Just enough of a browser to run start() from browser.ts without one: a page
 * with an address, storage, a clock that only moves when told, and a server
 * that notes what it was sent. Selectors are only the kinds browser.ts uses.
 */
import { start } from "../../lib/visitors/browser";
import type { Waterline } from "../../lib/visitors/browser";

type Handler = (event: unknown) => void;
export interface Sent { method: string; path: string; body: Record<string, unknown> | null }

class Listeners {
  private handlers = new Map<string, { handle: Handler; once: boolean }[]>();
  addEventListener(name: string, handle: Handler, options: { once?: boolean } = {}) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), { handle, once: options.once === true }]);
  }
  fire(name: string, event: Record<string, unknown> = {}) {
    const all = this.handlers.get(name) ?? [];
    this.handlers.set(name, all.filter((one) => !one.once));
    for (const { handle } of all) handle({ type: name, ...event });
  }
}

export class El extends Listeners {
  children: El[] = [];
  parent: El | null = null;
  value = "";
  textContent = "";
  className = "";
  type = "";
  adoptedStyleSheets: unknown = undefined;
  tag: string;
  attributes: Record<string, string>;
  constructor(tag: string, attributes: Record<string, string> = {}, children: El[] = []) {
    super();
    this.tag = tag;
    this.attributes = attributes;
    this.append(...children);
  }
  get src() { return this.attributes.src; }
  getAttribute(name: string) { return this.attributes[name] ?? null; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  append(...added: El[]) { for (const one of added) { one.parent = this; this.children.push(one); } }
  appendChild(added: El) { this.append(added); return added; }
  attachShadow() { return this.appendChild(new El("shadow")); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((one) => one !== this); }
  all(): El[] { return this.children.flatMap((one) => [one, ...one.all()]); }
  matches(selector: string): boolean {
    return selector.split(",").some((one) => {
      const [, tag, rest] = one.trim().match(/^(\w*)(.*)$/)!;
      const wanted = [...rest.matchAll(/\[([\w-]+)(?:="?([^"\]]+)"?)?\]/g)];
      return (tag === "" || tag === this.tag) && wanted.every(([, name, value]) => name in this.attributes && (value === undefined || this.attributes[name] === value));
    });
  }
  closest(selector: string): El | null { return this.matches(selector) ? this : this.parent?.closest(selector) ?? null; }
  querySelector(selector: string) { return this.all().find((one) => one.matches(selector)) ?? null; }
  querySelectorAll(selector: string) { return this.all().filter((one) => one.matches(selector)); }
}

export interface FakePage {
  sent: Sent[];
  /** Only the hits, without the site and visitor ids. */
  hits(): Record<string, unknown>[];
  storage: Map<string, string>;
  body: El;
  bar(): { text: string; buttons: string[] } | null;
  press(label: string): Promise<void>;
  click(target: El): void;
  submit(form: El): void;
  focus(): void;
  hide(): void;
  show(): void;
  /** Time passes, and what was waiting for it runs. */
  wait(ms: number): void;
  go(path: string, title?: string): void;
  waterline(): Waterline | undefined;
  /** Lets the answers from the server arrive. */
  settle(): Promise<void>;
  /** The same browser opens another page of the site. */
  open(url: string, more?: PageOptions): Promise<FakePage>;
}

export interface PageOptions {
  mode?: string; title?: string; referrer?: string; signal?: boolean; hidden?: boolean;
  body?: El[]; storage?: Map<string, string>; brokenStorage?: boolean; server?: (sent: Sent) => Promise<unknown>;
}

const realNow = Date.now;
let clock = Date.UTC(2027, 0, 4, 23, 12);
/** Call after each test: the clock is the only thing shared with the rest of the process. */
export function restoreClock(): void {
  Date.now = realNow;
}

export async function openPage(url: string, options: PageOptions = {}): Promise<FakePage> {
  Date.now = () => clock;
  const storage = options.storage ?? new Map<string, string>();
  const sent: Sent[] = [];
  const timers = new Map<number, { at: number; run: () => void }>();
  let timerId = 0;
  const body = new El("body", {}, options.body);
  const doc = Object.assign(new Listeners(), {
    title: options.title ?? "Home", referrer: options.referrer ?? "", visibilityState: options.hidden ? "hidden" : "visible", body,
    createElement: (tag: string) => new El(tag),
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
  });
  const location = { href: url };
  const useAddress = (_state: unknown, _title: string, next?: string) => {
    if (next) location.href = new URL(next, location.href).href;
    return "the page's own result";
  };
  const guard = () => {
    if (options.brokenStorage) throw new Error("storage is blocked");
  };
  const win = Object.assign(new Listeners(), {
    location, waterline: undefined as Waterline | undefined,
    navigator: { globalPrivacyControl: options.signal === true },
    history: { pushState: useAddress, replaceState: useAddress },
    crypto: { getRandomValues: (list: Uint8Array) => list.map(() => Math.floor(Math.random() * 256)) },
    Request: class { get keepalive() { return true; } },
    localStorage: {
      getItem: (key: string) => (guard(), storage.get(key) ?? null),
      setItem: (key: string, value: string) => (guard(), void storage.set(key, value)),
      removeItem: (key: string) => (guard(), void storage.delete(key)),
    },
    setTimeout: (run: () => void, ms: number) => (timers.set(++timerId, { at: clock + ms, run }), timerId),
    clearTimeout: (id: number) => void timers.delete(id),
    fetch: async (address: string, init: { method?: string; body?: string } = {}) => {
      const one: Sent = { method: init.method ?? "GET", path: new URL(address).pathname + new URL(address).search, body: init.body ? JSON.parse(init.body) : null };
      sent.push(one);
      await options.server?.(one);
      return { json: async () => ({ mode: options.mode ?? "notice" }) };
    },
  });
  const script = new El("script", { "data-site": "st_k3f9x2m7q1ab", src: "https://agent.example/w.js" });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const barBox = () => body.all().find((one) => one.className === "bar") ?? null;

  start(win as unknown as Parameters<typeof start>[0], doc as unknown as Document, script as unknown as Element);
  await settle();

  const page: FakePage = {
    sent, storage, body, settle,
    hits: () => sent.filter((one) => one.method === "POST").map((one) => {
      const { siteId, visitor, visit, ...hit } = one.body!;
      void siteId; void visitor; void visit;
      return hit;
    }),
    bar: () => {
      const box = barBox();
      return box && { text: box.children[0].textContent, buttons: box.children.filter((one) => one.tag === "button").map((one) => one.textContent) };
    },
    press: async (label) => {
      barBox()!.children.find((one) => one.textContent === label)!.fire("click");
      await settle();
    },
    click: (target) => doc.fire("click", { target }),
    submit: (form) => doc.fire("submit", { target: form }),
    focus: () => doc.fire("focusin"),
    hide: () => { doc.visibilityState = "hidden"; doc.fire("visibilitychange"); },
    show: () => { doc.visibilityState = "visible"; doc.fire("visibilitychange"); },
    wait: (ms) => {
      clock += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.run(); }
    },
    go: (path, title) => {
      const result = win.history.pushState(null, "", path);
      if (result !== "the page's own result") throw new Error("the site's own call was changed");
      if (title) doc.title = title;
    },
    waterline: () => win.waterline,
    open: (next, more = {}) => openPage(next, { mode: options.mode, ...more, storage }),
  };
  return page;
}
