/**
 * ADMIN GATE — Basic auth (password = AGENT_ADMIN_PASSWORD) for the operator
 * UI and for every API route that isn't meant for the public.
 *
 * PUBLIC on purpose:
 *   /site/*         client-facing read-only pages (e.g. /site/greg-caseley),
 *                   except /site/<id>/inspect (the operator's chat inspector)
 *   /demo/chat*     the chat widget embedded by /site
 *   POST /api/chat  the chatbot (rate-limited in the route itself; never
 *                   returns inspect data — the inspector uses /api/chat/inspect)
 *   GET  /api/knowledge
 *   GET  /api/accounts/<id>/listings?public=1   what client sites pull
 *   GET  /w.js      the visitor script client sites load (a static file)
 *   POST, DELETE /api/visit   its hits and "No thanks" (checked and limited in
 *                             lib/visitors/http.ts; always answers 204)
 *   GET  /api/visit/notice    whether to tell, ask or stay off
 *   POST /api/visit/lead      a client site's server; needs that site's form secret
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
import { isAdminRequest } from "./lib/security/adminAuth";

const SITE_INSPECT = /^\/site\/[^/]+\/inspect(\/|$)/;
/** The visitor script and its routes, each with only the methods it needs. */
const VISIT_METHODS: Record<string, readonly string[]> = {
  "/w.js": ["GET", "HEAD"],
  "/api/visit": ["POST", "DELETE", "OPTIONS"],
  "/api/visit/notice": ["GET", "HEAD"],
  "/api/visit/lead": ["POST"],
};
const PUBLIC_LISTINGS = /^\/api\/accounts\/[^/]+\/listings\/?$/;

function isPublic(req: NextRequest): boolean {
  const { pathname, searchParams } = req.nextUrl;
  const m = req.method;
  if (pathname.startsWith("/demo/chat")) return true;
  // Client-facing site pages are public; the chat inspector under them is not.
  if (pathname.startsWith("/site/")) return !SITE_INSPECT.test(pathname);
  if (pathname === "/api/chat" && (m === "POST" || m === "OPTIONS")) return true;
  if (pathname === "/api/knowledge" && (m === "GET" || m === "HEAD")) return true;
  if (Object.hasOwn(VISIT_METHODS, pathname) && VISIT_METHODS[pathname].includes(m)) return true;
  if (PUBLIC_LISTINGS.test(pathname) && (m === "GET" || m === "HEAD") && searchParams.get("public") === "1") {
    return true;
  }
  return false;
}

export function middleware(request: NextRequest) {
  if (isPublic(request)) return NextResponse.next();

  if (!process.env.AGENT_ADMIN_PASSWORD && process.env.NODE_ENV === "production") {
    return new NextResponse("Admin login isn't set up: add AGENT_ADMIN_PASSWORD.", { status: 503 });
  }
  if (isAdminRequest(request.headers.get("authorization"))) return NextResponse.next();
  return new NextResponse("waterline-agent — authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="waterline-agent admin"' },
  });
}

export const config = {
  matcher: ["/accounts/:path*", "/manage/:path*", "/demo/:path*", "/api/:path*", "/site/:path*"],
};
