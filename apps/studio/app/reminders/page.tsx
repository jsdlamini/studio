import type { Metadata } from "next";
import Link from "next/link";
import { Button, buttonVariants } from "@wiserfiles/ui/button";
import { emailKind, emailsByToken } from "@/lib/reminders";

export const dynamic = "force-dynamic";
// The address holds the reader's own secret, so it is never passed on.
export const metadata: Metadata = { title: "Your emails", robots: { index: false }, referrer: "no-referrer" };

/** Where "Stop these emails" in an email leads. Works without signing in. */
export default async function RemindersPage({ searchParams }: { searchParams: Promise<{ token?: string | string[]; about?: string | string[] }> }) {
  const { token: raw, about } = await searchParams;
  const kind = emailKind(about);
  const comments = kind === "comments";
  const token = typeof raw === "string" ? raw : "";
  const on = await emailsByToken(token, kind);
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col items-start gap-4 px-4 py-16">
      <h1 className="font-[family-name:var(--font-display)] text-3xl font-bold">
        {on === null ? "This link doesn’t work" : on ? `Stop emails about ${comments ? "comments" : "your courses"}?` : `${comments ? "Comment" : "Course"} emails are off`}
      </h1>
      <p className="text-base">
        {on === null
          ? "It may be cut off. Open it again from the email, or change your emails in Studio, on a course page or beside the comments on a paper."
          : comments
            ? on
              ? "You will no longer get an email when someone comments on a paper you can edit. The comments still show beside the paper in Studio."
              : "You won’t get an email when someone comments on a paper you can edit. Open the paper in Studio to see new comments."
          : on
            ? "You will no longer get deadline reminders and notices by email, from any of your courses. You can still read them in Studio."
            : "You won’t get deadline reminders or notices by email. Check your course pages in Studio so you don’t miss a deadline."}
      </p>
      {on === null ? <Link href="/" className={buttonVariants({ size: "lg" })}>Open Studio</Link> : (
        <form method="post" action={`/api/reminders/stop?token=${encodeURIComponent(token)}${comments ? "&about=comments" : ""}`}>
          <input type="hidden" name="emails" value={on ? "off" : "on"} />
          <Button type="submit" size="lg">{on ? "Stop the emails" : "Turn them back on"}</Button>
        </form>
      )}
    </main>
  );
}
