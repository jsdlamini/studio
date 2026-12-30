import type { Metadata } from "next";
import Link from "next/link";
import { Button, buttonVariants } from "@wiserfiles/ui/button";
import { emailsByToken } from "@/lib/reminders";

export const dynamic = "force-dynamic";
// The address holds the reader's own secret, so it is never passed on.
export const metadata: Metadata = { title: "Course emails", robots: { index: false }, referrer: "no-referrer" };

/** Where "Stop these emails" in an email leads. Works without signing in. */
export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const raw = (await searchParams).token;
  const token = typeof raw === "string" ? raw : "";
  const on = await emailsByToken(token);
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col items-start gap-4 px-4 py-16">
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-bold">
        {on === null ? "This link doesn’t work" : on ? "Stop emails about your courses?" : "Course emails are off"}
      </h1>
      <p className="text-base">
        {on === null
          ? "It may be cut off. Open it again from the email, or change your emails on a course page in Studio."
          : on
            ? "You will no longer get deadline reminders and notices by email, from any of your courses. You can still read them in Studio."
            : "You won’t get deadline reminders or notices by email. Check your course pages in Studio so you don’t miss a deadline."}
      </p>
      {on === null ? <Link href="/" className={buttonVariants({ size: "lg" })}>Open Studio</Link> : (
        <form method="post" action={`/api/reminders/stop?token=${encodeURIComponent(token)}`}>
          <input type="hidden" name="emails" value={on ? "off" : "on"} />
          <Button type="submit" size="lg">{on ? "Stop the emails" : "Turn them back on"}</Button>
        </form>
      )}
    </main>
  );
}
