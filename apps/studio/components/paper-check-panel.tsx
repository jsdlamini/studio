"use client";

// The check before a paper is submitted, shown beside the text. It runs again
// as the paper is edited, so a line goes away once it is fixed.
import { useDeferredValue, useMemo } from "react";
import { checkPaper, type Finding, type PaperLimits } from "@/lib/paper-check";
import css from "./side-panel.module.css";

export type Journal = { slug: string; name: string; abstractWords: number; totalWords: number };

export function PaperCheckPanel({ entries, root, limits, onLimits, journals, journal, onJournal, openComments, compileErrors, onOpen, onClose }: {
  entries: { path: string; kind: string; content: string }[];
  root: string;
  limits: PaperLimits;
  onLimits: (limits: PaperLimits) => void;
  journals: Journal[];
  journal: string;
  onJournal: (slug: string) => void;
  openComments: number;
  compileErrors: number;
  onOpen: (finding: Finding) => void;
  onClose: () => void;
}) {
  const files = useDeferredValue(entries);
  const result = useMemo(() => checkPaper(files, root, limits, openComments), [files, root, limits, openComments]);
  const fixes = result.findings.filter((f) => f.level === "fix");
  if (compileErrors) fixes.unshift({ level: "fix", text: `The last PDF build stopped on ${compileErrors === 1 ? "a mistake" : `${compileErrors} mistakes`}. They are listed under the text.` });
  const looks = result.findings.filter((f) => f.level === "look");
  const list = (items: Finding[], kind: string) => (
    <ul className={`${css.findings} ${kind}`}>
      {items.map((f, i) => {
        const where = f.path ? `${f.path}${f.line ? `, line ${f.line}` : ""}` : "";
        const inside = <><span>{f.text}</span>{where ? <span className={css.where}>{where}</span> : null}</>;
        return <li key={i}>{f.path || f.open ? <button type="button" onClick={() => onOpen(f)}>{inside}</button> : <div>{inside}</div>}</li>;
      })}
    </ul>
  );
  const number = (label: string, key: keyof PaperLimits, now: number) => (
    <label className={css.limit}>
      <span>{label}</span>
      <span className={css.count}><strong className={limits[key] && now > limits[key] ? css.over : undefined}>{now.toLocaleString("en")}</strong> of</span>
      <input type="number" min={0} max={999999} inputMode="numeric" value={limits[key] || ""} placeholder="no limit" aria-label={`${label}, most words allowed`}
        onChange={(e) => onLimits({ ...limits, [key]: Math.min(999_999, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} />
    </label>
  );
  return (
    <section className={css.panel} aria-label="Check before submitting">
      <header className={css.head}>
        <h2>Check before submitting</h2>
        <button type="button" className={css.plain} onClick={onClose}>Close</button>
      </header>
      <div className={css.scroll}>
        <p className={css.verdict} role="status">
          <strong>{fixes.length ? `${fixes.length} to fix` : "Nothing to fix"}</strong>
          <span>{looks.length ? `${looks.length} to look at` : fixes.length ? "" : "Read it once more, then send it."}</span>
        </p>
        {fixes.length ? list(fixes, css.fix) : null}
        {looks.length ? <><h3 className={css.sub}>Your call</h3>{list(looks, css.look)}</> : null}

        <h3 className={css.sub}>Length</h3>
        <div className={css.limits}>
          <label className={css.limit}>
            <span>Journal</span>
            <select value={journal} onChange={(e) => onJournal(e.target.value)}>
              {journals.map((j) => <option key={j.slug} value={j.slug}>{j.name}</option>)}
            </select>
          </label>
          {number("Paper", "words", result.words)}
          {number("Abstract", "abstractWords", result.abstractWords)}
          <p className={css.hint}>Counts text, headings and captions. Leaves out the abstract, tables, formulas and references. Journals change their limits, so check the journal’s own page.</p>
        </div>

        {result.passed.length ? (
          <>
            <h3 className={css.sub}>In order</h3>
            <ul className={css.passed}>{result.passed.map((p) => <li key={p}>{p}</li>)}</ul>
          </>
        ) : null}
        <p className={css.hint}>Checked from {result.root}. It does not judge the writing or the science.</p>
      </div>
    </section>
  );
}
