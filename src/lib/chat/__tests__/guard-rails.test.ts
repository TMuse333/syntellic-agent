/**
 * Chat guard rails (Dec 15 2026 audit + saved patch), run offline against the
 * demo account: in-memory store, no Claude, no Voyage, no Mongo.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ChatbotChoices } from "../choices";

const choicesRef: { value: Partial<ChatbotChoices> | undefined } = { value: undefined };

vi.mock("../../account/strategyAccount", async () => {
  const { loadDemo } = await import("../../demo/fixtures");
  return {
    getStrategyAccount: async (id: string) => {
      if (id !== "demo") return null;
      const a = loadDemo().account;
      return { ...a, agent: { ...a.agent!, choices: choicesRef.value } };
    },
    listStrategyAccounts: async () => [loadDemo().account],
  };
});

const { chat, providers } = await import("../service");
const { handleChatPost } = await import("../http");
const { PLACEHOLDER_CHOICES } = await import("../choices");

let n = 0;
const session = () => `sess_test_${++n}`;
const req = (body: unknown, raw?: string) =>
  new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `10.0.0.${n % 250}` },
    body: raw ?? JSON.stringify(body),
  });

beforeEach(() => {
  choicesRef.value = undefined;
});

describe("chat service guard rails", () => {
  it("starts with the placeholder openers and a server-chosen conversation id", async () => {
    const r = await chat({ accountId: "demo", sessionId: session(), conversationId: "attacker-chosen-id" });
    expect(r.conversationId).not.toBe("attacker-chosen-id");
    expect(r.quickReplies).toEqual(PLACEHOLDER_CHOICES.openers);
  });

  it("uses the account's openers once the operator sets them", async () => {
    choicesRef.value = { openers: [{ label: "Selling in Charlottetown", value: "I'm selling in Charlottetown" }] };
    const r = await chat({ accountId: "demo", sessionId: session() });
    expect(r.quickReplies).toEqual([{ label: "Selling in Charlottetown", value: "I'm selling in Charlottetown" }]);
  });

  it("only the session that started a conversation can continue it", async () => {
    const s = session();
    const start = await chat({ accountId: "demo", sessionId: s });
    await expect(chat({ accountId: "demo", sessionId: "someone-else", conversationId: start.conversationId, message: "hi" })).rejects.toMatchObject({ status: 404 });
    const ok = await chat({ accountId: "demo", sessionId: s, conversationId: start.conversationId, message: "Just browsing" });
    expect(ok.closed).toBeUndefined();
  });

  it("cuts every message, the first one too, to maxMessageChars", async () => {
    const s = session();
    const r = await chat({ accountId: "demo", sessionId: s, message: "x".repeat(1500) });
    const p = await providers();
    const conv = await p.store.getConversation(r.conversationId);
    const msgs = (conv!.state as { messages: { role: string; content: string }[] }).messages.filter((m) => m.role === "user");
    expect(msgs[0].content.length).toBe(1000);
  });

  it("ended chats get the fixed closing line with no model call", async () => {
    const s = session();
    const start = await chat({ accountId: "demo", sessionId: s });
    const p = await providers();
    const conv = await p.store.getConversation(start.conversationId);
    const state = conv!.state as { phase: string };
    state.phase = "ended";
    await p.store.saveConversation(conv!);
    const r = await chat({ accountId: "demo", sessionId: s, conversationId: start.conversationId, message: "one more thing" });
    expect(r.closed).toBe(true);
    expect(r.phase).toBe("ended");
    expect(r.reply).toMatch(/Thanks for chatting! Sam/);
  });

  it("closes a conversation after maxVisitorTurns", async () => {
    choicesRef.value = { maxVisitorTurns: 2, closingMessage: "That's all for now, {name} will be in touch." };
    const s = session();
    const a = await chat({ accountId: "demo", sessionId: s, message: "Just browsing" });
    const b = await chat({ accountId: "demo", sessionId: s, conversationId: a.conversationId, message: "what's the market like" });
    expect(b.closed).toBeUndefined();
    const c = await chat({ accountId: "demo", sessionId: s, conversationId: a.conversationId, message: "and prices?" });
    expect(c.closed).toBe(true);
    expect(c.reply).toBe("That's all for now, Sam will be in touch.");
  });

  it("a paused bot answers with the closing line and stores nothing", async () => {
    choicesRef.value = { status: "paused" };
    const r = await chat({ accountId: "demo", sessionId: session(), message: "hello" });
    expect(r.closed).toBe(true);
    expect(r.conversationId).toBe("");
  });
});

describe("POST /api/chat handler", () => {
  it("rejects oversized bodies, bad JSON and long ids", async () => {
    expect((await handleChatPost(req(null, "x".repeat(17_000)), { operator: false })).status).toBe(413);
    expect((await handleChatPost(req(null, "{not json"), { operator: false })).status).toBe(400);
    expect((await handleChatPost(req(null, "[1,2]"), { operator: false })).status).toBe(400);
    expect((await handleChatPost(req({ accountId: "demo", sessionId: "s".repeat(200) }), { operator: false })).status).toBe(400);
    expect((await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "y".repeat(2500) }), { operator: false })).status).toBe(413);
  });

  it("never returns inspect data on the public route; the operator route does", async () => {
    const pub = await (await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "Just browsing", inspect: true }), { operator: false })).json();
    expect(pub.inspect).toBeUndefined();
    expect(pub.closed).toBeUndefined();
    const op = await (await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "Just browsing", inspect: true }), { operator: true })).json();
    expect(op.inspect).toBeDefined();
  });

  it("calls onAnswered only for answered public turns (not greetings, not closed chats, not the operator)", async () => {
    const onAnswered = vi.fn();
    await handleChatPost(req({ accountId: "demo", sessionId: session() }), { operator: false, onAnswered });
    expect(onAnswered).not.toHaveBeenCalled();
    await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "Just browsing" }), { operator: true, onAnswered });
    expect(onAnswered).not.toHaveBeenCalled();
    await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "Just browsing" }), { operator: false, onAnswered });
    expect(onAnswered).toHaveBeenCalledTimes(1);
    choicesRef.value = { status: "paused" };
    await handleChatPost(req({ accountId: "demo", sessionId: session(), message: "hi" }), { operator: false, onAnswered });
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it("rate-limits new conversations per IP", async () => {
    const headers = { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" };
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = new NextRequest("http://localhost/api/chat", { method: "POST", headers, body: JSON.stringify({ accountId: "demo", sessionId: `rl_${i}` }) });
      statuses.push((await handleChatPost(r, { operator: false })).status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});
