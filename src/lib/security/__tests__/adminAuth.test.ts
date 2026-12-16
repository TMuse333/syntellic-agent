import { describe, it, expect } from "vitest";
import { isAdminRequest, safeEqual } from "../adminAuth";

const basic = (pw: string) => `Basic ${btoa(`operator:${pw}`)}`;

describe("admin login check", () => {
  const prod = { NODE_ENV: "production", AGENT_ADMIN_PASSWORD: "s3cret" } as unknown as NodeJS.ProcessEnv;

  it("accepts the right password and rejects anything else", () => {
    expect(isAdminRequest(basic("s3cret"), prod)).toBe(true);
    expect(isAdminRequest(basic("s3cret!"), prod)).toBe(false);
    expect(isAdminRequest(basic(""), prod)).toBe(false);
    expect(isAdminRequest(null, prod)).toBe(false);
    expect(isAdminRequest("Bearer s3cret", prod)).toBe(false);
    expect(isAdminRequest("Basic %%%not-base64", prod)).toBe(false);
    expect(isAdminRequest(`Basic ${btoa("no-colon")}`, prod)).toBe(false);
  });

  it("fails closed in production when the password is unset, open in local dev", () => {
    expect(isAdminRequest(null, { NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(isAdminRequest(null, { NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv)).toBe(true);
  });

  it("safeEqual compares whole strings", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
  });
});
