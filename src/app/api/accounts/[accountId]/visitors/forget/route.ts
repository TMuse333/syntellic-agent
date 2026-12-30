/**
 * POST /api/accounts/<id>/visitors/forget { contact }        → what would be deleted
 * POST /api/accounts/<id>/visitors/forget { contact, code }  → deletes exactly that
 * Behind the admin login.
 */
import { jsonBody } from "@/lib/visitors/admin";
import { forgetPerson } from "@/lib/visitors/forget";
import { visitorStore } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  const body = await jsonBody(request);
  if (typeof body?.contact !== "string") return Response.json({ success: false, error: "Needs { contact } as JSON" }, { status: 400 });

  const code = typeof body.code === "string" ? body.code : null;
  const result = await forgetPerson(await visitorStore(), { accountId, contact: body.contact, code });
  if (result.status === "not a contact") {
    return Response.json({ success: false, error: "That isn't an email address or a phone number with its area code" }, { status: 400 });
  }
  return Response.json({ success: true, ...result }, { status: result.status === "changed" ? 409 : 200 });
}
