import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";

const auth = { authorization: `Basic ${btoa("op:pw")}` };
const call = (method: string, path: string, headers: Record<string, string> = {}) =>
  middleware(new NextRequest(`http://localhost${path}`, { method, headers })).status;

describe("admin gate (production, password set)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const prod = () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AGENT_ADMIN_PASSWORD", "pw");
  };

  it.each([
    ["POST", "/api/chat"],
    ["OPTIONS", "/api/chat"],
    ["GET", "/api/knowledge"],
    ["GET", "/api/accounts/greg-caseley/listings?public=1"],
    ["GET", "/site/greg-caseley"],
    ["GET", "/demo/chat"],
    ["GET", "/w.js"],
    ["POST", "/api/visit"],
    ["DELETE", "/api/visit"],
    ["OPTIONS", "/api/visit"],
    ["GET", "/api/visit/notice?site=st_k3f9x2m7q1ab"],
    ["POST", "/api/visit/lead"],
  ])("%s %s is public", (m, p) => {
    prod();
    expect(call(m, p)).toBe(200);
  });

  it.each([
    ["GET", "/site/greg-caseley/inspect"],
    ["POST", "/api/chat/inspect"],
    ["GET", "/api/accounts/greg-caseley/chatbot"],
    ["GET", "/api/accounts/greg-caseley/listings"],
    ["POST", "/api/accounts/greg-caseley/listings"],
    ["DELETE", "/api/accounts/greg-caseley/listings/123"],
    ["POST", "/api/scrape"],
    ["GET", "/accounts"],
    ["GET", "/demo"],
    ["POST", "/w.js"],
    ["GET", "/api/visit"],
    ["PUT", "/api/visit"],
    ["POST", "/api/visit/notice"],
    ["GET", "/api/visit/lead"],
    ["DELETE", "/api/visit/lead"],
    ["POST", "/api/visit/anything-else"],
    ["GET", "/accounts/greg-caseley/visitors"],
    ["GET", "/api/accounts/greg-caseley/sites"],
    ["POST", "/api/accounts/greg-caseley/sites"],
    ["PUT", "/api/accounts/greg-caseley/visitors/pages"],
    ["POST", "/api/accounts/greg-caseley/visitors/forget"],
  ])("%s %s needs the login", (m, p) => {
    prod();
    expect(call(m, p)).toBe(401);
    expect(call(m, p, auth)).toBe(200);
  });

  it("fails closed (503) in production when the password is unset", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AGENT_ADMIN_PASSWORD", "");
    expect(call("GET", "/site/x/inspect")).toBe(503);
    expect(call("POST", "/api/chat")).toBe(200);
  });

  it("names the app waterline-agent on the login prompt", () => {
    prod();
    const res = middleware(new NextRequest("http://localhost/accounts"));
    expect(res.headers.get("www-authenticate")).toContain("waterline-agent");
  });
});
