import { redirect } from "next/navigation";

/** The made-up numbers that stood here are gone; the real ones are on Visitors. */
export default async function TrackingPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  redirect(`/accounts/${accountId}/visitors`);
}
