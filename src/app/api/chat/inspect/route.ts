/**
 * POST /api/chat/inspect — the operator's version of /api/chat, used by
 * /site/<id>/inspect. Same body; returns the retrieval trace and the visitor's
 * facts when `inspect: true`. Behind the admin login (middleware), checked
 * again here. No rate limits and never reports chatbot.live.
 */
import { NextRequest, NextResponse } from "next/server";
import { handleChatPost } from "@/lib/chat/http";
import { isAdminRequest } from "@/lib/security/adminAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isAdminRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  return handleChatPost(request, { operator: true });
}
