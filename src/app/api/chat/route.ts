/**
 * POST /api/chat — the chatbot endpoint any client site embeds (public).
 *
 * Body: { accountId, sessionId, conversationId?, message?, entryPostId?, utm? }
 *  - no conversationId → starts a conversation (greeting, optionally from a post)
 *  - with conversationId + message → next turn
 *
 * Guard rails (Dec 15 2026 audit) live in lib/chat/http.ts: body and message
 * caps, per-IP / per-conversation / per-account limits, server-chosen ids, and
 * no inspect data on this route. The first answered turn per account reports
 * `chatbot.live` to notify.
 */
import { NextRequest, NextResponse, after } from "next/server";
import { cors, handleChatPost } from "@/lib/chat/http";
import { reportChatbotLive } from "@/lib/notify/chatbotLive";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function OPTIONS() {
  return new NextResponse(null, { headers: cors });
}

export async function POST(request: NextRequest) {
  return handleChatPost(request, {
    operator: false,
    onAnswered: (turn, req) => {
      // After the response is sent, so the visitor never waits on notify.
      after(() => reportChatbotLive(turn.accountId, { siteHost: hostOf(req.headers.get("origin") ?? req.headers.get("referer")) }));
    },
  });
}

function hostOf(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host.slice(0, 200);
  } catch {
    return undefined;
  }
}
