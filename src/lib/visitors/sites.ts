/**
 * ADDING A SITE: one line to paste, and a secret for the site's own server.
 * Behind the login. The secret is shown once; only its hash is kept.
 * Spec: visitorJourney() §6.1.
 */
import { randomBytes, randomInt } from "node:crypto";
import { bareHost, webAddress } from "./client";
import { hashSecret } from "./http";
import type { DropCounts, SiteRecord, VisitorStore } from "./store";

export interface SiteSummary {
  siteId: string; hosts: string[]; createdAt: number;
  script: string; lastHitAt: number | null; dropped: DropCounts;
}

/** What someone typed as their domain, as a bare host name. Null when it isn't one. */
export function hostFrom(typed: string): string | null {
  const address = webAddress(/^https?:\/\//i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`);
  if (!address || address.username || address.hostname.length > 100) return null;
  const host = address.hostname.toLowerCase();
  const isDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host);
  return isDomain || host === "localhost" ? host : null;
}

export function scriptLine(appOrigin: string, siteId: string): string {
  return `<script async src="${appOrigin}/w.js" data-site="${siteId}"></script>`;
}

export async function addSite(
  store: VisitorStore,
  input: { accountId: string; host: string; now: number }
): Promise<{ ok: true; site: SiteRecord; formSecret: string } | { ok: false; why: "not a domain" | "already added" }> {
  const host = hostFrom(input.host);
  if (!host) return { ok: false, why: "not a domain" };
  const sites = await store.listSites(input.accountId);
  if (sites.some((site) => site.hosts.some((own) => bareHost(own) === bareHost(host)))) return { ok: false, why: "already added" };

  const formSecret = `fs_${randomBytes(32).toString("hex")}`;
  const site: SiteRecord = { siteId: newSiteId(), accountId: input.accountId, hosts: [host], createdAt: input.now, dropped: {} };
  await store.addSite(site, hashSecret(formSecret));
  return { ok: true, site, formSecret };
}

export async function siteSummaries(store: VisitorStore, accountId: string, appOrigin: string): Promise<SiteSummary[]> {
  const [sites, lastHits] = await Promise.all([store.listSites(accountId), store.lastHits(accountId)]);
  return sites.map(({ siteId, hosts, createdAt, dropped }) => ({
    siteId, hosts, createdAt, dropped, script: scriptLine(appOrigin, siteId), lastHitAt: lastHits[siteId] ?? null,
  }));
}

/** Random, and says nothing about the client: it stands in the page for anyone to read. */
function newSiteId(): string {
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789";
  return `st_${Array.from({ length: 16 }, () => letters[randomInt(letters.length)]).join("")}`;
}

/** Hits dropped since that day (UTC), all sites together, by reason. Most first. */
export function dropsSince(sites: { dropped: DropCounts }[], day: string): { why: string; hits: number }[] {
  const totals = new Map<string, number>();
  for (const { dropped } of sites) {
    for (const [on, reasons] of Object.entries(dropped)) {
      if (on < day) continue;
      for (const [why, hits] of Object.entries(reasons)) totals.set(why, (totals.get(why) ?? 0) + hits);
    }
  }
  return [...totals].map(([why, hits]) => ({ why, hits })).sort((a, b) => b.hits - a.hits);
}
