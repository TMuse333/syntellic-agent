"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/** One visit, with every word and time already written out by the server. */
export interface VisitTableRow {
  visit: string;
  when: string;
  who: string;
  from: string;
  browsed: string;
  time: string;
  /** "4 of 6", or null without the site's questions. */
  answered: string | null;
  added: number;
  ended: string;
  hits: { at: string; what: string }[];
  parts: { title: string; opened: string; lines: { questionId: string; text: string; kind: string; status: string; seconds: number }[] }[];
  asked: string[];
  steps: string[];
  /** The record as stored. */
  json: string;
}

export function VisitsTable({ rows }: { rows: VisitTableRow[] }) {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          <TableHead>Visitor</TableHead>
          <TableHead>From</TableHead>
          <TableHead>Browsed</TableHead>
          <TableHead>Time</TableHead>
          <TableHead>Object</TableHead>
          <TableHead>Ended</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const isOpen = open === row.visit;
          return (
            <Fragment key={row.visit}>
              <TableRow>
                <TableCell>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : row.visit)}
                  >
                    {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    {row.when}
                  </button>
                </TableCell>
                <TableCell>{row.who}</TableCell>
                <TableCell>{row.from}</TableCell>
                <TableCell className="max-w-xs truncate" title={row.browsed}>{row.browsed}</TableCell>
                <TableCell className="tabular-nums">{row.time}</TableCell>
                <TableCell className="tabular-nums">
                  {row.answered ?? "no questions yet"}
                  {row.answered && row.added > 0 && <span className="text-muted-foreground"> (+{row.added})</span>}
                </TableCell>
                <TableCell>{row.ended}</TableCell>
              </TableRow>
              {isOpen && (
                <TableRow>
                  <TableCell colSpan={7} className="bg-muted/30 whitespace-normal">
                    <VisitDetails row={row} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

function VisitDetails({ row }: { row: VisitTableRow }) {
  return (
    <div className="grid gap-6 p-3 lg:grid-cols-2">
      <section>
        <h3 className="mb-2 font-medium">Every hit</h3>
        <ol className="space-y-1">
          {row.hits.map((hit, i) => (
            <li key={i} className="flex gap-3">
              <span className="shrink-0 text-muted-foreground tabular-nums">{hit.at}</span>
              <span className="break-words">{hit.what}</span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3 className="mb-2 font-medium">Their object after this visit</h3>
        {row.answered === null && <p className="text-muted-foreground">The site&apos;s questions aren&apos;t here yet, so there is nothing to tick off.</p>}
        {row.parts.map((part) => (
          <div key={part.title} className="mb-3">
            <p>
              {part.title} <span className="text-muted-foreground">· {part.opened}</span>
            </p>
            {part.lines.length === 0 && <p className="text-muted-foreground">No questions of its own.</p>}
            <ul>
              {part.lines.map((line) => (
                <li key={line.questionId} className="flex justify-between gap-3 border-b border-border/50 py-1">
                  <span>
                    {line.text} <span className="text-muted-foreground">({line.kind})</span>
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {line.status}
                    {line.seconds > 0 && `, ${line.seconds} s`}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {row.asked.length > 0 && <p>Asked, not on the list: {row.asked.join(" · ")}</p>}
        {row.steps.length > 0 && <p>Steps taken: {row.steps.join(" · ")}</p>}
      </section>

      <section className="min-w-0 lg:col-span-2">
        <h3 className="mb-2 font-medium">The record as stored</h3>
        <pre className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs">{row.json}</pre>
      </section>
    </div>
  );
}
