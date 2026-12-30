/**
 * THE BROWSER'S PART of the visitor journey. This file is bundled into /w.js
 * and runs on clients' sites, so: no imports, small, and nothing newer than
 * ES2017 at runtime (no lookbehind, no object spread, no `?.` or `??`, no `1_000`).
 *
 * Its main job is what does NOT leave the browser: the rest of an address
 * after `?`, emails and phone numbers in a path, the full referring address.
 */

export interface Stored { visitor: string; visit: string; last: number; tag: string | null }
export interface LinkTag { source?: string; medium?: string; campaign?: string; content?: string }

/** A quiet gap longer than this ends the visit. */
const VISIT_GAP_MS = 30 * 60 * 1000;
/** The only link labels ever read, in the order they are written back (rule 39). */
export const LINK_LABELS = ["source", "medium", "campaign", "content"] as const;
/** What stands in for a part of a path that could name a person. */
const REMOVED = "[removed]";

// ── is this the same visit? ──

export function nextVisit(
  stored: Stored | null,
  now: number,
  tag: string | null,
  mint: (prefix: "v" | "s") => string
): { stored: Stored; isNew: boolean } {
  if (!stored) return { stored: { visitor: mint("v"), visit: mint("s"), last: now, tag }, isNew: true };

  const tooLong = now - stored.last > VISIT_GAP_MS;
  const otherLink = tag !== null && tag !== stored.tag; // the same link again is a reload (rule 3)
  if (tooLong || otherLink) {
    return { stored: { visitor: stored.visitor, visit: mint("s"), last: now, tag }, isNew: true };
  }
  return { stored: { visitor: stored.visitor, visit: stored.visit, last: now, tag: stored.tag }, isNew: false };
}

// ── what may leave the browser about a page ──

export function pageHit(input: { url: string; referrer: string; title: string }): {
  path: string;
  title: string;
  link: LinkTag | null;
  from: string | null;
} {
  const page = webAddress(input.url);
  return {
    path: page ? cleanPath(page.pathname) : "/",
    title: input.title,
    link: page ? readLabels((label) => page.searchParams.get("utm_" + label)) : null,
    from: cameFrom(input.referrer, page),
  };
}

/** Only the site's name, and only when it's another site (rule 7). */
function cameFrom(referrer: string, page: URL | null): string | null {
  const previous = webAddress(referrer);
  if (!previous) return null;
  const host = bareHost(previous.hostname);
  return page && host === bareHost(page.hostname) ? null : host;
}

/** The four link labels, from wherever `read` finds them. None usable → null. */
export function readLabels(read: (label: keyof LinkTag) => unknown): LinkTag | null {
  const link: LinkTag = {};
  LINK_LABELS.forEach((label) => {
    const value = read(label);
    if (isUsableLabel(value)) link[label] = value;
  });
  return Object.keys(link).length > 0 ? link : null;
}

/** A label that could hold an email address is dropped whole (rules 6 and 15). */
function isUsableLabel(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "" && !holdsAt(value);
}

/** The path alone, with any part that could name a person taken out (rules 5 and 16). */
export function cleanPath(path: string): string {
  return path
    .split(/[?#]/)[0]
    .split("/")
    .map((part) => (isPrivate(part) ? REMOVED : part))
    .join("/");
}

function isPrivate(part: string): boolean {
  const text = decoded(part);
  if (holdsAt(text)) return true;
  if (isHexId(text)) return false;
  return hasPhoneNumber(text);
}

function holdsAt(text: string): boolean {
  return /@|%40/i.test(text);
}

/** A 32-digit hex id, such as a Notion page id. Dashes don't matter. */
export function isHexId(text: string): boolean {
  return /^[0-9a-f]{32}$/i.test(text.replace(/-/g, ""));
}

/** 10 or more digits in a row once the usual separators are gone. Dates don't count. */
function hasPhoneNumber(text: string): boolean {
  const withoutDates = text.replace(/(^|\D)(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/g, "$1x");
  return /\d{10}/.test(withoutDates.replace(/[\s.+()[\]{}\-\u2010-\u2015]/g, ""));
}

function decoded(part: string): string {
  const text = attempt(() => decodeURIComponent(part));
  return text === null ? part : text;
}

/** An http(s) address, or null for anything else. */
export function webAddress(text: string): URL | null {
  const url = attempt(() => new URL(text));
  return url && /^https?:$/.test(url.protocol) ? url : null;
}

/** A host as we compare and keep it: lower case, no leading "www.". */
export function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function attempt<T>(make: () => T): T | null {
  try {
    return make();
  } catch (_error) { // eslint-disable-line @typescript-eslint/no-unused-vars -- `catch {` is newer than ES2017
    return null;
  }
}

// ── tell them, ask them, or stay off ──

export function consentMode(input: { country: string | null; region: string | null; signal: boolean }): "notice" | "ask" | "off" {
  if (input.signal) return "off";
  const country = placeCode(input.country);
  const region = placeCode(input.region);
  if (country === "US") return "notice";
  if (country === "CA" && region !== "" && region !== "QC") return "notice";
  return "ask"; // Quebec, everywhere else, and when we don't know
}

function placeCode(code: string | null): string {
  return (code || "").trim().toUpperCase();
}
