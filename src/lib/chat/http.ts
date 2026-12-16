/**
 * HTTP layer shared by POST /api/chat (public) and POST /api/chat/inspect
 * (operator only). Validation, size caps and rate limits live here so both
 * routes behave the same; only the operator route may return inspect data.
 */
import { NextRequest, NextResponse } from "next/server";
import { chat, ChatError, type ChatResponse } from "./service";
import { checkLimits, clientIp, envInt } from "../security/rateLimit";

/** Largest request body read at all (a real turn is well under 2 KB). */
export const MAX_BODY_BYTES = 16_000;
/** Longest message accepted (the service then trims to the account's limit, 1,000 by default). */
export const MAX_MESSAGE_CHARS = 2000;
export const MAX_ID_CHARS = 128;

export const cors = {
  "Access-Control-Allow-Origin": process.env.CHAT_ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export interface ChatTurnOk {
  accountId: string;
  /** True when this turn answered a visitor's message (not just a greeting). */
  answered: boolean;
  res: ChatResponse;
}

export async function handleChatPost(
  request: NextRequest,
  opts: { operator: boolean; onAnswered?: (turn: ChatTurnOk, request: NextRequest) => void }
): Promise<NextResponse> {
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Message is too long" }, { status: 413, headers: cors });
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400, headers: cors });
    }
    const { accountId, sessionId } = body;
    if (typeof accountId !== "string" || typeof sessionId !== "string") {
      return NextResponse.json({ error: "accountId and sessionId are required" }, { status: 400, headers: cors });
    }
    const conversationId = typeof body.conversationId === "string" ? body.conversationId : undefined;
    if ([accountId, sessionId, conversationId ?? ""].some((v) => v.length > MAX_ID_CHARS)) {
      return NextResponse.json({ error: "id too long" }, { status: 400, headers: cors });
    }
    const message = typeof body.message === "string" ? body.message : undefined;
    if (message && message.length > MAX_MESSAGE_CHARS) {
      return NextResponse.json({ error: "Message is too long" }, { status: 413, headers: cors });
    }

    // Cost / spam guard: every turn is ~2 Claude calls + an embedding, and a
    // lead can be emitted. Limits are env-tunable. The operator is exempt.
    if (!opts.operator) {
      const ip = clientIp(request.headers);
      const limit = await checkLimits([
        { key: `chat-ip-10m:${ip}`, max: envInt("CHAT_LIMIT_IP_10M", 30), windowSec: 600 },
        { key: `chat-ip-day:${ip}`, max: envInt("CHAT_LIMIT_IP_DAY", 300), windowSec: 86_400 },
        ...(conversationId
          ? [{ key: `chat-conv:${conversationId}`, max: envInt("CHAT_LIMIT_CONV_TURNS", 60), windowSec: 86_400 }]
          : [{ key: `chat-new-ip-1h:${ip}`, max: envInt("CHAT_LIMIT_NEW_CONV_IP_HOUR", 10), windowSec: 3_600 }]),
        { key: `chat-account-day:${accountId}`, max: envInt("CHAT_LIMIT_ACCOUNT_DAY", 3000), windowSec: 86_400 },
      ]);
      if (!limit.ok) {
        console.warn("[chat] rate limit", limit.exceeded?.key.split(":")[0]);
        return NextResponse.json(
          { error: "You're sending messages faster than we can answer. Please try again in a little while." },
          { status: 429, headers: { ...cors, "Retry-After": String(limit.retryAfterSec ?? 60) } }
        );
      }
    }

    const utm = body.utm && typeof body.utm === "object" && !Array.isArray(body.utm) ? pickUtm(body.utm as Record<string, unknown>) : undefined;
    const res = await chat({
      accountId,
      sessionId,
      conversationId,
      message,
      entryPostId: typeof body.entryPostId === "string" ? body.entryPostId : undefined,
      utm,
      // The retrieval trace and the visitor's facts are for the operator only.
      inspect: opts.operator && body.inspect === true,
    });
    const answered = !!message?.trim() && !res.closed;
    if (answered && !opts.operator) opts.onAnswered?.({ accountId, answered, res }, request);
    const publicRes: ChatResponse = { ...res };
    delete publicRes.closed;
    return NextResponse.json(publicRes, { headers: cors });
  } catch (e) {
    const status = e instanceof ChatError ? e.status : 500;
    if (status === 500) console.error("chat error", e);
    return NextResponse.json({ error: e instanceof ChatError ? e.message : "Something went wrong" }, { status, headers: cors });
  }
}

/** Only short string utm fields get through. */
function pickUtm(u: Record<string, unknown>): { source?: string; medium?: string; content?: string } {
  const out: { source?: string; medium?: string; content?: string } = {};
  for (const k of ["source", "medium", "content"] as const) {
    const v = u[k];
    if (typeof v === "string" && v.length <= 200) out[k] = v;
  }
  return out;
}
