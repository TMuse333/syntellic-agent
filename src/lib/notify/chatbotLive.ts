/**
 * chatbot.live — tells notify the first time a client's chatbot answers a real
 * visitor (notify catalog, PROTOCOL.md step A: "Chatbot answering on the
 * client's site").
 *
 * Fires at most once per account: an in-process set stops repeat calls on a
 * warm instance, and the idempotencyKey makes notify drop repeats across
 * instances and redeploys. Demo accounts and the operator's inspector never
 * fire it. Fire-and-forget: never throws, never delays the visitor's reply
 * (the route calls it inside next/server `after`).
 *
 * Until notify merges the event into its catalog, notify answers 422 and the
 * client logs a warning; nothing else breaks.
 */
import { sendNotification, type NotifyResult } from "./client";
import { getStrategyAccount } from "../account/strategyAccount";

export const CHATBOT_LIVE_EVENT = "chatbot.live";
/** Bump the version to deliberately re-announce every account (e.g. after a relaunch). */
export const CHATBOT_LIVE_KEY_VERSION = "v1";

const reported = new Set<string>();
/** After a failed send, wait this long before trying again on this instance. */
const RETRY_AFTER_MS = 10 * 60_000;
const retryAt = new Map<string, number>();

export function chatbotLiveKey(accountId: string): string {
  return `${accountId}:${CHATBOT_LIVE_EVENT}:${CHATBOT_LIVE_KEY_VERSION}`;
}

export async function reportChatbotLive(
  accountId: string,
  info: { siteHost?: string } = {},
  deps: { send?: typeof sendNotification; isDemo?: (id: string) => Promise<boolean> } = {}
): Promise<NotifyResult | null> {
  if (reported.has(accountId)) return null;
  if ((retryAt.get(accountId) ?? 0) > Date.now()) return null;
  if (!process.env.NOTIFY_URL && !deps.send) return null; // nowhere to send; try again on a later turn
  try {
    const isDemo = deps.isDemo ?? (async (id: string) => !!(await getStrategyAccount(id))?.isDemo);
    if (await isDemo(accountId)) {
      reported.add(accountId);
      return null;
    }
    reported.add(accountId);
    const res = await (deps.send ?? sendNotification)({
      accountId,
      event: CHATBOT_LIVE_EVENT,
      visibility: "internal",
      data: {
        app: "waterline-agent",
        siteHost: info.siteHost ?? null,
        firstAnsweredAt: new Date().toISOString(),
      },
      idempotencyKey: chatbotLiveKey(accountId),
    });
    // Notify unreachable or rejected (e.g. event not in its catalog yet): let a later turn retry.
    if (!res.ok) failed(accountId);
    return res;
  } catch (e) {
    failed(accountId);
    console.warn("[chatbot.live] not reported:", e instanceof Error ? e.message : e);
    return null;
  }
}

function failed(accountId: string) {
  reported.delete(accountId);
  retryAt.set(accountId, Date.now() + RETRY_AFTER_MS);
}

/** Test helper. */
export function _resetChatbotLive() {
  reported.clear();
  retryAt.clear();
}
