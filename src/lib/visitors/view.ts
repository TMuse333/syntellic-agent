/**
 * WHAT THE VISITORS PAGE SHOWS, worked out from the stored visits each time.
 * Pure. The counting is all in journey.ts and entropy.ts; this file only puts
 * a person's visits together and picks which numbers stand on which row.
 * Spec: visitorJourney() §8.
 */
import { entropyObject, whyStats } from "./entropy";
import type { Ending, EntropyObject, SiteObject, Told, WhyStats } from "./entropy";
import { byTime, personKey, visitRecord, visitorStats } from "./journey";
import type { ChatEvent, Entry, ItemRef, LeadRef, Visit, VisitRecord, VisitorStats } from "./journey";

const DAY_MS = 86_400_000;
const STILL_HERE_MS = 30 * 60_000;
const MAX_ROWS = 200;
/** Without the site's questions the object still says how it ended and which steps they took. */
const NO_QUESTIONS: SiteObject = {
  owner: { situationId: null, title: "About the owner", parentId: null, lines: [], gaps: { noContent: [], onlyBehindEmail: [], missing: null } },
  situations: [],
};

export type RowEnding = Ending | "came_back" | "here_now";

export interface VisitRow {
  /** As stored. */
  stored: Visit;
  record: VisitRecord;
  /** The name they gave, once they reached out. */
  name: string | null;
  /** That person's object as it stood after this visit. Null without the site's questions. */
  object: EntropyObject | null;
  /** Questions this visit added to `answered`. */
  added: number;
  ended: RowEnding;
  hits: { at: number; what: string }[];
}

export interface VisitorsView {
  days: number;
  rows: VisitRow[];
  /** Visits in the range that aren't in `rows`. */
  notShown: number;
  /** How the visits in the range ended, counted from all of them. */
  endings: Partial<Record<RowEnding, number>>;
  stats: VisitorStats;
  /** Everyone still in the store, not only this range. Null without the site's questions. */
  why: WhyStats[] | null;
}

export interface Person { visits: Visit[]; leads: LeadRef[] }

export function visitorsView(input: {
  visits: Visit[];
  leads: LeadRef[];
  items: ItemRef[];
  site: SiteObject | null;
  /** Filled in once chats are tied to visits (Part B). */
  chat: ChatEvent[];
  days: number;
  now: number;
}): VisitorsView {
  const { items, chat, site, days, now } = input;
  const recordOf = new Map(input.visits.map((visit) => [visit, visitRecord(visit, { items, chat })]));
  const range = { from: now - days * DAY_MS, to: now + 1 };
  const people = peopleIn(input.visits, input.leads);
  const objectAt = (person: Person, until: number | null) =>
    objectOf(person, person.visits.map((visit) => recordOf.get(visit)!), site ?? NO_QUESTIONS, items, until);

  const inRange = (visit: Visit) => visit.startedAt >= range.from && visit.startedAt < range.to;
  const rows = people
    .filter((person) => person.visits.some(inRange))
    .flatMap((person) => personRows(person, (until) => objectAt(person, until), now)
      .map((row) => ({ ...row, record: recordOf.get(row.stored)!, object: site ? row.object : null })))
    .filter((row) => inRange(row.stored))
    .sort((a, b) => b.stored.startedAt - a.stored.startedAt);

  return {
    days,
    rows: rows.slice(0, MAX_ROWS),
    notShown: Math.max(0, rows.length - MAX_ROWS),
    endings: countEndings(rows),
    stats: visitorStats([...recordOf.values()], range),
    why: site ? whyStats(people.flatMap((person) => objectAt(person, null) ?? [])) : null,
  };
}

function countEndings(rows: { ended: RowEnding }[]): VisitorsView["endings"] {
  const counts: VisitorsView["endings"] = {};
  for (const { ended } of rows) counts[ended] = (counts[ended] ?? 0) + 1;
  return counts;
}

// ── one person, however many browsers they used ──

/**
 * One visitor is one person. Visitors who share a lead, or who gave the same
 * email or phone, are the same person (§6.5). Their visits come oldest first.
 */
export function peopleIn(visits: Visit[], leads: LeadRef[]): Person[] {
  const leadsById = groupBy(leads, (lead) => lead.leadId);
  const leadsByVisit = groupBy(leads, (lead) => lead.visitId);
  interface Group { visits: Visit[]; leads: Set<LeadRef>; keys: string[] }
  const groupOf = new Map<string, Group>();

  for (const visit of visits) {
    const theirLeads = [...(leadsById.get(visit.leadId ?? "") ?? []), ...(leadsByVisit.get(visit.visit) ?? [])];
    const keys = [
      `visitor ${visit.siteId} ${visit.visitor}`,
      ...(visit.leadId === null ? [] : [`lead ${visit.leadId}`]),
      ...theirLeads.flatMap((lead) => [`lead ${lead.leadId}`, ...contactKeys(lead)]),
    ];
    // Everyone who matches becomes one, because this visit may be what joins two of them.
    const same = new Set(keys.flatMap((key) => groupOf.get(key) ?? []));
    const joined: Group = {
      visits: [...[...same].flatMap((group) => group.visits), visit],
      leads: new Set([...[...same].flatMap((group) => [...group.leads]), ...theirLeads]),
      keys: [...new Set([...[...same].flatMap((group) => group.keys), ...keys])],
    };
    for (const key of joined.keys) groupOf.set(key, joined);
  }
  return [...new Set(groupOf.values())].map((group) => ({
    visits: group.visits.sort((a, b) => a.startedAt - b.startedAt),
    leads: [...group.leads],
  }));
}

function contactKeys(lead: LeadRef): string[] {
  const key = personKey(lead.contact);
  return key === null ? [] : [`contact ${key}`];
}

function groupBy<T>(list: T[], keyOf: (one: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const one of list) {
    const group = groups.get(keyOf(one));
    if (group) group.push(one);
    else groups.set(keyOf(one), [one]);
  }
  return groups;
}

// ── their object, and a row per visit ──

function objectOf(person: Person, records: VisitRecord[], site: SiteObject, items: ItemRef[], until: number | null): EntropyObject | null {
  const told: Told[] = []; // what they told the chatbot comes with Part B
  try {
    return entropyObject({ person: person.visits[0].visitor, site, records, leads: person.leads, told, items, until });
  } catch (error) {
    if (error instanceof RangeError) return null; // no visit started before the time asked for (rule 65)
    throw error;
  }
}

function personRows(person: Person, objectUntil: (until: number) => EntropyObject | null, now: number): Omit<VisitRow, "record">[] {
  const { visits, leads } = person;
  const name = [...leads].sort((a, b) => b.createdAt - a.createdAt).find((lead) => lead.name !== "")?.name ?? null;
  let answeredBefore = 0;
  return visits.map((stored, i) => {
    const fromThisVisit = leads.filter((lead) => lead.visitId === stored.visit);
    // A form's lead arrives a moment after the last hit, and still belongs to this visit.
    const object = objectUntil(Math.max(stored.lastAt, ...fromThisVisit.map((lead) => lead.createdAt)) + 1);
    const answered = object?.answered ?? 0;
    const row = {
      stored, object, name: name ?? (leads.length > 0 ? leads[0].contact : null),
      added: Math.max(0, answered - answeredBefore),
      ended: howVisitEnded(stored, fromThisVisit, i < visits.length - 1, now),
      hits: everyHit(stored),
    };
    answeredBefore = Math.max(answeredBefore, answered);
    return row;
  });
}

const STRONGEST_FIRST: readonly [LeadRef["leadType"], Ending][] = [
  ["booking", "booked"], ["website_form", "form"], ["guide", "guide"], ["nurture", "contact"],
];

function howVisitEnded(visit: Visit, leads: LeadRef[], cameBack: boolean, now: number): RowEnding {
  const reachedOut = STRONGEST_FIRST.find(([leadType]) => leads.some((lead) => lead.leadType === leadType));
  if (reachedOut) return reachedOut[1];
  if (cameBack) return "came_back";
  return now - visit.lastAt <= STILL_HERE_MS ? "here_now" : "left";
}

/** Every hit that is kept, in the order it came. Seconds are added to the page they were spent on. */
function everyHit(visit: Visit): VisitRow["hits"] {
  const { landing, pages, taps, formSentAt, morePages, lastAt } = visit;
  return [
    { at: visit.startedAt, what: `Arrived on ${landing.path}${landing.from ? ` from ${landing.from}` : ""}` },
    ...pages.map((page) => ({ at: page.at, what: `Page ${page.path}${page.title ? ` "${page.title}"` : ""}, on screen ${page.seconds} s` })),
    ...taps.map((tap) => ({ at: tap.at, what: `Tapped ${tap.tap.replace("_", " ")}${tap.ref ? ` (${tap.ref})` : ""}` })),
    ...(formSentAt === null ? [] : [{ at: formSentAt, what: "Sent a form" }]),
    ...(morePages > 0 ? [{ at: lastAt, what: `${morePages} more pages, counted but not kept` }] : []),
  ].sort(byTime);
}

// ── words ──

/** "facebook·post", or just the place it came from, or "unknown". */
export function cameFrom(entry: Entry): string {
  return [entry.source, entry.place].filter(Boolean).join("·") || (entry.postId ? "a post's link" : "unknown");
}

/** 138 → "2:18" */
export function minutes(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "4 min ago" */
export function ago(at: number, now: number): string {
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}
