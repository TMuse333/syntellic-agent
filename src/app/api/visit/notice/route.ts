/**
 * GET /api/visit/notice?site=<siteId> → { mode: "notice" | "ask" | "off" }
 * Public. /w.js asks this before it stores or sends anything. The visitor's
 * place comes from Vercel's headers and is used for this answer only.
 */
import { handleNotice } from "@/lib/visitors/http";
import { visitDeps } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleNotice(request, visitDeps);
}
