/**
 * POST   /api/visit — one hit from /w.js on a client's site (public)
 * DELETE /api/visit — "No thanks": forget this browser's visits (public)
 *
 * Both always answer 204, whatever happened. The checks, limits and counting of
 * dropped hits are in lib/visitors/http.ts.
 */
import { handleHit, handleNoThanks, visitPreflight } from "@/lib/visitors/http";
import { visitDeps } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return visitPreflight();
}

export async function POST(request: Request) {
  return handleHit(request, visitDeps);
}

export async function DELETE(request: Request) {
  return handleNoThanks(request, visitDeps);
}
