import { headers } from "next/headers";
import { PracticeSite } from "@/components/visitors/PracticeSite";
import { isHexId } from "@/lib/visitors/client";
import { appOrigin } from "@/lib/visitors/admin";
import { itemsFor, visitorStore } from "@/lib/visitors/live";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ accountId: string }>;
}

/**
 * A made-up client website, behind the login, to try the visitor script on
 * without touching a live site. It counts as a site of the account at this
 * app's own address, so everything runs as it would for a visitor.
 */
export default async function PracticePage({ params }: PageProps) {
  const { accountId } = await params;
  const host = new URL(appOrigin(await headers())).hostname;
  const [sites, items] = await Promise.all([(await visitorStore()).listSites(accountId), itemsFor(accountId, null)]);
  const siteId = sites.find((site) => site.hosts.includes(host))?.siteId ?? null;
  const posts = items.filter((item) => item.kind === "post" && isHexId(item.id)).slice(0, 12).map(({ id, title }) => ({ id, title }));
  return <PracticeSite accountId={accountId} siteId={siteId} posts={posts} />;
}
