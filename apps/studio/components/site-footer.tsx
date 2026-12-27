"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FooterShareLink } from "@wiserfiles/ui";

// Marketing footer for the Research Studio app. Hidden on workspace routes
// (Research Studio, dashboard) where a compact app bar is the right chrome.
export default function SiteFooter() {
  const pathname = usePathname();
  if (pathname === "/" || pathname.startsWith("/research-studio") || pathname.startsWith("/dashboard")) {
    return null;
  }

  return (
    <footer className="glass-3d mt-8">
      <div className="mx-auto grid w-full max-w-7xl gap-8 px-6 py-10 md:grid-cols-3 md:px-10">
        <div className="space-y-3">
          <p className="font-display text-2xl font-semibold tracking-tight text-slate-950">
            WiserFiles
          </p>
          <p className="text-sm text-slate-600">
            by <span className="font-semibold text-slate-800">Ideal Software Solutions</span>
          </p>
          <p className="max-w-sm text-sm text-slate-600">
            Write, compile, and collaborate on LaTeX, Python, and C++ projects.
          </p>
        </div>

        <div>
          <p className="type-eyebrow text-slate-500">Product</p>
          <div className="mt-3 flex flex-col gap-2 text-sm text-slate-700">
            <Link href="/research-studio" className="footer-link">Research Studio</Link>
            <Link href="/history" className="footer-link">Activity history</Link>
            <FooterShareLink />
          </div>
        </div>

        <div className="space-y-3">
          <p className="type-eyebrow text-slate-500">Research Studio</p>
          <p className="text-sm text-slate-600">
            A live-preview LaTeX, Python, and C++ editor with courses, groups, and version history.
          </p>
        </div>
      </div>
    </footer>
  );
}
