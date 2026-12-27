import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { StampArt } from "@/components/drawings";
import { awardStamps } from "@/lib/stamps";
import styles from "./stamps.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stamp book", robots: { index: false } };

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const NUMBER = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];

export default async function StampsPage() {
  const { userId } = await auth();
  if (!userId) redirect("/");
  const { stamps } = await awardStamps(userId);
  const have = stamps.filter((s) => s.earnedAt).length;
  return (
    <main className={styles.page}>
      <header>
        <h1>Your stamp book</h1>
        <p>{have === stamps.length ? "You have collected them all." : `${NUMBER[have]} collected, ${NUMBER[stamps.length - have].toLowerCase()} to go.`} Stamps are for good habits, never for marks. Only you can see them.</p>
      </header>
      <ul className={styles.book}>
        {stamps.map((s) => (
          <li key={s.id}>
            <StampArt id={s.id} earned={Boolean(s.earnedAt)} />
            <h2>{s.name}</h2>
            <p>{s.how}</p>
            <p className={styles.soft}>{s.earnedAt ? `Collected ${dayOf(s.earnedAt)}` : s.progress}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
