/**
 * GET  /api/accounts/<id>/sites — the account's sites, when each last heard from
 *      a visitor, and how many hits were dropped per day and why
 * POST /api/accounts/<id>/sites { host } — adds a site. Answers the line to
 *      paste and the form secret; the secret is shown this once.
 * Behind the admin login (middleware: not on the public list).
 */
import { getStrategyAccount } from "@/lib/account/strategyAccount";
import { appOrigin, jsonBody } from "@/lib/visitors/admin";
import { visitorStore } from "@/lib/visitors/live";
import { addSite, scriptLine, siteSummaries } from "@/lib/visitors/sites";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ accountId: string }>;
}

export async function GET(request: Request, { params }: RouteParams) {
  const { accountId } = await params;
  const sites = await siteSummaries(await visitorStore(), accountId, appOrigin(request.headers));
  return Response.json({ success: true, sites });
}

export async function POST(request: Request, { params }: RouteParams) {
  const { accountId } = await params;
  const body = await jsonBody(request);
  if (typeof body?.host !== "string") return failed("Needs { host } as JSON", 400);
  if (!(await getStrategyAccount(accountId))) return failed("The strategy app doesn't know this account, or can't be reached right now", 404);

  const added = await addSite(await visitorStore(), { accountId, host: body.host, now: Date.now() });
  if (!added.ok) {
    return added.why === "already added" ? failed("That domain is already added", 409) : failed("That isn't a domain, such as example.com", 400);
  }
  const { siteId, hosts } = added.site;
  return Response.json(
    { success: true, siteId, hosts, script: scriptLine(appOrigin(request.headers), siteId), formSecret: added.formSecret },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}

function failed(error: string, status: number) {
  return Response.json({ success: false, error }, { status });
}
