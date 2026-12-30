/**
 * THE ENTROPY OBJECT: one per person. It starts with what everyone should know
 * about the owner, gains a part for each situation that opens, and ticks a
 * question off once an answer to it was read. The page, the stats, the chatbot
 * and the lead all read this one object.
 *
 * Pure, and worked out from the records each time. Rule numbers refer to the
 * visitorJourney() spec, §7.1.
 */
import { aToZ, byTime, idKey, isFromSearch, unique } from "./journey";
import type { ItemRef, LeadRef, VisitRecord } from "./journey";

// ── the site's object ──
// These four mirror strategy's src/lib/strategy-lists/site-object.ts, where the
// object is made. A change there has to be made here too.

export type AnswerKind = "facts" | "proof" | "agent";
export interface SiteLine {
  questionId: string; text: string; publicText: string; kind: AnswerKind;
  /** Free items that answer it. */
  itemIds: string[];
  /** Items that answer it behind the email. */
  gatedItemIds: string[];
  alsoAsked: string[];
}
export interface SitePart {
  situationId: string | null; title: string; parentId: string | null; lines: SiteLine[];
  gaps: { noContent: string[]; onlyBehindEmail: string[]; missing: "proof" | "agent" | null };
}
export interface SiteObject { owner: SitePart; situations: SitePart[] }

// ── the visitor's object ──

export type LineStatus = "read" | "shown" | "asked" | "behind_email" | "not_made" | "not_seen";
export type Ending = "booked" | "form" | "guide" | "contact" | "left";
export type OpenedBy = "site" | "entry" | "read" | "chat" | "parent";
export type ToldField = "area" | "property" | "timing" | "reason" | "worry";
export interface Told { field: ToldField; value: string; quote: string; at: number }
export interface ObjectLine {
  questionId: string; text: string; publicText: string; kind: AnswerKind; status: LineStatus; seconds: number;
  /** The items they opened. */
  itemIds: string[];
  /** Every item that answers it and isn't behind the email. */
  freeItemIds: string[];
  onlyGuide: boolean;
}
export interface ObjectPart { situationId: string | null; title: string; openedBy: OpenedBy; openedAt: number; lines: ObjectLine[] }
export interface EntropyObject {
  person: string; until: number; parts: ObjectPart[]; told: Told[]; asked: string[]; steps: string[];
  answered: number; total: number; ending: Ending; lastItemId: string | null;
}
export type ObjectState = "new" | "open" | "filling" | "learning" | "paused" | "reached_out";
export interface VisitorLine { text: string; state: "covered" | "next" | "open"; action: "read" | "guide" | "ask"; itemId: string | null }
export interface WhyStats {
  situationId: string | null; title: string; reachedOut: number; left: number; tooEarly: boolean;
  endings: Record<Ending, number>;
  lines: { questionId: string; text: string; kind: AnswerKind; readByReachedOut: number; readByLeft: number; openForLeft: number }[];
  lastBefore: { itemId: string; people: number }[]; asked: { question: string; people: number }[];
}

const READ_SECONDS = 15;
const PAUSED_MS = 1_800_000;
const MONTH_MS = 30 * 86_400_000;
const ENOUGH_PEOPLE = 10;
/** Strongest first: of several leads, the first of these gives the ending (rule 63). */
const ENDINGS: readonly [LeadRef["leadType"], Ending][] = [
  ["booking", "booked"], ["website_form", "form"], ["guide", "guide"], ["nurture", "contact"],
];

/** Words compared without case or extra spaces. */
function plainWords(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/** The same question, however it was typed (rule 69). */
function questionKey(question: string): string {
  return plainWords(question).replace(/ ?\?$/, "");
}

// ── keepTold: only what they really said ──

export function keepTold(told: Told[], messages: string[]): Told[] {
  const said = messages.map(plainWords);
  const quoted = told.filter((entry) => {
    const quote = plainWords(entry.quote);
    return quote !== "" && said.some((message) => message.includes(quote));
  });
  const newest = new Map<ToldField, Told>();
  for (const entry of [...quoted].sort(byTime)) newest.set(entry.field, entry); // at the same time, the later in the list wins
  return [...newest.values()].sort(byTime);
}

// ── entropyObject ──

export function entropyObject(input: {
  person: string;
  site: SiteObject;
  records: VisitRecord[];
  leads: LeadRef[];
  told: Told[];
  items: ItemRef[];
  until: number | null;
}): EntropyObject {
  const { ending, reachedOutAt } = howItEnded(input.leads, input.until);
  const until = input.until ?? reachedOutAt ?? newestMoment(input.records, input.told) + 1;
  const seen = whatHappenedBefore(until, input.records);
  if (seen.visits.length === 0) throw new RangeError("entropyObject needs a visit that started before the end time");

  const openings = openParts(input.site, seen, input.items);
  const siteLines = openings.flatMap((opening) => opening.part.lines);
  const listedIn = firstPartOf(openings);
  const parts = openings.map(({ part, openedBy, openedAt }): ObjectPart => ({
    situationId: part.situationId, title: part.title, openedBy, openedAt,
    lines: part.lines.filter((line) => listedIn.get(line.questionId) === part).map((line) => objectLine(line, seen)),
  }));
  const lines = parts.flatMap((part) => part.lines);
  const lastPage = [...seen.pages].reverse().find((page) => page.itemId !== null);

  return {
    person: input.person,
    until,
    parts,
    told: input.told.filter((entry) => entry.at < until).sort(byTime),
    asked: newQuestions(seen.questions, siteLines),
    steps: unique(seen.taps.flatMap(({ tap, ref }) => (tap === "step" && ref !== null ? [ref] : []))),
    answered: lines.filter((line) => line.status === "read").length,
    total: lines.length,
    ending,
    lastItemId: lastPage?.itemId ?? null,
  };
}

/** The strongest lead gives the ending, and the first of its type the time (rules 63, 64). */
function howItEnded(leads: LeadRef[], until: number | null): { ending: Ending; reachedOutAt: number | null } {
  const counted = leads.filter((lead) => until === null || lead.createdAt <= until);
  for (const [leadType, ending] of ENDINGS) {
    const times = counted.filter((lead) => lead.leadType === leadType).map((lead) => lead.createdAt);
    if (times.length > 0) return { ending, reachedOutAt: Math.min(...times) };
  }
  return { ending: "left", reachedOutAt: null };
}

/** The last hit, page, or anything in the chat: someone can chat on long after their last page (rule 64). */
function newestMoment(records: VisitRecord[], told: Told[]): number {
  const inRecords = records.flatMap(({ lastAt, pages, chat }) => {
    const inChat = chat ? [...chat.situations, ...chat.unanswered, ...chat.shown] : [];
    return [lastAt, ...[...pages, ...inChat].map((one) => one.at)];
  });
  return Math.max(...inRecords, ...told.map((entry) => entry.at));
}

/** Everything that counts, over all their visits, in time order. */
interface Seen {
  visits: VisitRecord[];
  pages: VisitRecord["pages"];
  taps: VisitRecord["taps"];
  situations: { situationId: string; at: number }[];
  questions: { question: string; at: number }[];
  /** Seconds per item they opened. An item opened for no time at all is in here with 0. */
  secondsOn: Map<string, number>;
  /** Items the chatbot put in front of them. */
  shown: Set<string>;
  /** Unanswered questions, ready to compare. */
  askedKeys: Set<string>;
}

/** Only what came before `until`, so reading on after reaching out never explains why they did (rule 64). */
function whatHappenedBefore(until: number, records: VisitRecord[]): Seen {
  const before = <T extends { at: number }>(list: T[]) => list.filter((one) => one.at < until).sort(byTime);
  const visits = records
    .filter((record) => record.startedAt < until)
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((record) => ({ ...record, pages: before(record.pages) }));
  const chats = visits.flatMap((visit) => visit.chat ?? []);

  const pages = before(visits.flatMap((visit) => visit.pages));
  const questions = before(chats.flatMap((chat) => chat.unanswered));
  const secondsOn = new Map<string, number>();
  for (const { itemId, seconds } of pages) {
    if (itemId !== null) secondsOn.set(idKey(itemId), (secondsOn.get(idKey(itemId)) ?? 0) + seconds);
  }
  return {
    visits, pages, questions, secondsOn,
    taps: before(visits.flatMap((visit) => visit.taps)),
    situations: before(chats.flatMap((chat) => chat.situations)),
    shown: new Set(before(chats.flatMap((chat) => chat.shown)).map((item) => idKey(item.itemId))),
    askedKeys: new Set(questions.map(({ question }) => questionKey(question))),
  };
}

// ── which parts are open ──

interface Opening { part: SitePart; openedBy: OpenedBy; openedAt: number }
interface Opener { situationId: string; at: number; by: OpenedBy }

/** The owner part, then each situation once, in the order they opened (rules 65 to 67). */
function openParts(site: SiteObject, seen: Seen, items: ItemRef[]): Opening[] {
  const situationOf = new Map([...items].reverse().map((item) => [idKey(item.id), item.situationId])); // the first in the list wins
  const openers: Opener[] = [
    // At the same moment: entry, then chat, then read. The sort keeps this order.
    ...openedByEntry(seen, situationOf),
    ...seen.situations.map(({ situationId, at }): Opener => ({ situationId, at, by: "chat" })),
    ...openedByReading(seen, situationOf),
  ].sort(byTime);

  const openings: Opening[] = [{ part: site.owner, openedBy: "site", openedAt: seen.visits[0].startedAt }];
  const open = (part: SitePart, openedBy: OpenedBy, openedAt: number) => {
    if (!openings.some((opening) => opening.part === part)) openings.push({ part, openedBy, openedAt });
  };
  for (const { situationId, at, by } of openers) {
    const part = findPart(site, situationId);
    if (!part || openings.some((opening) => opening.part === part)) continue;
    for (const parent of parentsOf(part, site)) open(parent, "parent", at);
    open(part, by, at);
  }
  return openings;
}

/** The post they came in on or, from a search engine, the first page they landed on. */
function openedByEntry(seen: Seen, situationOf: Map<string, string | null>): Opener[] {
  return seen.visits.flatMap(({ entry, pages, startedAt }): Opener[] => {
    const itemId = entry.postId ?? (isFromSearch(entry) ? pages[0]?.itemId : null);
    const situationId = itemId ? situationOf.get(idKey(itemId)) : null;
    return situationId ? [{ situationId, at: startedAt, by: "entry" }] : [];
  });
}

/** 15 seconds on a situation's own items, dated from the page that got them there. */
function openedByReading(seen: Seen, situationOf: Map<string, string | null>): Opener[] {
  const secondsIn = new Map<string, number>();
  return seen.pages.flatMap(({ itemId, seconds, at }): Opener[] => {
    const situationId = itemId === null ? null : situationOf.get(idKey(itemId));
    if (!situationId) return [];
    const sofar = secondsIn.get(situationId) ?? 0;
    secondsIn.set(situationId, sofar + seconds);
    return sofar < READ_SECONDS && sofar + seconds >= READ_SECONDS ? [{ situationId, at, by: "read" }] : [];
  });
}

function findPart(site: SiteObject, situationId: string | null): SitePart | null {
  return site.situations.find((part) => part.situationId === situationId) ?? null;
}

/** Topmost first. An unknown parent ends the climb, and so does a loop. */
function parentsOf(part: SitePart, site: SiteObject): SitePart[] {
  const climbed = [part];
  let parent = findPart(site, part.parentId);
  while (parent && !climbed.includes(parent)) {
    climbed.push(parent);
    parent = findPart(site, parent.parentId);
  }
  return climbed.slice(1).reverse();
}

// ── where each question stands ──

/** A question in two open parts is listed only in the one opened first (rule 70). */
function firstPartOf(openings: Opening[]): Map<string, SitePart> {
  const first = new Map<string, SitePart>();
  for (const { part } of openings) {
    for (const { questionId } of part.lines) if (!first.has(questionId)) first.set(questionId, part);
  }
  return first;
}

function objectLine(line: SiteLine, seen: Seen): ObjectLine {
  const itemIds = unique([...line.itemIds, ...line.gatedItemIds]);
  const opened = itemIds.filter((id) => seen.secondsOn.has(idKey(id)));
  const seconds = opened.reduce((total, id) => total + (seen.secondsOn.get(idKey(id)) ?? 0), 0);
  return {
    questionId: line.questionId, text: line.text, publicText: line.publicText, kind: line.kind,
    status: lineStatus(line, seconds, opened.length > 0, seen),
    seconds,
    itemIds: opened,
    freeItemIds: [...line.itemIds],
    onlyGuide: line.itemIds.length === 0 && line.gatedItemIds.length > 0,
  };
}

/** The first that fits (rules 68, 69). */
function lineStatus(line: SiteLine, seconds: number, wasOpened: boolean, seen: Seen): LineStatus {
  const itemIds = [...line.itemIds, ...line.gatedItemIds];
  if (seconds >= READ_SECONDS) return "read";
  if (wasOpened || itemIds.some((id) => seen.shown.has(idKey(id)))) return "shown";
  if (wordings(line).some((key) => seen.askedKeys.has(key))) return "asked";
  if (itemIds.length === 0) return "not_made";
  return line.itemIds.length === 0 ? "behind_email" : "not_seen";
}

/** Every way the site knows of asking it. */
function wordings(line: SiteLine): string[] {
  return [line.text, ...line.alsoAsked].map(questionKey);
}

/** What they asked that no open part lists, as first asked, each once (rule 71). */
function newQuestions(questions: Seen["questions"], siteLines: SiteLine[]): string[] {
  const known = new Set(siteLines.flatMap(wordings));
  const asked: string[] = [];
  for (const { question } of questions) {
    if (known.has(questionKey(question))) continue;
    known.add(questionKey(question));
    asked.push(question);
  }
  return asked;
}

// ── objectState ──

/** The first that fits (rule 79). `lastAt` is the newest hit or chat message. */
export function objectState(object: EntropyObject, lastAt: number, now: number): ObjectState {
  const askedListed = object.parts.some((part) => part.lines.some((line) => line.status === "asked"));
  if (object.ending !== "left") return "reached_out";
  if (now - lastAt > PAUSED_MS) return "paused";
  if (object.told.length > 0 || object.asked.length > 0 || askedListed) return "learning";
  if (object.answered > 0) return "filling";
  return object.parts.some((part) => part.situationId !== null) ? "open" : "new";
}

// ── nextOpen: what the chatbot could show next ──

export function nextOpen(object: EntropyObject): { questionId: string; itemId: string } | null {
  for (const line of linesNewestFirst(object)) {
    if (line.status !== "asked" && line.status !== "not_seen") continue; // what was shown is never repeated
    const itemId = firstUnopened(line);
    if (itemId !== null) return { questionId: line.questionId, itemId };
  }
  return null;
}

/** Lines of the newest part first and the owner part last, each question once. */
function linesNewestFirst(object: EntropyObject): ObjectLine[] {
  const situations = object.parts.filter((part) => part.situationId !== null).reverse();
  const lines = [...situations.flatMap((part) => part.lines), ...ownerLines(object)];
  return lines.filter((line, i) => lines.findIndex((other) => other.questionId === line.questionId) === i);
}

function ownerLines(object: EntropyObject): ObjectLine[] {
  return object.parts.filter((part) => part.situationId === null).flatMap((part) => part.lines);
}

function firstUnopened(line: ObjectLine): string | null {
  return line.freeItemIds.find((id) => !line.itemIds.includes(id)) ?? null;
}

// ── visitorView: the short list the visitor sees ──

const MAX_COVERED = 2;
const MAX_NOT_COVERED = 4;

export function visitorView(object: EntropyObject, consent: "yes" | "none"): VisitorLine[] {
  // Nothing is ticked for someone who hasn't said yes (rule 80).
  if (consent === "none") return ownerLines(object).slice(0, MAX_NOT_COVERED).map((line) => visitorLine(line, "open"));

  const lines = linesNewestFirst(object);
  const next = nextOpen(object);
  const nextLine = lines.filter((line) => line.questionId === next?.questionId);
  const covered = lines.filter((line) => line.status === "read");
  const open = lines.filter((line) => line.status !== "read" && !nextLine.includes(line));
  return [
    ...covered.slice(0, MAX_COVERED).map((line) => visitorLine(line, "covered")),
    ...nextLine.map((line) => visitorLine(line, "next")),
    ...open.slice(0, MAX_NOT_COVERED - nextLine.length).map((line) => visitorLine(line, "open")),
  ];
}

/** Every line leads somewhere: read it, get the guide, or ask the owner (rule 82). */
function visitorLine(line: ObjectLine, state: VisitorLine["state"]): VisitorLine {
  const text = line.publicText;
  if (line.freeItemIds.length > 0) {
    return { text, state, action: "read", itemId: firstUnopened(line) ?? line.freeItemIds[0] }; // for `next`, the item nextOpen() gave
  }
  return { text, state, action: line.onlyGuide ? "guide" : "ask", itemId: null };
}

// ── nudge: may a small pop-up show now, and with what? ──

export function nudge(input: {
  view: VisitorLine[];
  trigger: "page_end" | "minute" | "leaving";
  device: "phone" | "computer";
  secondsOnPage: number;
  shownThisVisit: ("reading" | "leaving")[];
  closedAt: number | null;
  now: number;
  chatOpen: boolean;
  reachedOut: boolean;
  consent: "yes" | "none";
}): { kind: "reading" | "leaving"; lines: VisitorLine[] } | null {
  const kind = input.trigger === "leaving" ? "leaving" : "reading";
  const closedLately = input.closedAt !== null && input.now - input.closedAt < MONTH_MS;
  if (input.consent === "none" || input.chatOpen || input.reachedOut || closedLately) return null;
  if (input.shownThisVisit.includes(kind)) return null;
  if (input.secondsOnPage < (input.trigger === "minute" ? 60 : READ_SECONDS)) return null;
  if (kind === "leaving" && input.device === "phone") return null; // a phone gives no sign that someone is leaving

  const inState = (state: VisitorLine["state"]) => input.view.filter((line) => line.state === state);
  const lines = kind === "reading"
    ? inState("next")
    : [...inState("covered"), ...[...inState("next"), ...inState("open")].slice(0, 2)];
  return lines.length > 0 ? { kind, lines } : null;
}

// ── whyStats: what people who reached out had read, beside those who left ──

export function whyStats(objects: EntropyObject[]): WhyStats[] {
  const situationIds = unique(objects.flatMap((object) => object.parts.map((part) => part.situationId)));
  const people = (stats: WhyStats) => stats.reachedOut + stats.left;
  const ownerLast = (stats: WhyStats) => (stats.situationId === null ? 1 : 0);
  return situationIds
    .map((situationId) => partStats(situationId, objects))
    .sort((a, b) => ownerLast(a) - ownerLast(b) || people(b) - people(a) || aToZ(a.title, b.title));
}

/** One part, over the people who have it. */
function partStats(situationId: string | null, objects: EntropyObject[]): WhyStats {
  const isPart = (part: ObjectPart) => part.situationId === situationId;
  const people = objects.filter((object) => object.parts.some(isPart));
  const parts = people.flatMap((object) => object.parts.filter(isPart));
  const reachedOut = people.filter((object) => object.ending !== "left");
  const left = people.filter((object) => object.ending === "left");
  return {
    situationId,
    title: parts[0].title,
    reachedOut: reachedOut.length,
    left: left.length,
    tooEarly: reachedOut.length < ENOUGH_PEOPLE || left.length < ENOUGH_PEOPLE,
    endings: endingCounts(people),
    lines: tellingLines(parts, reachedOut, left),
    lastBefore: countPeople(reachedOut.map((object) => (object.lastItemId === null ? [] : [object.lastItemId])), (id) => id)
      .map(({ value, people }) => ({ itemId: value, people })),
    asked: countPeople(people.map((object) => object.asked), questionKey)
      .map(({ value, people }) => ({ question: value, people })),
  };
}

function endingCounts(people: EntropyObject[]): Record<Ending, number> {
  const counts: Record<Ending, number> = { booked: 0, form: 0, guide: 0, contact: 0, left: 0 };
  for (const { ending } of people) counts[ending] += 1;
  return counts;
}

/** Every question listed in this part by anyone, the most telling first (rules 75, 76). */
function tellingLines(parts: ObjectPart[], reachedOut: EntropyObject[], left: EntropyObject[]): WhyStats["lines"] {
  const listed = parts.flatMap((part) => part.lines);
  const readBy = (people: EntropyObject[], questionId: string) => people.filter((object) => hasRead(object, questionId)).length;
  // The gap between the two shares, times both head counts: whole numbers, so equal gaps are exactly equal.
  const gap = (line: WhyStats["lines"][number]) =>
    line.readByReachedOut * Math.max(left.length, 1) - line.readByLeft * Math.max(reachedOut.length, 1);
  return unique(listed.map((line) => line.questionId))
    .map((questionId) => {
      const { text, kind } = listed.find((line) => line.questionId === questionId)!;
      const readByLeft = readBy(left, questionId);
      return {
        questionId, text, kind,
        readByReachedOut: readBy(reachedOut, questionId), readByLeft, openForLeft: left.length - readByLeft,
      };
    })
    .sort((a, b) => gap(b) - gap(a));
}

/** In whichever part: a question two parts share is listed only once per person (rule 70). */
function hasRead(object: EntropyObject, questionId: string): boolean {
  return object.parts.some((part) => part.lines.some((line) => line.questionId === questionId && line.status === "read"));
}

/** How many people have each value, worded as first seen: most people first, then A to Z. */
function countPeople(perPerson: string[][], keyOf: (value: string) => string): { value: string; people: number }[] {
  const counts = new Map<string, { value: string; people: number }>();
  for (const values of perPerson) {
    const theirs = new Set<string>(); // a value counts once per person
    for (const value of values) {
      const key = keyOf(value);
      if (theirs.has(key)) continue;
      theirs.add(key);
      const count = counts.get(key) ?? { value, people: 0 };
      counts.set(key, { ...count, people: count.people + 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.people - a.people || aToZ(a.value, b.value));
}
