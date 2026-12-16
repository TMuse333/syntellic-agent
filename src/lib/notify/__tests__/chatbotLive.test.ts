import { describe, it, expect, beforeEach, vi } from "vitest";
import { reportChatbotLive, chatbotLiveKey, _resetChatbotLive } from "../chatbotLive";

const notDemo = async () => false;

describe("chatbot.live report to notify", () => {
  beforeEach(() => _resetChatbotLive());

  it("sends one internal chatbot.live event per account, with a stable idempotency key", async () => {
    const send = vi.fn(async (_p: unknown) => ({ ok: true }));
    await reportChatbotLive("greg-caseley", { siteHost: "www.peislandrealty.ca" }, { send, isDemo: notDemo });
    await reportChatbotLive("greg-caseley", {}, { send, isDemo: notDemo });
    expect(send).toHaveBeenCalledTimes(1);
    const arg = send.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect(arg.event).toBe("chatbot.live");
    expect(arg.visibility).toBe("internal");
    expect(arg.accountId).toBe("greg-caseley");
    expect(arg.idempotencyKey).toBe(chatbotLiveKey("greg-caseley"));
    expect((arg.data as Record<string, unknown>).siteHost).toBe("www.peislandrealty.ca");
    // No visitor text goes to notify.
    expect(JSON.stringify(arg.data)).not.toMatch(/message|reply/i);
  });

  it("never fires for demo accounts", async () => {
    const send = vi.fn(async (_p: unknown) => ({ ok: true }));
    await reportChatbotLive("demo", {}, { send, isDemo: async () => true });
    expect(send).not.toHaveBeenCalled();
  });

  it("backs off after a rejected send (e.g. event not in notify's catalog yet) instead of retrying every turn", async () => {
    const send = vi.fn(async (_p: unknown) => ({ ok: false, error: "unknown event" }));
    await reportChatbotLive("acct", {}, { send, isDemo: notDemo });
    await reportChatbotLive("acct", {}, { send, isDemo: notDemo });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("never throws", async () => {
    const send = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(reportChatbotLive("acct2", {}, { send, isDemo: notDemo })).resolves.toBeNull();
  });
});
