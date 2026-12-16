/**
 * CHATBOT CHOICES — the per-client decisions that are the operator's call
 * (ONBOARD.md Rule 6 / notify PROTOCOL.md: "site and chatbot choices").
 *
 * They live on the account as `agent.choices` (strategy-app owns the account;
 * this app only reads it). Until a choice is set there, the PLACEHOLDER below
 * is used. Every placeholder keeps today's behaviour, so an account with no
 * choices set runs exactly as before. `pendingChoices()` lists what is still
 * a placeholder so the operator can see what's left to decide per client.
 *
 * To decide one for a client: set `agent.choices.<key>` on that account in
 * strategy-app. No code change.
 */
import type { QuickReply } from "./types";
import { CMD } from "./types";

export interface ChatbotChoices {
  /** Buttons under the greeting. Each one just sends its value as a message. */
  openers: QuickReply[];
  /**
   * What the bot says when a chat is over (ended, or past maxVisitorTurns).
   * No model call is made for it. `{name}` becomes the agent's display name.
   */
  closingMessage: string;
  /** Visitor turns before a conversation closes itself (cost guard). */
  maxVisitorTurns: number;
  /** Longest visitor message kept; longer ones are cut. */
  maxMessageChars: number;
  /** Where booked meetings go. Only "mock" is built so far. */
  calendar: "mock" | "cal.com" | "google";
  /** What a not-ready visitor is offered for their email. Only "post" is built so far. */
  nurtureOffer: "post" | "guide";
  /**
   * Whether the bot should be answering on the client's site. "paused" makes
   * /api/chat answer with a fixed line and no model call.
   */
  status: "live" | "paused";
}

/** Placeholders = today's behaviour. Replace per client via agent.choices. */
export const PLACEHOLDER_CHOICES: ChatbotChoices = {
  openers: [
    { label: "I saw a post", value: CMD.sawPost },
    { label: "Thinking of selling", value: "I'm thinking of selling" },
    { label: "Looking to buy", value: "I'm looking to buy" },
    { label: "Just browsing", value: "Just browsing" },
  ],
  closingMessage: "Thanks for chatting! {name} has what's needed from here and will follow up.",
  maxVisitorTurns: 40,
  maxMessageChars: 1000,
  calendar: "mock",
  nurtureOffer: "post",
  status: "live",
};

/** Hard bounds so a bad config can't turn the guard rails off. */
const BOUNDS = {
  maxVisitorTurns: [1, 100],
  maxMessageChars: [50, 2000],
} as const;

export type ChoiceKey = keyof ChatbotChoices;
export const CHOICE_KEYS = Object.keys(PLACEHOLDER_CHOICES) as ChoiceKey[];

/** The account's choices merged over the placeholders, with bad values dropped. */
export function resolveChoices(set: Partial<ChatbotChoices> | undefined | null): ChatbotChoices {
  const out: ChatbotChoices = { ...PLACEHOLDER_CHOICES };
  if (!set || typeof set !== "object") return out;
  if (Array.isArray(set.openers)) {
    const openers = set.openers
      .filter((o) => o && typeof o.label === "string" && typeof o.value === "string" && o.label.trim() && o.value.trim())
      .slice(0, 6)
      .map((o) => ({ label: o.label.slice(0, 40), value: o.value.slice(0, 200) }));
    if (openers.length) out.openers = openers;
  }
  if (typeof set.closingMessage === "string" && set.closingMessage.trim()) out.closingMessage = set.closingMessage.slice(0, 500);
  for (const k of ["maxVisitorTurns", "maxMessageChars"] as const) {
    const v = set[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.min(BOUNDS[k][1], Math.max(BOUNDS[k][0], Math.floor(v)));
  }
  if (set.calendar === "mock" || set.calendar === "cal.com" || set.calendar === "google") out.calendar = set.calendar;
  if (set.nurtureOffer === "post" || set.nurtureOffer === "guide") out.nurtureOffer = set.nurtureOffer;
  if (set.status === "live" || set.status === "paused") out.status = set.status;
  return out;
}

/** Keys still on their placeholder (not set on the account). */
export function pendingChoices(set: Partial<ChatbotChoices> | undefined | null): ChoiceKey[] {
  return CHOICE_KEYS.filter((k) => set?.[k] === undefined);
}

/** Choices that are set but not built yet, so they still behave as the placeholder. */
export function notBuiltYet(c: ChatbotChoices): string[] {
  const out: string[] = [];
  if (c.calendar !== "mock") out.push(`calendar "${c.calendar}" isn't connected yet; booking uses the mock calendar`);
  if (c.nurtureOffer !== "post") out.push(`nurture offer "${c.nurtureOffer}" isn't built yet; the bot offers a post`);
  return out;
}

export function closingLine(c: ChatbotChoices, displayName: string): string {
  return c.closingMessage.replaceAll("{name}", displayName);
}
