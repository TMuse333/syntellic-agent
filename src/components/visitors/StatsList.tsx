import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { minutes } from "@/lib/visitors/view";
import type { VisitorsView } from "@/lib/visitors/view";

/** Every number with how it is counted, so it can be checked by hand against the visits above it. */
export function StatsList({ stats, endings }: { stats: VisitorsView["stats"]; endings: { label: string; visits: number }[] }) {
  const { taps } = stats;
  const totals: [name: string, value: string, how: string][] = [
    ["Visits", String(stats.visits), "Rows in the table above. A new one starts after 30 quiet minutes, or with a new link."],
    ["People", String(stats.people), "One browser is one person. Browsers that share a lead count once."],
    ["Came back", `${stats.returning} of ${stats.people} people`, "Has a visit in this period that isn't their first ever."],
    ["One page only", `${stats.onePage} of ${stats.visits} visits`, "One page, and no tap, form or chat."],
    ["Pages", String(stats.pages), "Every page opened, added up. The same page twice counts twice."],
    ["Time", minutes(stats.seconds), "Minutes and seconds a page was on screen, added up. A tab in the background doesn't count."],
    ["Forms", `${stats.forms} of ${stats.visits} visits`, "Visits in which a form was sent."],
    ["Leads", String(stats.leads), "Different leads tied to these visits."],
    ["Taps", `call ${taps.call} · email ${taps.email} · booking ${taps.booking} · open chat ${taps.chat_open} · guide ${taps.guide} · step ${taps.step}`, "Every tap on a marked button, or on a phone or email link."],
    ["How visits ended", endings.map(({ label, visits }) => `${label} ${visits}`).join(" · ") || "none", "The last column of the table above, counted."],
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardContent>
          <Table>
            <TableBody>
              {totals.map(([name, value, how]) => (
                <TableRow key={name}>
                  <TableCell className="font-medium">{name}</TableCell>
                  <TableCell className="tabular-nums whitespace-normal">{value}</TableCell>
                  <TableCell className="whitespace-normal text-muted-foreground">{how}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Counts title="Where people came from" how="Each person once, by their first visit in this period."
          head={["From", "People"]} rows={stats.sources.map((one) => [one.label, one.people])} />
        <Counts title="Posts that brought people" how="Each person once, by their first visit in this period. Leads are those people's."
          head={["Post", "People", "Leads"]} rows={stats.posts.map((post) => [post.title, post.people, post.leads])} />
        <Counts title="Pages" how="Every view. Time is on screen, all views together."
          head={["Page", "Views", "Time"]} rows={stats.topPages.map((page) => [page.title || page.path, page.views, minutes(page.seconds)])} />
        <Counts title="Landed on from a search engine" how="Visits from Google, Bing or DuckDuckGo, by the page they landed on."
          head={["Page", "Visits"]} rows={stats.search.map((page) => [page.title || page.path, page.visits])} />
        <Counts title="Subjects" how="People who read a page on it, or were shown one by the chatbot. A page's subject comes from the library or the plain pages below."
          head={["Subject", "People", "Views", "Time", "Leads"]}
          rows={stats.subjects.map((one) => [one.subject, one.people, one.views, minutes(one.seconds), one.leads])} />
        <Card>
          <CardHeader>
            <CardTitle>Chatbot</CardTitle>
          </CardHeader>
          <CardContent>
            <ChatCounts chat={stats.chat} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function ChatCounts({ chat }: { chat: VisitorsView["stats"]["chat"] }) {
  if (chat.chats === 0) return <p className="text-muted-foreground">Chats aren&apos;t tied to visits yet, so there is nothing to count here.</p>;
  return (
    <p>
      {chat.chats} visits with a chat · a meeting offered in {chat.offers} of {chat.chats} · booked in {chat.bookings} of {chat.chats} · a
      contact left in {chat.contacts} of {chat.chats} · {chat.opened} of {chat.shown} shown items opened
    </p>
  );
}

function Counts({ title, how, head, rows }: { title: string; how: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{how}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground">None in this period.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>{head.map((name) => <TableHead key={name}>{name}</TableHead>)}</TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, i) => (
                <TableRow key={i}>
                  {row.map((cell, n) => (
                    <TableCell key={n} className={n === 0 ? "whitespace-normal" : "tabular-nums"}>{cell}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
