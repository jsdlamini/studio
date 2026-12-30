"use client";

// Pieces that every page of the dashboard uses.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@wiserfiles/ui/dialog";
import { cn } from "@wiserfiles/shared/utils";

export type TabKey = "overview" | "usage" | "people" | "settings";

/** Loads from one of our addresses. While it loads again, the last answer stays. */
export function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const [loaded, setLoaded] = useState("");
  useEffect(() => {
    let left = false;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error);
        if (left) return;
        setData(body as T);
        setError("");
      })
      .catch((e) => { if (!left) setError((e instanceof Error && e.message) || "This could not be loaded."); })
      .finally(() => { if (!left) setLoaded(url); });
    return () => { left = true; };
  }, [url, again]);
  const reload = useCallback(() => setAgain((n) => n + 1), []);
  return { data, error, reload, loading: loaded !== url };
}

export function Card({ id, title, note, actions, children }: { id?: string; title: string; note?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-24 rounded-2xl border border-border bg-card p-5 md:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-bold text-foreground">{title}</h2>
          {note ? <p className="mt-0.5 max-w-[65ch] text-sm text-muted-foreground">{note}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** What stands in a card until there is something to show. */
export function Waiting({ error, reload, empty }: { error?: string; reload?: () => void; empty?: string }) {
  if (error) {
    return (
      <p role="alert" className="text-sm text-[var(--danger)]">
        {error}{" "}
        {reload ? <button type="button" onClick={reload} className="font-semibold underline underline-offset-4">Try again</button> : null}
      </p>
    );
  }
  return <p className="text-sm text-muted-foreground">{empty ?? "Loading…"}</p>;
}

export const field = "h-10 rounded-lg border border-border bg-card px-3 text-sm text-foreground";
export const linkButton = "text-left font-semibold text-foreground underline decoration-[var(--line-strong)] underline-offset-4 hover:decoration-current";

/** `wide`: columns that a phone leaves out. With three columns or more, a phone
 *  shows each row as a small list with the column names beside the values,
 *  unless `narrow` says that the columns fit as they are. */
export function Table({ head, wide = [], narrow = false, children }: { head: string[]; wide?: string[]; narrow?: boolean; children: ReactNode }) {
  const names = Object.fromEntries(head.map((h, i) => [`--c${i + 1}`, JSON.stringify(h)])) as CSSProperties;
  return (
    <div className="overflow-x-auto">
      <table style={names} className={cn("w-full text-left text-sm", head.length > 2 && !narrow && "dash-rows")}>
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            {head.map((h) => <th key={h} scope="col" className={cn("py-2 pr-4 align-bottom font-semibold md:whitespace-nowrap", wide.includes(h) && "max-md:hidden")}>{h}</th>)}
          </tr>
        </thead>
        <tbody className="[&_td]:py-2.5 [&_td]:pr-4 [&>tr:not(:last-child)]:border-b [&>tr]:border-border">{children}</tbody>
      </table>
    </div>
  );
}

export function Choice<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg border border-border p-0.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={cn("min-h-9 rounded-md px-3 text-sm font-semibold", v === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary")}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
/** "11 Jan" from "2027-01-11". */
export const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const EVENTS: Record<string, string> = {
  pageview: "Opened a page", compile: "Made a PDF", "compile-failed": "PDF failed", "run-code": "Ran code", "learn-solve": "Solved an exercise in Learn",
  "challenge-submit": "Handed in a challenge", "ai-write": "Used AI writing", "ai-review": "Asked for an AI review", "figure-generate": "Made a figure",
  "csv-to-table": "Turned a CSV into a table", "citation-import": "Added a reference", "citation-suggested": "Took a suggested reference", "project-create": "Started a project", "project-open": "Opened a project",
  export: "Exported a project", "github-push": "Sent to GitHub", "github-import": "Brought in from GitHub", "invite-send": "Invited someone",
  "contest-join": "Joined a contest", "contest-create": "Started a contest",
};
export const eventName = (event: string) => EVENTS[event] ?? event;

/** Bars of one colour, with a number for whichever bar is pointed at. */
export function Bars({ label, unit, bars, height = 180 }: { label: string; unit: string; bars: { key: string; name: string; tick?: string; count: number; more?: string }[]; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(...bars.map((b) => b.count), 1);
  const shown = at === null ? null : bars[at];
  return (
    <figure aria-label={label}>
      <div className="relative" onPointerLeave={() => setAt(null)}>
        <div aria-hidden className="flex justify-between border-b border-dashed border-border pb-1 text-xs text-muted-foreground">
          <span className="tabular-nums">{most.toLocaleString("en-GB")}</span>
        </div>
        <div className="flex items-end border-b border-[var(--line-strong)]" style={{ height }}>
          {bars.map((b, i) => (
            <div key={b.key} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} className="flex h-full min-w-0 flex-1 items-end justify-center px-px">
              <div className={cn("w-full max-w-6 rounded-t", at === i ? "bg-[var(--accent)]" : "bg-[var(--bar)]")} style={{ height: b.count ? `max(2px, ${(100 * b.count) / most}%)` : 0 }} />
            </div>
          ))}
        </div>
        {shown ? (
          <div role="status" className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-border bg-popover px-3 py-2 text-sm text-foreground shadow-[var(--shadow-float)]"
            style={{ left: `${(100 * (at! + 0.5)) / bars.length}%`, transform: `translateX(-${(100 * (at! + 0.5)) / bars.length}%)` }}>
            <strong className="tabular-nums">{shown.count.toLocaleString("en-GB")}</strong> {unit}
            <span className="block text-xs text-muted-foreground">{shown.name}{shown.more ? `, ${shown.more}` : ""}</span>
          </div>
        ) : null}
      </div>
      <div aria-hidden className="mt-1.5 flex text-xs text-muted-foreground">
        {bars.map((b) => <span key={b.key} className="relative h-4 min-w-0 flex-1">{b.tick ? <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{b.tick}</span> : null}</span>)}
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>{bars.map((b) => <tr key={b.key}><th scope="row">{b.name}</th><td>{b.count} {unit}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

/** Names with a bar for how many. */
export function Ranked({ rows, onPick }: { rows: { key: string; name: string; count: number }[]; onPick?: (key: string) => void }) {
  const most = Math.max(...rows.map((r) => r.count), 1);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="flex justify-between gap-4">
            {onPick ? <button type="button" onClick={() => onPick(r.key)} className={cn(linkButton, "truncate")}>{r.name}</button> : <span className="truncate text-foreground">{r.name}</span>}
            <span className="tabular-nums text-muted-foreground">{r.count.toLocaleString("en-GB")}</span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-secondary"><div className="h-full rounded-full bg-[var(--bar)]" style={{ width: `${(100 * r.count) / most}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

type PersonData = {
  metrics: {
    country: string | null; city: string | null; pageviews: number; totalEvents: number; firstSeen: string | null; lastSeen: string | null;
    recent: { event: string; path: string | null; detail: string | null; created_at: string }[];
  };
};

/** One person's activity, over the page. */
export function PersonDialog({ person, onClose }: { person: { id: string; name: string } | null; onClose: () => void }) {
  return (
    <Dialog open={person !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto p-6 sm:max-w-2xl">
        <DialogTitle className="pr-8 font-display text-xl font-bold leading-tight">{person?.name}</DialogTitle>
        <DialogDescription className="sr-only">What this person has done in the Studio</DialogDescription>
        {person ? <PersonBody id={person.id} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PersonBody({ id }: { id: string }) {
  const { data, error, reload } = useLoad<PersonData>(`/api/admin-user-metrics?userId=${encodeURIComponent(id)}`);
  if (!data) return <Waiting error={error} reload={reload} />;
  const m = data.metrics;
  const facts = [
    ["Pages opened", m.pageviews.toLocaleString("en-GB")], ["Other actions", (m.totalEvents - m.pageviews).toLocaleString("en-GB")],
    ["First seen", when(m.firstSeen)], ["Last seen", when(m.lastSeen)], ["Last place", [m.city, m.country].filter(Boolean).join(", ") || "Not known"],
  ];
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        {facts.map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
      </dl>
      <h3 className="mt-2 font-semibold">Latest activity</h3>
      {m.recent.length ? (
        <ul className="divide-y divide-border">
          {m.recent.map((r, i) => (
            <li key={i} className="flex justify-between gap-4 py-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">{eventName(r.event)}{r.detail || r.path ? <span className="text-muted-foreground"> {r.detail || r.path}</span> : null}</span>
              <span className="shrink-0 text-muted-foreground">{when(r.created_at)}</span>
            </li>
          ))}
        </ul>
      ) : <Waiting empty="Nothing recorded yet." />}
    </>
  );
}
