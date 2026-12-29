"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FooterShareLink } from "@wiserfiles/ui";
import { BirdCredit } from "@/components/drawings";

// Footer. Hidden on workspace routes
// (editor, dashboard) where a compact app bar is the right chrome.
export default function SiteFooter() {
  const pathname = usePathname();
  if (pathname === "/" || pathname.startsWith("/research-studio") || pathname.startsWith("/dashboard") || /^\/course\/\d+\/assignment\//.test(pathname)) {
    return null;
  }

  return (
    <footer className="mt-12 border-t border-border bg-[var(--surface)]">
      <div className="mx-auto flex w-full max-w-[1240px] flex-wrap items-baseline justify-between gap-x-10 gap-y-4 px-4 py-8 text-sm text-muted-foreground md:px-10">
        <p>
          <span className="font-display text-lg font-semibold text-foreground">Studio</span> by{" "}
          <a href="https://spanway.si" className="footer-link">Spanway</a>
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Link href="/?view=projects" className="footer-link">Home</Link>
          <Link href="/history" className="footer-link">Activity history</Link>
          <FooterShareLink />
        </div>
        <BirdCredit className="w-full text-xs [&_a]:underline" />
      </div>
    </footer>
  );
}
