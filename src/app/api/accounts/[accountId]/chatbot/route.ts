/**
 * GET /api/accounts/<id>/chatbot — operator view of a client's chatbot
 * choices: what's in effect, which are still placeholders waiting on the
 * operator's decision, and which are set but not built yet.
 * Behind the admin login (middleware: not on the public list).
 */
import { NextRequest, NextResponse } from "next/server";
import { getStrategyAccount } from "@/lib/account/strategyAccount";
import { resolveChoices, pendingChoices, notBuiltYet } from "@/lib/chat/choices";

export const dynamic = "force-dynamic";

export async function GET(_request: NextRequest, ctx: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await ctx.params;
  const account = await getStrategyAccount(accountId);
  if (!account) return NextResponse.json({ error: "Unknown account" }, { status: 404 });
  if (!account.agent) {
    return NextResponse.json({ accountId, hasChatbot: false, note: "No agent config on this account yet (strategy-app)." });
  }
  const set = account.agent.choices;
  const choices = resolveChoices(set);
  return NextResponse.json({
    accountId,
    hasChatbot: true,
    choices,
    pending: pendingChoices(set),
    notBuiltYet: notBuiltYet(choices),
  });
}
