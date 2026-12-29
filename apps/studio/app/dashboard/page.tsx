"use client";

import { SignInButton, useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import OverviewTab from "./overview";
import PeopleTab from "./people";
import SettingsTab from "./settings";
import UsageTab from "./usage";
import { useLoad, Waiting, type TabKey } from "./parts";

const TABS: [TabKey, string][] = [["overview", "Overview"], ["usage", "Usage"], ["people", "People"], ["settings", "Settings"]];
const tabIn = (search: string): TabKey => TABS.find(([key]) => key === new URLSearchParams(search).get("tab"))?.[0] ?? "overview";

export default function DashboardPage() {
  const { isLoaded, isSignedIn } = useAuth();
  return (
    <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pb-16 pt-8 [--bar:#6b95ad] md:px-10 [[data-theme=dark]_&]:[--bar:#7f9fc4]">
      <h1 className="font-display text-4xl font-bold tracking-tight text-foreground">Dashboard</h1>
      {!isLoaded ? <div className="mt-6"><Waiting /></div> : isSignedIn ? <Dashboard /> : (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground">Sign in with an admin account to see this page.</p>
          <SignInButton mode="modal"><Button size="lg">Sign in</Button></SignInButton>
        </div>
      )}
    </main>
  );
}

function Dashboard() {
  const { data, error, reload } = useLoad<{ isAdmin: boolean }>("/api/admin-status");
  if (!data) return <div className="mt-6"><Waiting error={error} reload={reload} /></div>;
  if (!data.isAdmin) return <p className="mt-4 text-muted-foreground">This page is for admins. Ask an admin if you need to see it.</p>;
  return <Tabs />;
}

function Tabs() {
  const [tab, setTab] = useState<TabKey>(() => tabIn(window.location.search));
  const [target, setTarget] = useState(() => window.location.hash.slice(1));

  useEffect(() => {
    const back = () => { setTab(tabIn(window.location.search)); setTarget(window.location.hash.slice(1)); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  // The cards above a section fill up after it is shown, which pushes it down.
  // Keep it in view until they have, or until the reader takes over.
  useEffect(() => {
    if (!target) return;
    const keep = new ResizeObserver(() => document.getElementById(target)?.scrollIntoView());
    keep.observe(document.body);
    const stop = () => keep.disconnect();
    const timer = setTimeout(stop, 5000);
    const moves = ["wheel", "touchstart", "keydown", "pointerdown"];
    moves.forEach((m) => window.addEventListener(m, stop, { passive: true }));
    return () => { stop(); clearTimeout(timer); moves.forEach((m) => window.removeEventListener(m, stop)); };
  }, [tab, target]);

  /** "?tab=people#latex", or "#system" for a section of this page. */
  const go = useCallback((href: string) => {
    const url = new URL(href, window.location.href);
    window.history.pushState(null, "", url);
    setTab(tabIn(url.search));
    setTarget(url.hash.slice(1));
    document.getElementById(url.hash.slice(1))?.scrollIntoView();
  }, []);

  return (
    <>
      <Online />
      <nav aria-label="Dashboard" className="mt-5 flex gap-6 overflow-x-auto border-b border-border">
        {TABS.map(([key, label]) => (
          <a key={key} href={`?tab=${key}`} aria-current={tab === key ? "page" : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(`?tab=${key}`); }}
            className={`-mb-px flex min-h-11 items-center border-b-2 font-semibold ${tab === key ? "border-[var(--accent)] text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {label}
          </a>
        ))}
      </nav>
      <div className="mt-6 space-y-6">
        {tab === "overview" ? <OverviewTab go={go} /> : tab === "usage" ? <UsageTab /> : tab === "people" ? <PeopleTab /> : <SettingsTab />}
      </div>
    </>
  );
}

/** Who is here now, checked twice a minute while the page is on the screen. */
function Online() {
  const { data, reload } = useLoad<{ liveUsers: { user_id: string; name: string }[] }>("/api/analytics-data?live=1");
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 30_000);
    return () => clearInterval(timer);
  }, [reload]);
  const people = data?.liveUsers ?? [];
  if (!data) return <p className="mt-1 min-h-6" />;
  if (!people.length) return <p className="mt-1 min-h-6 text-muted-foreground">Nobody is online right now</p>;
  return (
    <details className="mt-1 text-muted-foreground">
      <summary className="min-h-6 cursor-pointer">{people.length} {people.length === 1 ? "person" : "people"} online now</summary>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-foreground">{people.map((p) => <li key={p.user_id}>{p.name || "No name"}</li>)}</ul>
    </details>
  );
}
