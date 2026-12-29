"use client";

// One quiet line under the editor: papers that fit the sentence being written,
// and cited papers the researcher still has to review. It opens when asked.
import { useState } from "react";
import type { LibraryPaper } from "@/lib/bib";
import type { Paper } from "@/lib/scholar";
import styles from "./editor-tools.module.css";

type View = "suggest" | "review" | null;
const link = (doi: string) => `https://doi.org/${encodeURI(doi)}`;
const people = (names: string[]) => (names.length > 3 ? `${names[0]} and others` : names.join(", "));

export function ReferencePanel({ papers, toReview, view, citing, onView, onCite, onDismiss, onReviewed }: {
  papers: Paper[];
  toReview: LibraryPaper[];
  view: View;
  citing: string;
  onView: (view: View) => void;
  onCite: (paper: Paper) => void;
  onDismiss: () => void;
  onReviewed: (key: string, keep: boolean) => void;
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  if (!papers.length && !toReview.length) return null;
  const shown: View = view === "suggest" && papers.length ? "suggest" : view === "review" && toReview.length ? "review" : null;
  const toggle = (next: "suggest" | "review") => onView(shown === next ? null : next);

  return (
    <section className={papers.length ? `${styles.refs} ${styles.found}` : styles.refs} aria-label="References">
      <div className={styles.refsBar}>
        {papers.length ? (
          <button type="button" className={styles.refsTab} aria-expanded={shown === "suggest"} onClick={() => toggle("suggest")}>
            {papers.length === 1 ? "1 paper may fit this sentence" : `${papers.length} papers may fit this sentence`}
          </button>
        ) : null}
        {toReview.length ? (
          <button type="button" className={styles.refsTab} aria-expanded={shown === "review"} onClick={() => toggle("review")}>
            <span className={styles.star} aria-hidden>★</span> {toReview.length} to review
          </button>
        ) : null}
        {papers.length ? <button type="button" className={styles.plain} style={{ marginLeft: "auto" }} onClick={onDismiss}>Dismiss</button> : null}
      </div>

      {shown === "suggest" ? (
        <>
          <ul className={`${styles.refList} ${styles.papers}`}>
            {papers.map((p) => (
              <li key={p.doi} className={styles.ref}>
                <div>
                  <a href={link(p.doi)} target="_blank" rel="noreferrer" className={styles.refTitle}>{p.title}</a>
                  <span className={styles.refMeta}>
                    {[people(p.authors), p.year, p.venue].filter(Boolean).join(" · ")}
                    {p.citedBy ? ` · cited ${p.citedBy.toLocaleString("en")} time${p.citedBy === 1 ? "" : "s"}` : ""}
                    {p.preprint ? <strong> · Preprint, not peer reviewed</strong> : null}
                  </span>
                </div>
                <button type="button" className={styles.refAct} disabled={Boolean(citing)} onClick={() => onCite(p)}>{citing === p.doi ? "Checking…" : "Cite"}</button>
              </li>
            ))}
          </ul>
          <p className={styles.refNote}>Published records from Crossref, not written by AI. Only key words from your sentence are searched.</p>
        </>
      ) : null}

      {shown === "review" ? (
        <ul className={styles.refList}>
          {toReview.map((p) => {
            const read = !p.doi || opened.has(p.key);
            return (
              <li key={p.key} className={styles.ref}>
                <div>
                  <span className={styles.refTitle}>{p.title}</span>
                  <span className={styles.refMeta}>{[p.authors, p.year, p.key].filter(Boolean).join(" · ")}</span>
                </div>
                <span className={styles.refActs}>
                  {p.doi ? (
                    <a className={read ? styles.plain : styles.refAct} href={link(p.doi)} target="_blank" rel="noreferrer" onClick={() => setOpened((s) => new Set(s).add(p.key))}>Open paper</a>
                  ) : null}
                  {read ? <button type="button" className={styles.refAct} onClick={() => onReviewed(p.key, true)}>Confirm</button> : null}
                  <button type="button" className={styles.plain} onClick={() => onReviewed(p.key, false)}>Remove</button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
