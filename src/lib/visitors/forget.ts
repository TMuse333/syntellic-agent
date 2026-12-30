/**
 * FORGETTING SOMEONE who asks, by their email or phone number: their visits,
 * lead and chats go together. Behind the login. First it shows what would go;
 * only that same list can then be deleted. Spec: visitorJourney() §6.8.
 */
import { hashSecret } from "./http";
import { forgetList, personKey } from "./journey";
import type { LeadRef, Visit } from "./journey";
import type { ChatContact, PersonIds, VisitorStore } from "./store";

export interface ForgetPreview {
  visits: { visit: string; startedAt: number; pages: number; landing: string }[];
  leads: { leadId: string; name: string; contact: string; leadType: string; createdAt: number }[];
  conversations: number;
  /** Stands for exactly this list. Deleting needs it, so nothing goes that wasn't shown. */
  code: string;
}

export async function forgetPerson(
  store: VisitorStore,
  input: { accountId: string; contact: string; code: string | null }
): Promise<{ status: "shown" | "changed" | "deleted"; preview: ForgetPreview } | { status: "not a contact" }> {
  const { accountId, contact, code } = input;
  if (personKey(contact) === null) return { status: "not a contact" };

  const { ids, preview } = await whatWouldGo(store, accountId, contact);
  if (code === null) return { status: "shown", preview };
  if (code !== preview.code) return { status: "changed", preview };
  await store.deletePerson(accountId, ids);
  return { status: "deleted", preview };
}

async function whatWouldGo(store: VisitorStore, accountId: string, contact: string): Promise<{ ids: PersonIds; preview: ForgetPreview }> {
  const isTheirs = (one: { contact: string }) => personKey(one.contact) === personKey(contact);
  const [siteLeads, chatContacts] = await Promise.all([store.listLeads(accountId), store.listChatContacts(accountId)]);
  const chats = chatContacts.filter(isTheirs);
  const leads = [...siteLeads.filter(isTheirs), ...chats.flatMap((chat) => leadFromChat(chat, accountId))];
  const visits = await store.visitsBehind(accountId, leads);

  const listed = forgetList({ contact, accountId, visits, leads });
  // A chat isn't tied to a visit yet, so its conversation is found by the contact given in it.
  const inChats = chats.flatMap((chat) => (chat.conversationId === null ? [] : [chat.conversationId]));
  const ids: PersonIds = {
    visitIds: listed.visitIds,
    leadIds: [...new Set(listed.leadIds)],
    conversationIds: [...new Set([...listed.conversationIds, ...inChats])],
  };
  return { ids, preview: previewOf(ids, visits, leads) };
}

function leadFromChat(chat: ChatContact, accountId: string): LeadRef[] {
  const { leadId, name, contact, leadType, createdAt } = chat;
  return leadId === null ? [] : [{ leadId, accountId, visitId: "", name, contact, leadType, createdAt }];
}

function previewOf(ids: PersonIds, visits: Visit[], leads: LeadRef[]): ForgetPreview {
  return {
    visits: visits
      .filter((v) => ids.visitIds.includes(v.visit))
      .sort((a, b) => a.startedAt - b.startedAt)
      .map((v) => ({ visit: v.visit, startedAt: v.startedAt, pages: v.pages.length + v.morePages, landing: v.landing.path })),
    leads: leads
      .filter((lead, i) => leads.findIndex((other) => other.leadId === lead.leadId) === i)
      .map(({ leadId, name, contact, leadType, createdAt }) => ({ leadId, name, contact, leadType, createdAt })),
    conversations: ids.conversationIds.length,
    code: hashSecret(JSON.stringify([ids.visitIds, ids.leadIds, ids.conversationIds].map((list) => [...list].sort()))).slice(0, 24),
  };
}
