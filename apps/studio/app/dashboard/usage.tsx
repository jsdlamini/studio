"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@wiserfiles/ui/dialog";
import type { Activity, UsageReport } from "@/lib/admin-analytics";
import { Bars, Card, Choice, dayName, eventName, field, linkButton, PersonDialog, Ranked, Table, useLoad, Waiting, when } from "./parts";

type Feedback = { id: number; email: string; kind: string; rating: number | null; reason: string; message: string; createdAt: string };
const hourName = (h: number) => `${String(h).padStart(2, "0")}:00`;
const host = (url: string) => { try { return new URL(url).hostname; } catch { return url; } };
const who = (e: Activity) => e.name || (e.user_id && e.user_id !== "guest" ? "Someone who has left" : "Not signed in");

export default function UsageTab() {
  const [days, setDays] = useState(15);
  const [country, setCountry] = useState<string | null>(null);
  const { data, error, reload, loading } = useLoad<UsageReport>(`/api/analytics-data?days=${days}`);
  if (!data) return <Waiting error={error} reload={reload} />;

  const change = data.earlierPageviews ? Math.round((100 * (data.totalPageviews - data.earlierPageviews)) / data.earlierPageviews) : null;
  const numbers = [
    { name: "Visitors", value: data.uniqueVisitors, note: `${data.returningVisitors.toLocaleString("en-GB")} came back on another day` },
    { name: "Pages opened", value: data.totalPageviews, note: change === null ? "Nothing to compare with yet" : change === 0 ? `The same as the ${data.days} days before` : `${Math.abs(change)}% ${change > 0 ? "more" : "fewer"} than the ${data.days} days before` },
    { name: "Actions", value: data.events.reduce((n, e) => n + e.count, 0), note: "PDFs, code runs, AI help and more" },
  ];
  const gap = Math.ceil(data.daily.length / 5);
  const hours = new Map(data.hourly.map((h) => [h.hour, h.count]));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Choice label="Days to show" options={[[15, "15 days"], [30, "30 days"], [90, "90 days"]]} value={days} onChange={setDays} />
        <a href={`/api/analytics-data?format=csv&days=${days}`} download className={`text-sm ${linkButton}`}>Download as a spreadsheet</a>
      </div>
      {error ? <Waiting error={error} reload={reload} /> : null}

      <div aria-busy={loading} className={`space-y-6 ${loading ? "opacity-60" : ""}`}>
        <dl className="grid gap-6 border-y border-border py-6 sm:grid-cols-3">
          {numbers.map((x) => (
            <div key={x.name} className="flex flex-col">
              <dt className="text-sm text-muted-foreground">{x.name}</dt>
              <dd className="font-display text-4xl font-bold text-foreground">{x.value.toLocaleString("en-GB")}</dd>
              <dd className="text-sm text-muted-foreground">{x.note}</dd>
            </div>
          ))}
        </dl>

        <Card title="Each day" note={`Pages opened in the last ${data.days} days`}>
          <Bars label={`Pages opened on each of the last ${data.days} days`} unit="pages" bars={data.daily.map((d, i) => ({
            key: d.date, name: dayName(d.date), count: d.count, more: `${d.visitors} ${d.visitors === 1 ? "visitor" : "visitors"}`,
            tick: i % gap === Math.floor(gap / 2) ? dayName(d.date) : undefined,
          }))} />
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Pages">{data.pages.length ? <Ranked rows={data.pages.map((p) => ({ key: p.page, name: p.page, count: p.count }))} /> : <Waiting empty="No pages opened yet." />}</Card>
          <Card title="What people did">{data.events.length ? <Ranked rows={data.events.slice(0, 8).map((e) => ({ key: e.event, name: eventName(e.event), count: e.count }))} /> : <Waiting empty="Nothing recorded yet." />}</Card>
          <Card title="Time of day" note="Pages opened in each hour, in Eswatini time">
            <Bars label="Pages opened in each hour of the day" unit="pages" height={130} bars={Array.from({ length: 24 }, (_, h) => ({ key: String(h), name: hourName(h), count: hours.get(h) ?? 0, tick: h % 6 === 0 ? hourName(h) : undefined }))} />
          </Card>
          <Card title="Coming back" note="Visitors who returned the week after">
            {data.retention.length ? (
              <Table head={["Week of", "Visitors", "Came back"]}>
                {data.retention.map((r) => (
                  <tr key={r.week} className="tabular-nums">
                    <td>{dayName(r.week)}</td><td>{r.visitors}</td>
                    <td>{r.returned} ({Math.round((100 * r.returned) / r.visitors)}%){r.soFar ? <span className="text-muted-foreground"> so far</span> : null}</td>
                  </tr>
                ))}
              </Table>
            ) : <Waiting empty="This needs one full week of visits." />}
          </Card>
          <Card title="Countries" note="Visitors from each. Choose one to see what they did.">{data.countries.length ? <Ranked rows={data.countries.map((c) => ({ key: c.country, name: c.country, count: c.count }))} onPick={setCountry} /> : <Waiting empty="No places recorded yet." />}</Card>
          <Card title="Where they came from" note="Websites with a link to the Studio">{data.referrers.length ? <Ranked rows={data.referrers.map((r) => ({ key: r.referrer, name: host(r.referrer), count: r.count }))} /> : <Waiting empty="Nobody has followed a link here yet." />}</Card>
        </div>
      </div>

      <ActivityLog recent={data.recentEvents} />
      <FeedbackList />

      <Dialog open={country !== null} onOpenChange={(open) => { if (!open) setCountry(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto p-6 sm:max-w-4xl">
          <DialogTitle className="pr-8 font-display text-xl font-bold">Activity from {country}</DialogTitle>
          <DialogDescription>The latest 300 actions in the last {days} days</DialogDescription>
          {country ? <CountryActivity country={country} days={days} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CountryActivity({ country, days }: { country: string; days: number }) {
  const { data, error, reload } = useLoad<{ events: Activity[] }>(`/api/analytics-data?country=${encodeURIComponent(country)}&days=${days}`);
  return data ? <ActivityTable events={data.events} /> : <Waiting error={error} reload={reload} />;
}

function ActivityTable({ events, onPerson }: { events: Activity[]; onPerson?: (p: { id: string; name: string }) => void }) {
  if (!events.length) return <Waiting empty="Nothing found." />;
  return (
    <Table head={["Who", "What", "Where", "When"]}>
      {events.map((e, i) => (
        <tr key={`${e.created_at}-${i}`}>
          <td className="min-w-40">{onPerson && e.user_id && e.user_id !== "guest" ? <button type="button" className={linkButton} onClick={() => onPerson({ id: e.user_id!, name: who(e) })}>{who(e)}</button> : who(e)}</td>
          <td className="min-w-52 [overflow-wrap:anywhere]">{eventName(e.event)}{e.detail || e.path ? <span className="text-muted-foreground"> {e.detail || e.path}</span> : null}{e.duration_ms != null ? <span className="text-muted-foreground"> in {(e.duration_ms / 1000).toFixed(1)} s</span> : null}</td>
          <td>{e.country || "Not known"}</td>
          <td className="whitespace-nowrap text-muted-foreground">{when(e.created_at)}</td>
        </tr>
      ))}
    </Table>
  );
}

function ActivityLog({ recent }: { recent: Activity[] }) {
  const [day, setDay] = useState("");
  const [search, setSearch] = useState("");
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null);
  return (
    <Card title="Activity log" note={day ? "Up to 300 actions on this day" : "The latest 50 actions. Choose a day to see more."} actions={
      <div className="flex flex-wrap gap-2">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, action or place" aria-label="Search the activity log" className={field} />
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} aria-label="Day" className={field} />
        {day ? <button type="button" onClick={() => setDay("")} className={`px-2 text-sm ${linkButton}`}>Latest</button> : null}
      </div>
    }>
      {day ? <DayActivity key={day} day={day} search={search} onPerson={setPerson} /> : <Found events={recent} search={search} onPerson={setPerson} />}
      <PersonDialog person={person} onClose={() => setPerson(null)} />
    </Card>
  );
}

type ListProps = { search: string; onPerson: (p: { id: string; name: string }) => void };
function DayActivity({ day, ...rest }: ListProps & { day: string }) {
  const { data, error, reload } = useLoad<{ events: Activity[]; summary: { event: string; count: number }[] }>(`/api/analytics-data?day=${day}`);
  if (!data) return <Waiting error={error} reload={reload} />;
  return (
    <>
      {data.summary.length ? <p className="mb-3 text-sm text-muted-foreground">{data.summary.map((s) => `${eventName(s.event)}: ${s.count}`).join(" · ")}</p> : null}
      <Found events={data.events} {...rest} />
    </>
  );
}

function Found({ events, search, onPerson }: ListProps & { events: Activity[] }) {
  const [all, setAll] = useState(false);
  const q = search.trim().toLowerCase();
  const found = q ? events.filter((e) => [who(e), eventName(e.event), e.detail, e.path, e.country].join(" ").toLowerCase().includes(q)) : events;
  return (
    <>
      <ActivityTable onPerson={onPerson} events={all ? found : found.slice(0, 12)} />
      {found.length > 12 ? <button type="button" onClick={() => setAll(!all)} className={`mt-3 text-sm ${linkButton}`}>{all ? "Show fewer" : `Show all ${found.length}`}</button> : null}
    </>
  );
}

function FeedbackList() {
  const { data, error, reload } = useLoad<{ feedback: Feedback[] }>("/api/feedback");
  const [all, setAll] = useState(false);
  const list = data?.feedback ?? [];
  return (
    <Card id="feedback" title="Feedback" note="Ratings and comments people sent from the Studio">
      {!data || !list.length ? <Waiting error={error} reload={reload} empty={data ? "No feedback yet." : undefined} /> : (
        <ul className="divide-y divide-border">
          {(all ? list : list.slice(0, 5)).map((f) => (
            <li key={f.id} className="py-3 first:pt-0">
              <p className="text-sm text-muted-foreground">
                {f.rating != null ? <strong className="text-foreground">{f.rating} out of 5 · </strong> : null}
                {f.kind === "compile-failed" ? "After a PDF failed · " : ""}{f.email || "Not signed in"} · {when(f.createdAt)}
              </p>
              {f.reason ? <p className="mt-1 text-foreground">{f.reason}</p> : null}
              {f.message ? <p className="mt-1 max-w-[70ch] whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{f.message}</p> : null}
            </li>
          ))}
        </ul>
      )}
      {list.length > 5 ? <button type="button" onClick={() => setAll(!all)} className={`mt-3 text-sm ${linkButton}`}>{all ? "Show fewer" : `Show all ${list.length}`}</button> : null}
    </Card>
  );
}
