import { describe, it, expect } from "vitest";
import { PLACEHOLDER_CHOICES, resolveChoices, pendingChoices, notBuiltYet, closingLine, CHOICE_KEYS } from "../choices";

describe("chatbot choices (placeholders until the operator decides)", () => {
  it("no choices set = placeholders = today's behaviour, everything pending", () => {
    expect(resolveChoices(undefined)).toEqual(PLACEHOLDER_CHOICES);
    expect(pendingChoices(undefined)).toEqual(CHOICE_KEYS);
    expect(PLACEHOLDER_CHOICES.maxMessageChars).toBe(1000);
    expect(PLACEHOLDER_CHOICES.maxVisitorTurns).toBe(40);
    expect(PLACEHOLDER_CHOICES.status).toBe("live");
  });

  it("set choices win and drop off the pending list", () => {
    const set = { closingMessage: "Bye from {name}!", status: "paused" as const };
    const c = resolveChoices(set);
    expect(c.closingMessage).toBe("Bye from {name}!");
    expect(c.status).toBe("paused");
    expect(pendingChoices(set)).not.toContain("closingMessage");
    expect(pendingChoices(set)).toContain("openers");
    expect(closingLine(c, "Greg")).toBe("Bye from Greg!");
  });

  it("can't switch the guard rails off with a bad config", () => {
    const c = resolveChoices({ maxVisitorTurns: 1e9, maxMessageChars: 1e9 } as never);
    expect(c.maxVisitorTurns).toBe(100);
    expect(c.maxMessageChars).toBe(2000);
    const d = resolveChoices({ maxVisitorTurns: -5, maxMessageChars: 0, status: "on" } as never);
    expect(d.maxVisitorTurns).toBe(1);
    expect(d.maxMessageChars).toBe(50);
    expect(d.status).toBe("live");
  });

  it("ignores junk openers and caps their number and length", () => {
    const openers = [{ label: "", value: "x" }, null, ...Array.from({ length: 9 }, (_, i) => ({ label: "L".repeat(99) + i, value: "v" + i }))];
    const c = resolveChoices({ openers } as never);
    expect(c.openers).toHaveLength(6);
    expect(c.openers[0].label.length).toBe(40);
    expect(resolveChoices({ openers: [] }).openers).toEqual(PLACEHOLDER_CHOICES.openers);
  });

  it("flags choices that are set but not built yet", () => {
    expect(notBuiltYet(PLACEHOLDER_CHOICES)).toEqual([]);
    expect(notBuiltYet(resolveChoices({ calendar: "google", nurtureOffer: "guide" }))).toHaveLength(2);
  });
});
