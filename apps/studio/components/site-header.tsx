"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import AccountControls from "./account-controls";
import NavMenu from "./nav-menu";
import { ThemeToggle } from "@wiserfiles/ui";

// The global site header for the Research Studio app, auto-hidden on the
// Research Studio route so the editor gets maximum vertical space.
export default function SiteHeader({ userId }: { userId: string | null }) {
  const pathname = usePathname();
  const [isAdmin, setIsAdmin] = useState(false);
  const [contests, setContests] = useState(true);

  useEffect(() => {
    if (!userId) {
      setIsAdmin(false);
      return;
    }
    let cancelled = false;
    fetch("/api/admin-status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setIsAdmin(Boolean(d?.isAdmin)); })
      .catch(() => { if (!cancelled) setIsAdmin(false); });
    // An admin can hide Contests from a role, here as on the front page.
    fetch("/api/studio-buttons")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setContests(d?.buttons?.contests ?? true); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [userId]);

  if (pathname === "/" || pathname.startsWith("/research-studio") || /^\/course\/\d+\/assignment\//.test(pathname)) return null;

  return (
    <header className="sticky top-0 z-50 border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="mx-auto flex h-16 w-full max-w-[1240px] items-center gap-2 px-4 min-[861px]:gap-8 min-[861px]:px-10">
        <Link href="/?view=projects" className="flex shrink-0 items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="" width={36} height={36} className="h-9 w-9" />
          <span className="font-display text-lg font-semibold tracking-tight text-[var(--headline)]">
            Studio
          </span>
        </Link>

        <NavMenu className="flex items-center gap-1" label="Primary">
          <Link href="/?view=learn" className="nav-link">Learn</Link>
          <Link href="/?view=projects#courses" className="nav-link">Courses</Link>
          <Link href="/?view=projects#projects" className="nav-link">Projects</Link>
          {contests ? <Link href="/contests" className="nav-link" aria-current={pathname === "/contests" ? "page" : undefined}>Contests</Link> : null}
          {userId ? <Link href="/stamps" className="nav-link" aria-current={pathname === "/stamps" ? "page" : undefined}>Stamps</Link> : null}
          {isAdmin ? <Link href="/dashboard" className="nav-link" aria-current={pathname === "/dashboard" ? "page" : undefined}>Dashboard</Link> : null}
        </NavMenu>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ThemeToggle />
          <AccountControls />
        </div>
      </div>
    </header>
  );
}
