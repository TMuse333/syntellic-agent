"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { ForgetPreview } from "@/lib/visitors/forget";
import { sendJson } from "./send";

interface Answer { status: "shown" | "changed" | "deleted"; preview: ForgetPreview }

/** First shows everything that would go, then deletes exactly that. */
export function ForgetPerson({ accountId, timeZone }: { accountId: string; timeZone: string }) {
  const router = useRouter();
  const [contact, setContact] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(code: string | null) {
    setBusy(true);
    setError(null);
    const said = await sendJson<Answer>("POST", `/api/accounts/${accountId}/visitors/forget`, code === null ? { contact } : { contact, code });
    setBusy(false);
    if (said.ok) setAnswer(said.data);
    else if (said.data.status === "changed" && said.data.preview) setAnswer({ status: "changed", preview: said.data.preview });
    else setError(said.error);
    if (said.ok && said.data.status === "deleted") {
      setContact("");
      router.refresh();
    }
  }

  function show(event: FormEvent) {
    event.preventDefault();
    void ask(null);
  }

  const when = (at: number) => new Date(at).toLocaleString("en-CA", { timeZone, dateStyle: "medium", timeStyle: "short" });
  const preview = answer?.preview;
  const isEmpty = preview && preview.visits.length + preview.leads.length + preview.conversations === 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Forget someone</CardTitle>
        <CardDescription>For when a person asks. Their visits, lead and chats in this app are deleted together, for good.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form onSubmit={show} className="flex flex-col gap-2 sm:flex-row">
          <Input aria-label="Their email or phone number" placeholder="Their email or phone number" value={contact} disabled={busy}
            onChange={(e) => { setContact(e.target.value); setAnswer(null); }} />
          <Button type="submit" variant="outline" disabled={busy || !contact.trim()}>Show what would be deleted</Button>
        </form>
        {error && <p role="alert" className="text-red-500">{error}</p>}

        {answer?.status === "deleted" && <p role="status">Deleted.</p>}
        {preview && answer.status !== "deleted" && (
          <div role="status" className="space-y-2 rounded-lg border border-border p-3">
            {answer.status === "changed" && <p>Something was added since you looked, so nothing was deleted. This is the new list:</p>}
            {isEmpty ? (
              <p>Nothing here is tied to that contact.</p>
            ) : (
              <>
                <ul className="list-disc pl-5">
                  {preview.leads.map((lead) => <li key={lead.leadId}>Lead: {lead.name || "no name"}, {lead.contact}, {when(lead.createdAt)}</li>)}
                  {preview.visits.map((v) => <li key={v.visit}>Visit: {when(v.startedAt)}, {v.pages} {v.pages === 1 ? "page" : "pages"}, landed on {v.landing}</li>)}
                  {preview.conversations > 0 && <li>{preview.conversations} {preview.conversations === 1 ? "chat" : "chats"}, with everything typed in them</li>}
                </ul>
                <Button variant="destructive" disabled={busy} onClick={() => ask(preview.code)}>Delete all of this</Button>
              </>
            )}
            <p className="text-muted-foreground">Emails already sent about them, and anything in other apps, aren&apos;t touched.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
