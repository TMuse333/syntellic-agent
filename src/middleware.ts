/**
 * ADMIN GATE — Basic auth (password = AGENT_ADMIN_PASSWORD) for the operator
 * UI and for every API route that isn't meant for the public.
 *
 * PUBLIC on purpose:
 *   /site/*         client-facing read-only pages (e.g. /site/greg-caseley)
 *   /demo/chat*     the chat widget embedded by /site
 *   POST /api/chat  the chatbot (rate-limited in the route itself)
 *   GET  /api/knowledge
 *   GET  /api/accounts/<id>/listings?public=1   what client sites pull
 *
 * Everything else under /api needs the login. Dec 15 2026 security audit:
 * listings POST/PATCH/DELETE and /api/scrape (headless browser) were open to
 * anyone, so anyone could reprice, unpublish or delete a client's listings.
 * New API routes are gated by default.
 *
 * Unset AGENT_ADMIN_PASSWORD: open in local dev, CLOSED (503) in production.
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PUBLIC_LISTINGS = /^\/api\/accounts\/[^/]+\/listings\/?$/;

function isPublic(req: NextRequest): boolean {
  const { pathname, searchParams } = req.nextUrl;
  const m = req.method;
  if (pathname.startsWith("/demo/chat")) return true;
  if (pathname === "/api/chat" && (m === "POST" || m === "OPTIONS")) return true;
  if (pathname === "/api/knowledge" && (m === "GET" || m === "HEAD")) return true;
  if (PUBLIC_LISTINGS.test(pathname) && (m === "GET" || m === "HEAD") && searchParams.get("public") === "1") {
    return true;
  }
  return false;
}

/** Constant-time string compare. */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function middleware(request: NextRequest) {
  if (isPublic(request)) return NextResponse.next();

  const password = process.env.AGENT_ADMIN_PASSWORD;
  if (!password) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next(); // local dev — open
    return new NextResponse("Admin login isn't set up: add AGENT_ADMIN_PASSWORD.", { status: 503 });
  }

  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Basic ")) {
    let decoded = "";
    try {
      decoded = atob(auth.slice(6).trim());
    } catch {
      decoded = "";
    }
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (decoded && safeEqual(given, password)) return NextResponse.next();
  }
  return new NextResponse("syntellic-agent — authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="syntellic-agent admin"' },
  });
}

export const config = {
  matcher: ["/accounts/:path*", "/manage/:path*", "/demo/:path*", "/api/:path*"],
};
