"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { PlainPage } from "@/lib/visitors/store";
import { sendJson } from "./send";

export function PlainPages({ accountId, initial }: { accountId: string; initial: PlainPage[] }) {
  const router = useRouter();
  const [pages, setPages] = useState(initial);
  const [path, setPath] = useState("");
  const [subject, setSubject] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: { path: string; subject: string; title?: string }[]): Promise<boolean> {
    setBusy(true);
    setError(null);
    const answer = await sendJson<{ pages: PlainPage[] }>("PUT", `/api/accounts/${accountId}/visitors/pages`, { pages: next });
    setBusy(false);
    if (!answer.ok) {
      setError(answer.error);
      return false;
    }
    setPages(answer.data.pages);
    router.refresh();
    return true;
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const others = pages.filter((page) => page.path !== path.trim());
    if (await save([...others, { path, subject }])) {
      setPath("");
      setSubject("");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Plain pages</CardTitle>
        <CardDescription>Pages that aren&apos;t in the content library, and what they are about, so they count toward a subject too.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {pages.length === 0 && <p className="text-muted-foreground">None yet. For example /selling, about Preparing to sell.</p>}
        <ul>
          {pages.map((page) => (
            <li key={page.path} className="flex items-center justify-between gap-3 border-b border-border/50 py-1">
              <span><code>{page.path}</code> · {page.subject}</span>
              <Button variant="ghost" size="xs" disabled={busy} aria-label={`Remove ${page.path}`}
                onClick={() => save(pages.filter((other) => other.path !== page.path))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
          <Input aria-label="Path" placeholder="/selling" value={path} onChange={(e) => setPath(e.target.value)} disabled={busy} />
          <Input aria-label="Subject" placeholder="Preparing to sell" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={busy} />
          <Button type="submit" disabled={busy || !path.trim() || !subject.trim()}>Add page</Button>
        </form>
        {error && <p role="alert" className="text-red-500">{error}</p>}
      </CardContent>
    </Card>
  );
}
