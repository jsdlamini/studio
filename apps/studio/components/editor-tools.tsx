"use client";

// Small panels that open next to the editor: what went wrong, maths symbols,
// and a table maker.
import { useMemo, useState, type ClipboardEvent } from "react";
import type { Problem } from "@/lib/problems";
import { LATEX_SYMBOLS, type LatexSymbol } from "@/lib/latex-commands";
import css from "./editor-tools.module.css";

export function ProblemsPanel({
  problems,
  currentPath,
  onOpen,
  onClose,
}: {
  problems: Problem[];
  currentPath: string;
  onOpen: (problem: Problem) => void;
  onClose: () => void;
}) {
  if (!problems.length) return null;
  const errors = problems.filter((p) => p.severity === "error").length;
  const checks = problems.length - errors;
  const title = [
    errors ? `${errors} ${errors === 1 ? "thing" : "things"} to fix` : "",
    checks ? (errors ? `${checks} to check` : `${checks} ${checks === 1 ? "thing" : "things"} to check`) : "",
  ].filter(Boolean).join(", ");
  return (
    <section className={css.problems} aria-label="Problems">
      <div className={css.problemsHead}>
        <span role="status">{title}</span>
        <button type="button" className={css.plain} onClick={onClose}>Hide</button>
      </div>
      <ul className={css.list}>
        {problems.map((p, i) => (
          <li key={i} className={p.severity === "warning" ? css.warning : undefined}>
            <button type="button" className={css.problem} onClick={() => onOpen(p)}>
              <span className={css.where}>{p.line ? `Line ${p.line}` : p.severity === "warning" ? "Check" : "Error"}</span>
              <span>
                {p.tip || p.message}
                {p.path && p.path !== currentPath ? <span className={css.raw}>In {p.path}</span> : null}
                {p.tip ? <span className={css.raw}>{p.message}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SymbolPalette({ onInsert, onClose }: { onInsert: (symbol: LatexSymbol) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LATEX_SYMBOLS.map((g) => ({
      ...g,
      items: q ? g.items.filter((s) => `${s.name} ${s.tex} ${s.char} ${g.group}`.toLowerCase().includes(q)) : g.items,
    })).filter((g) => g.items.length);
  }, [query]);
  return (
    <section className={css.tool} aria-label="Symbols">
      <div className={css.toolHead}>
        <strong>Symbols</strong>
        <input className={css.field} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search, like “sum” or “arrow”" aria-label="Search symbols" autoFocus={typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches} />
        <button type="button" className={css.plain} onClick={onClose}>Close</button>
      </div>
      {groups.length ? groups.map((g) => (
        <div key={g.group}>
          <p className={css.group}>{g.group}</p>
          <div className={css.symbols}>
            {g.items.map((s) => (
              <button key={s.tex} type="button" className={css.symbol} title={`${s.name}  ${s.tex}`} aria-label={s.name} onClick={() => onInsert(s)}>{s.char}</button>
            ))}
          </div>
        </div>
      )) : <p className={css.note}>No symbol matches “{query}”.</p>}
    </section>
  );
}

const emptyGrid = () => Array.from({ length: 3 }, () => ["", "", ""]);

export function TableMaker({ onInsert, onClose }: { onInsert: (rows: string[][], caption: string) => void; onClose: () => void }) {
  const [rows, setRows] = useState<string[][]>(emptyGrid);
  const [caption, setCaption] = useState("");
  const width = rows[0].length;

  function edit(r: number, c: number, text: string) {
    setRows((now) => now.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? text : cell)) : row)));
  }

  // Cells copied from Excel or Google Sheets arrive separated by tabs.
  function paste(event: ClipboardEvent<HTMLInputElement>, r: number, c: number) {
    const text = event.clipboardData.getData("text/plain").replace(/\r/g, "").replace(/\n$/, "");
    if (!/[\t\n]/.test(text)) return;
    event.preventDefault();
    const pasted = text.split("\n").slice(0, 200).map((line) => line.split("\t").slice(0, 20));
    setRows((now) => {
      const height = Math.max(now.length, r + pasted.length);
      const columns = Math.max(now[0].length, c + Math.max(...pasted.map((p) => p.length)));
      return Array.from({ length: height }, (_, i) =>
        Array.from({ length: columns }, (_, j) => pasted[i - r]?.[j - c] ?? now[i]?.[j] ?? "")
      );
    });
  }

  return (
    <section className={css.tool} aria-label="Table">
      <div className={css.toolHead}>
        <strong>Table</strong>
        <input className={css.field} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Caption" aria-label="Caption" />
        <button type="button" className={css.plain} onClick={onClose}>Close</button>
      </div>
      <p className={css.note}>The first row is the heading. You can paste cells from Excel or Google Sheets.</p>
      <div className={css.grid} style={{ gridTemplateColumns: `repeat(${width}, minmax(84px, 1fr))` }}>
        {rows.map((row, r) => row.map((cell, c) => (
          <input
            key={`${r}-${c}`}
            className={r === 0 ? `${css.cell} ${css.head}` : css.cell}
            value={cell}
            onChange={(e) => edit(r, c, e.target.value)}
            onPaste={(e) => paste(e, r, c)}
            aria-label={r === 0 ? `Heading ${c + 1}` : `Row ${r}, column ${c + 1}`}
          />
        )))}
      </div>
      <div className={css.row}>
        <button type="button" className="studio-btn studio-btn-primary" onClick={() => onInsert(rows, caption)}>Insert table</button>
        <button type="button" className="studio-btn studio-btn-secondary" onClick={() => setRows((now) => [...now, Array(width).fill("")])}>Add row</button>
        <button type="button" className="studio-btn studio-btn-secondary" onClick={() => setRows((now) => now.map((row) => [...row, ""]))} disabled={width >= 20}>Add column</button>
        {rows.length > 2 ? <button type="button" className="studio-btn studio-btn-ghost" onClick={() => setRows((now) => now.slice(0, -1))}>Remove row</button> : null}
        {width > 1 ? <button type="button" className="studio-btn studio-btn-ghost" onClick={() => setRows((now) => now.map((row) => row.slice(0, -1)))}>Remove column</button> : null}
      </div>
    </section>
  );
}
