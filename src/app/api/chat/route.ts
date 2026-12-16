/**
 * POST /api/chat — the chatbot endpoint any client site embeds.
 *
 * Body: { accountId, sessionId, conversationId?, message?, entryPostId?, utm? }
 *  - no conversationId → starts a conversation (greeting, optionally from a post)
 *  - with conversationId + message → next turn
 */
import { NextRequest, NextResponse } from "next/server";
import { chat, ChatError } from "@/lib/chat/service";
import { checkLimits, clientIp, envInt } from "@/lib/security/rateLimit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Longest message accepted (the service also trims to 1000). */
const MAX_MESSAGE_CHARS = 2000;
const MAX_ID_CHARS = 128;

const cors = {
  "Access-Control-Allow-Origin": process.env.CHAT_ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { headers: cors });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { accountId, sessionId } = body ?? {};
    if (typeof accountId !== "string" || typeof sessionId !== "string") {
      return NextResponse.json({ error: "accountId and sessionId are required" }, { status: 400, headers: cors });
    }
    const conversationId = typeof body.conversationId === "string" ? body.conversationId : undefined;
    if ([accountId, sessionId, conversationId ?? ""].some((v) => v.length > MAX_ID_CHARS)) {
      return NextResponse.json({ error: "id too long" }, { status: 400, headers: cors });
    }
    if (typeof body.message === "string" && body.message.length > MAX_MESSAGE_CHARS) {
      return NextResponse.json({ error: "Message is too long" }, { status: 413, headers: cors });
    }

    // Cost / spam guard: every turn is ~2 Claude calls + an embedding, and a
    // lead can be emitted. Limits are env-tunable.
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
    const res = await chat({
      accountId,
      sessionId,
      conversationId,
      message: typeof body.message === "string" ? body.message : undefined,
      entryPostId: typeof body.entryPostId === "string" ? body.entryPostId : undefined,
      utm: body.utm && typeof body.utm === "object" ? body.utm : undefined,
      inspect: body.inspect === true,
    });
    return NextResponse.json(res, { headers: cors });
  } catch (e) {
    const status = e instanceof ChatError ? e.status : 500;
    if (status === 500) console.error("chat error", e);
    return NextResponse.json({ error: e instanceof ChatError ? e.message : "Something went wrong" }, { status, headers: cors });
  }
}
