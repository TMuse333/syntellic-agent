import { headers } from "next/headers";
import Link from "next/link";
import { AccountShell } from "@/components/layout/shell";
import { Card, CardContent } from "@/components/ui/card";
import { ForgetPerson } from "@/components/visitors/ForgetPerson";
import { MakeLink } from "@/components/visitors/MakeLink";
import { PlainPages } from "@/components/visitors/PlainPages";
import { SitesPanel } from "@/components/visitors/SitesPanel";
import { StatsList } from "@/components/visitors/StatsList";
import { VisitsTable } from "@/components/visitors/VisitsTable";
import type { VisitTableRow } from "@/components/visitors/VisitsTable";
import { WhyTables } from "@/components/visitors/WhyTables";
import { getStrategyAccount } from "@/lib/account/strategyAccount";
import { appOrigin } from "@/lib/visitors/admin";
import { isHexId } from "@/lib/visitors/client";
import type { LineStatus, OpenedBy } from "@/lib/visitors/entropy";
import type { ItemRef } from "@/lib/visitors/journey";
import { chatEventsFor, itemsFor, siteObjectFor, visitorStore } from "@/lib/visitors/live";
import type { SiteObjectRead } from "@/lib/visitors/site-object";
import { dropsSince, siteSummaries } from "@/lib/visitors/sites";
import { utcDay } from "@/lib/visitors/store";
import { ago, cameFrom, minutes, visitorsView } from "@/lib/visitors/view";
import type { RowEnding, VisitRow } from "@/lib/visitors/view";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ accountId: string }>;
  searchParams: Promise<{ days?: string }>;
}

const PERIODS = [7, 30, 90];
const MAX_VISITS = 5_000;

const ENDED: Record<RowEnding, string> = {
  booked: "booked", form: "sent a form", guide: "took the guide", contact: "left a contact",
  came_back: "came back", here_now: "here now", left: "left",
};
const STATUS: Record<LineStatus, string> = {
  read: "read", shown: "shown", asked: "asked, no answer yet", behind_email: "only behind the email",
  not_made: "nothing answers it yet", not_seen: "not seen",
};
const OPENED: Record<OpenedBy, string> = {
  site: "always there", entry: "what they came in on", read: "what they read", chat: "what they told the chatbot", parent: "the situation around it",
};

/** Everything on the page, read at one moment. */
async function readVisitors(accountId: string, days: number) {
  const now = Date.now();
  const store = await visitorStore();
  const [account, sites, visits, leads, pages, questions] = await Promise.all([
    getStrategyAccount(accountId),
    siteSummaries(store, accountId, appOrigin(await headers())),
    store.listVisits(accountId, MAX_VISITS),
    store.listLeads(accountId),
    store.getPages(accountId),
    siteObjectFor(accountId),
  ]);
  const [items, chat] = await Promise.all([itemsFor(accountId, questions.object), chatEventsFor(visits)]);
  const view = visitorsView({ visits, leads, items, site: questions.object, chat, days, now });
  return { now, view, account, sites, pages, items, questions, kept: visits.length, isMemory: store.name === "memory" };
}

/** Raw visits first, then why people reach out, then the counts. No written summaries. */
export default async function VisitorsPage({ params, searchParams }: PageProps) {
  const { accountId } = await params;
  const asked = (await searchParams).days;
  const days = PERIODS.find((period) => String(period) === asked) ?? PERIODS[0];
  const { now, view, account, sites, pages, items, questions, kept, isMemory } = await readVisitors(accountId, days);
  const timeZone = account?.agent?.timezone ?? "America/Halifax";
  const since = utcDay(now - days * 86_400_000);
  const dropped = dropsSince(sites, since);
  const lastHitAt = view.stats.lastHitAt;

  return (
    <AccountShell accountId={accountId}>
      <div className="space-y-10">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">Visitors</h1>
          <p className="text-muted-foreground">
            {account?.name ?? accountId} · last hit {lastHitAt === null ? "never" : ago(lastHitAt, now)} · {droppedText(dropped)}
          </p>
          <nav aria-label="Period" className="flex gap-4">
            {PERIODS.map((period) => (
              <Link key={period} href={`/accounts/${accountId}/visitors?days=${period}`} aria-current={period === days ? "page" : undefined}
                className={period === days ? "font-medium underline underline-offset-4" : "text-muted-foreground hover:text-foreground"}>
                Last {period} days
              </Link>
            ))}
            <a href="#sites" className="ml-auto text-muted-foreground hover:text-foreground">Add site</a>
            <a href="#link" className="text-muted-foreground hover:text-foreground">Make a link</a>
            <a href={`/accounts/${accountId}/visitors/practice`} className="text-muted-foreground hover:text-foreground">Practice site</a>
          </nav>
          {isMemory && <Notice>MONGODB_URI isn&apos;t set, so visits are only kept until this server restarts.</Notice>}
          <QuestionsNotice questions={questions} now={now} />
        </header>

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Visits</h2>
          <Card>
            <CardContent>
              {view.rows.length > 0 ? (
                <VisitsTable rows={view.rows.map((row) => tableRow(row, items, timeZone))} />
              ) : (
                <p className="text-muted-foreground">{noVisitsText(sites.length, kept, days)}</p>
              )}
            </CardContent>
          </Card>
          {view.notShown > 0 && <p className="text-muted-foreground">The newest {view.rows.length} are shown. {view.notShown} older ones are in the counts below.</p>}
          {kept === MAX_VISITS && <p className="text-muted-foreground">Only the newest {MAX_VISITS} visits were read, so older ones aren&apos;t counted.</p>}
        </section>

        {view.why && view.why.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xl font-semibold">Why people reach out</h2>
            <p className="text-muted-foreground">
              Everyone still kept, not only this period. Read means it was on screen for 15 seconds or more, before they reached out. It says what they saw, not what convinced them.
            </p>
            <WhyTables why={view.why} titleOf={new Map(items.map((item) => [item.id, item.title]))} />
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-xl font-semibold">Stats, last {days} days</h2>
          <p className="text-muted-foreground">
            People who said no, or whose browser blocks scripts, aren&apos;t here at all, so every count is a floor.
          </p>
          <StatsList stats={view.stats}
            endings={Object.entries(view.endings).map(([ended, count]) => ({ label: ENDED[ended as RowEnding], visits: count }))} />
        </section>

        <section id="sites" className="space-y-4">
          <h2 className="text-xl font-semibold">Sites and links</h2>
          <SitesPanel accountId={accountId}
            sites={sites.map((site) => ({
              siteId: site.siteId, host: site.hosts.join(", "), script: site.script,
              lastHit: site.lastHitAt === null ? "none yet" : ago(site.lastHitAt, now),
              dropped: droppedText(dropsSince([site], since)),
            }))} />
          <div id="link">
            <MakeLink hosts={sites.flatMap((site) => site.hosts)}
              posts={items.filter((item) => item.kind === "post" && isHexId(item.id)).map((item) => ({ postId: item.id, title: item.title }))} />
          </div>
          <PlainPages accountId={accountId} initial={pages} />
          <ForgetPerson accountId={accountId} timeZone={timeZone} />
        </section>
      </div>
    </AccountShell>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">{children}</p>;
}

/** Says plainly when the site's questions aren't there, or are an older copy. */
function QuestionsNotice({ questions, now }: { questions: SiteObjectRead; now: number }) {
  if (questions.from === "live") {
    const { owner, situations } = questions.object!;
    const isEmpty = [owner, ...situations].every((part) => part.lines.length === 0);
    return isEmpty ? <Notice>There are no questions in the strategy app for this account yet, so nothing can be ticked off.</Notice> : null;
  }
  if (questions.from === "copy") return <Notice>Using the questions as read {ago(questions.fetchedAt ?? now, now)}: {questions.problem}.</Notice>;
  return (
    <Notice>
      The site&apos;s questions are missing: {questions.problem}. The visits and counts below are complete. What each person had answered, and why people reach out, need the questions.
    </Notice>
  );
}

function droppedText(dropped: { why: string; hits: number }[]): string {
  const total = dropped.reduce((sum, one) => sum + one.hits, 0);
  return total === 0 ? "none dropped" : `${total} dropped (${dropped.map((one) => `${one.why} ${one.hits}`).join(", ")})`;
}

function noVisitsText(sites: number, kept: number, days: number): string {
  if (sites === 0) return "No site yet. Add one under Sites and links, paste its line in the site, and visits show up here.";
  if (kept === 0) return "Nothing received yet. Once the script line is on the site, open a page of it and reload this one.";
  return `No visits in the last ${days} days. Older ones are under a longer period.`;
}

function tableRow(row: VisitRow, items: ItemRef[], timeZone: string): VisitTableRow {
  const { stored, record, object } = row;
  const titleOf = (itemId: string | null) => items.find((item) => item.id === itemId)?.title;
  const time = (at: number, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("en-CA", { timeZone, ...options });
  const browsed = [...new Set(record.pages.map((page) => titleOf(page.itemId) || page.title || page.path))];
  const post = record.entry.postTitle ? `: ${record.entry.postTitle}` : "";
  return {
    visit: stored.visit,
    when: time(stored.startedAt, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
    who: row.name ?? stored.visitor.slice(0, 6),
    from: cameFrom(record.entry) + post,
    browsed: browsed.join(", ") || "no page",
    time: minutes(record.seconds),
    answered: object ? `${object.answered} of ${object.total}` : null,
    added: row.added,
    ended: ENDED[row.ended],
    hits: row.hits.map((hit) => ({ at: time(hit.at, { hour: "numeric", minute: "2-digit", second: "2-digit" }), what: hit.what })),
    parts: (object?.parts ?? []).map((part) => ({
      title: part.title, opened: OPENED[part.openedBy],
      lines: part.lines.map(({ questionId, text, kind, status, seconds }) => ({ questionId, text, kind, status: STATUS[status], seconds })),
    })),
    asked: object?.asked ?? [],
    steps: object?.steps ?? [],
    json: JSON.stringify(stored, null, 2),
  };
}
