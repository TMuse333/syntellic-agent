import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { WhyStats } from "@/lib/visitors/entropy";

/** Per situation: who had read what before they reached out, beside those who left. Counts, never percentages. */
export function WhyTables({ why, titleOf }: { why: WhyStats[]; titleOf: Map<string, string> }) {
  return (
    <div className="space-y-4">
      {why.map((part) => (
        <Card key={part.situationId ?? "owner"}>
          <CardHeader>
            <CardTitle>{part.title}</CardTitle>
            <CardDescription>
              {part.reachedOut} reached out · {part.left} left
              {part.tooEarly && " · too early to tell (needs 10 of each)"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {part.lines.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Question</TableHead>
                    <TableHead>Kind</TableHead>
                    <TableHead>Read, reached out</TableHead>
                    <TableHead>Read, left</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {part.lines.map((line) => (
                    <TableRow key={line.questionId}>
                      <TableCell className="whitespace-normal">{line.text}</TableCell>
                      <TableCell>{line.kind}</TableCell>
                      <TableCell className="tabular-nums">{line.readByReachedOut} of {part.reachedOut}</TableCell>
                      <TableCell className="tabular-nums">{line.readByLeft} of {part.left}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-muted-foreground">No questions here yet.</p>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              <Short
                title="Last thing read before reaching out"
                empty="Nobody has reached out after reading something here."
                rows={part.lastBefore.map((last) => ({ text: titleOf.get(last.itemId) ?? last.itemId, people: last.people }))}
              />
              <Short
                title="Asked, not in the object yet"
                empty="Nothing. Questions come from the chat, which isn't tied to visits yet."
                rows={part.asked.map((asked) => ({ text: asked.question, people: asked.people }))}
              />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Short({ title, empty, rows }: { title: string; empty: string; rows: { text: string; people: number }[] }) {
  return (
    <div>
      <h4 className="mb-1 font-medium">{title}</h4>
      {rows.length === 0 && <p className="text-muted-foreground">{empty}</p>}
      <ul>
        {rows.map((row) => (
          <li key={row.text} className="flex justify-between gap-3 border-b border-border/50 py-1">
            <span>{row.text}</span>
            <span className="shrink-0 text-muted-foreground">{people(row.people)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function people(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}
