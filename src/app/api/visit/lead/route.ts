/**
 * POST /api/visit/lead — a client site's own server ties a form lead to a visit.
 *   Authorization: Bearer <the site's form secret>
 *   { siteId, visitId, name, contact, leadId?, leadType? }
 * The site has already sent the lead and its `lead.captured`; this only adds
 * the visit, and tells notify `journey.linked` once per lead.
 */
import { handleLead } from "@/lib/visitors/http";
import { visitDeps } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleLead(request, visitDeps);
}
