/**
 * THE DICTIONARY the visits are read with: every public item in the content
 * library, plus the plain pages listed on the Visitors page, each with its
 * subject and its situation. Pure. Spec: visitorJourney() §4.1 and §7.
 */
import { cleanPath, webAddress } from "./client";
import type { SiteObject } from "./entropy";
import { idKey } from "./journey";
import type { ItemRef, PostRef } from "./journey";
import type { PlainPage } from "./store";

/** The parts of a content_library document that are read here. */
export interface LibraryDoc {
  sourceId: string; kind?: string; title?: string; post?: string;
  topicId?: string; topicTitle?: string; url?: string; gated?: boolean;
}

const KINDS: readonly ItemRef["kind"][] = ["post", "blog", "listing", "guide", "faq", "video"];

export function itemRefs(input: {
  docs: LibraryDoc[];
  /** Topic id → its name, which is the item's subject. */
  topics: Map<string, string>;
  pages: PlainPage[];
  site: SiteObject | null;
}): ItemRef[] {
  const situationOf = situationsByItem(input.site);
  const fromLibrary = input.docs.map((doc): ItemRef => ({
    id: doc.sourceId,
    title: doc.title || doc.post || doc.sourceId,
    subject: (doc.topicId ? input.topics.get(doc.topicId) : undefined) ?? (doc.topicTitle || null),
    path: pathOf(doc.url),
    situationId: situationOf.get(idKey(doc.sourceId)) ?? null,
    gated: doc.gated === true,
    kind: KINDS.find((known) => known === doc.kind) ?? "post", // posts saved before there were kinds
  }));
  const plain = input.pages.map((page): ItemRef => {
    const id = `page:${page.path}`;
    return { id, title: page.title, subject: page.subject || null, path: page.path, situationId: situationOf.get(idKey(id)) ?? null, gated: false, kind: "page" };
  });
  return [...fromLibrary, ...plain];
}

/** `/listings/12-elm` from either that or the whole address. */
function pathOf(url: string | undefined): string | null {
  if (!url) return null;
  return webAddress(url.startsWith("/") ? `https://site.invalid${url}` : url)?.pathname ?? null;
}

export function postRefs(docs: LibraryDoc[]): PostRef[] {
  return itemRefs({ docs, topics: new Map(), pages: [], site: null })
    .filter((item) => item.kind === "post")
    .map((item) => ({ postId: item.id, title: item.title }));
}

/**
 * An item belongs to the situation whose questions it answers. When it answers
 * questions in several, it belongs to the narrowest one that holds them all
 * (Selling, for a post that answers both Selling in winter and Selling in
 * summer). When nothing holds them all we don't pick one: opening a situation
 * someone never showed would be a guess.
 */
export function situationsByItem(site: SiteObject | null): Map<string, string> {
  const parentOf = new Map((site?.situations ?? []).map((part) => [part.situationId, part.parentId]));
  /** The situation itself first, then its parents. A loop ends. */
  const chainOf = (situationId: string): string[] => {
    const chain: string[] = [];
    for (let id: string | null = situationId; id !== null && parentOf.has(id) && !chain.includes(id); id = parentOf.get(id) ?? null) chain.push(id);
    return chain;
  };

  const shared = new Map<string, string[]>();
  for (const { situationId, lines } of site?.situations ?? []) {
    if (situationId === null) continue;
    for (const itemId of lines.flatMap((line) => [...line.itemIds, ...line.gatedItemIds])) {
      const sofar = shared.get(idKey(itemId));
      const chain = chainOf(situationId);
      shared.set(idKey(itemId), sofar ? sofar.filter((id) => chain.includes(id)) : chain);
    }
  }
  return new Map([...shared].flatMap(([itemId, chain]) => (chain.length > 0 ? [[itemId, chain[0]] as const] : [])));
}

/** The list of plain pages as someone typed it. Null when it isn't one. */
export function readPages(raw: unknown): PlainPage[] | null {
  if (!Array.isArray(raw) || raw.length > 100) return null;
  const pages: PlainPage[] = [];
  for (const one of raw as { path?: unknown; title?: unknown; subject?: unknown }[]) {
    if (typeof one?.path !== "string" || typeof one.subject !== "string") return null;
    const path = cleanPath(one.path.trim()).slice(0, 200);
    const subject = one.subject.trim().slice(0, 120);
    if (!/^\/(?!\/)/.test(path) || subject === "") return null;
    const title = typeof one.title === "string" ? one.title.trim().slice(0, 120) : "";
    if (!pages.some((page) => page.path === path)) pages.push({ path, subject, title: title || path });
  }
  return pages;
}
