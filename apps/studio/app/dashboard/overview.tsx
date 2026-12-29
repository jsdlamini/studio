"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronRight, Circle } from "lucide-react";
import { describeState } from "@/lib/course-period";
import type { Attention, Overview, OverviewCourse, SystemCheck } from "@/lib/admin-overview";
import { Card, linkButton, Table, useLoad, Waiting } from "./parts";

type Data = Overview & { checks: SystemCheck[]; attention: Attention[] };

const waitingFor = (c: OverviewCourse) => (c.state === "closed" ? 0 : c.joinRequests + c.groupRequests + c.questions);

export default function OverviewTab({ go }: { go: (href: string) => void }) {
  const { data, error, reload } = useLoad<Data>("/api/admin-overview");
  const [closed, setClosed] = useState(false);
  const [all, setAll] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    return () => clearInterval(timer);
  }, [reload]);

  if (!data) return <Waiting error={error} reload={reload} />;
  const n = data.numbers;
  const tries = n.pdfs + n.pdfsFailed;
  const numbers = [
    { name: "People active this week", value: n.activePeople, note: `${n.activeBefore.toLocaleString("en-GB")} the week before` },
    { name: "Students in open courses", value: n.students, note: `In ${n.openCourses} ${n.openCourses === 1 ? "course" : "courses"}` },
    { name: "PDFs made this week", value: n.pdfs, note: tries ? `${Math.round((100 * n.pdfs) / tries)}% of ${tries.toLocaleString("en-GB")} tries worked` : "No tries yet" },
  ];
  const shut = data.courses.filter((c) => c.state === "closed").length;
  const courses = data.courses.filter((c) => closed || c.state !== "closed");
  const items = all ? data.attention : data.attention.slice(0, 6);

  return (
    <>
      {error ? <Waiting error={`${error} These numbers may be out of date.`} reload={reload} /> : null}
      <Card title="Needs attention">
        {data.attention.length ? (
          <ul className="-mx-3 divide-y divide-border">
            {items.map((i) => (
              <li key={i.key}>
                <a href={i.href} onClick={(e) => { if (!i.href.startsWith("/")) { e.preventDefault(); go(i.href); } }}
                  className="flex min-h-14 items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-secondary">
                  {i.urgent ? <AlertTriangle aria-hidden className="size-5 shrink-0 text-[var(--danger)]" /> : null}
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-foreground">{i.text}</span>
                    <span className="block text-sm text-muted-foreground">{i.detail}</span>
                  </span>
                  <ChevronRight aria-hidden className="size-5 shrink-0 text-muted-foreground" />
                </a>
              </li>
            ))}
          </ul>
        ) : <Waiting empty="Nothing is waiting for anyone." />}
        {data.attention.length > 6 ? <button type="button" onClick={() => setAll(!all)} className={`mt-3 text-sm ${linkButton}`}>{all ? "Show fewer" : `Show all ${data.attention.length}`}</button> : null}
      </Card>

      <dl className="grid gap-6 border-y border-border py-6 sm:grid-cols-3">
        {numbers.map((x) => (
          <div key={x.name} className="flex flex-col">
            <dt className="text-sm text-muted-foreground">{x.name}</dt>
            <dd className="font-display text-4xl font-bold text-foreground">{x.value.toLocaleString("en-GB")}</dd>
            <dd className="text-sm text-muted-foreground">{x.note}</dd>
          </div>
        ))}
      </dl>

      <Card title="Courses" actions={shut ? <button type="button" onClick={() => setClosed(!closed)} className={`text-sm ${linkButton}`}>{closed ? "Hide closed courses" : `Show ${shut} closed`}</button> : null}>
        {courses.length ? (
          <Table head={["Course", "Lecturer", "Students", "Active this week", "Waiting", "Dates"]} wide={["Lecturer", "Dates"]}>
            {courses.map((c) => (
              <tr key={c.id}>
                <td className="min-w-32 md:min-w-48">
                  <Link href={`/course/${c.id}`} className={linkButton}>{c.code}</Link>
                  <span className="block text-muted-foreground">{c.title}{c.period ? `, ${c.period}` : ""}</span>
                  <span className="block text-muted-foreground md:hidden">{c.lecturer ? `${c.lecturer}. ` : ""}{describeState(c)}</span>
                </td>
                <td className="max-md:hidden">{c.lecturer || "Not known"}</td>
                <td className="tabular-nums">{c.students}</td>
                <td className="tabular-nums">{c.students ? <>{c.activeStudents}<span className="max-md:hidden"> ({Math.round((100 * c.activeStudents) / c.students)}%)</span></> : "—"}</td>
                <td className="tabular-nums">{waitingFor(c) ? <strong>{waitingFor(c)}</strong> : "—"}</td>
                <td className="whitespace-nowrap text-muted-foreground max-md:hidden">{describeState(c)}</td>
              </tr>
            ))}
          </Table>
        ) : <Waiting empty="No course is open." />}
      </Card>

      <Card id="system" title="System" note="“Set up” means the key is there. Only a real email or AI request shows that it works.">
        <ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          {data.checks.map((c) => (
            <li key={c.name} className="flex gap-2.5">
              {c.ok ? <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-[var(--success)]" /> : c.ok === null ? <Circle aria-hidden className="mt-0.5 size-5 shrink-0 text-muted-foreground" /> : <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0 text-[var(--danger)]" />}
              <span><span className="block font-semibold text-foreground">{c.name}</span><span className="text-sm text-muted-foreground">{c.detail}</span></span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
