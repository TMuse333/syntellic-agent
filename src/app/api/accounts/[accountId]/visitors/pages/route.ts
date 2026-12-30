/**
 * PUT /api/accounts/<id>/visitors/pages { pages: [{ path, subject, title? }] }
 * The whole list of plain pages and their subject, such as /selling, so pages
 * outside the content library count too. Behind the admin login.
 */
import { jsonBody } from "@/lib/visitors/admin";
import { readPages } from "@/lib/visitors/items";
import { visitorStore } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const pages = readPages((await jsonBody(request))?.pages);
  if (!pages) {
    return Response.json({ success: false, error: "Each page needs a path that starts with / and a subject" }, { status: 400 });
  }
  await (await visitorStore()).setPages(accountId, pages);
  return Response.json({ success: true, pages });
}
