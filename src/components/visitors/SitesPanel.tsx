"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { CopyLine } from "./CopyLine";
import { sendJson } from "./send";

export interface SiteRow { siteId: string; host: string; script: string; lastHit: string; dropped: string }

export function SitesPanel({ accountId, sites }: { accountId: string; sites: SiteRow[] }) {
  const router = useRouter();
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<{ host: string; script: string; formSecret: string } | null>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const answer = await sendJson<{ hosts: string[]; script: string; formSecret: string }>("POST", `/api/accounts/${accountId}/sites`, { host });
    setBusy(false);
    if (!answer.ok) return setError(answer.error);
    setAdded({ host: answer.data.hosts[0], script: answer.data.script, formSecret: answer.data.formSecret });
    setHost("");
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sites</CardTitle>
        <CardDescription>One line in a site&apos;s layout is all it needs. Hits are only taken from the domain it was made for.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {sites.map((site) => (
          <div key={site.siteId} className="space-y-1">
            <p>
              <span className="font-medium">{site.host}</span>
              <span className="text-muted-foreground"> · last visit received: {site.lastHit} · {site.dropped}</span>
            </p>
            <CopyLine text={site.script} label={`the script line for ${site.host}`} />
          </div>
        ))}

        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
          <Input aria-label="Domain" placeholder="example.com" value={host} onChange={(e) => setHost(e.target.value)} disabled={busy} />
          <Button type="submit" disabled={busy || !host.trim()}>{busy ? "Adding..." : "Add site"}</Button>
        </form>
        {error && <p role="alert" className="text-red-500">{error}</p>}

        {added && (
          <div role="status" className="space-y-2 rounded-lg border border-emerald-500/40 p-3">
            <p className="font-medium">{added.host} is added. Paste this once in its layout:</p>
            <CopyLine text={added.script} label="the script line" />
            <p>
              Form secret, for the site&apos;s own server if it has a contact form. It is shown this once, so copy it now. Never put it in the page.
            </p>
            <CopyLine text={added.formSecret} label="the form secret" />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
