"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
import ReactMarkdown, { type Components } from "react-markdown";
import { LatexEditor } from "@/components/latex-editor";
import { markMaths, splitNote, type NotePart } from "@/lib/course-notes";
import type { QuizState } from "@/lib/course-teaching";
import { explainError } from "@/lib/error-help";
import { Fireworks } from "@/components/drawings";
import styles from "./course-note.module.css";

function Maths({ tex, block }: { tex: string; block: boolean }) {
  // KaTeX escapes its input and, with trust off, makes no links or HTML.
  const html = katex.renderToString(tex, { displayMode: block, throwOnError: false, trust: false });
  return block ? <div className={styles.maths} dangerouslySetInnerHTML={{ __html: html }} /> : <span dangerouslySetInnerHTML={{ __html: html }} />;
}

const asText = (node: ReactNode): string => (Array.isArray(node) ? node.map(asText).join("") : typeof node === "string" ? node : "");

const MARKDOWN: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
  pre: ({ children }) => {
    const code = (children as { props?: { className?: string; children?: ReactNode } })?.props;
    if (code?.className === "language-math") return <Maths block tex={asText(code.children).trim()} />;
    return <pre>{children}</pre>;
  },
  code: ({ className, children }) => {
    const text = asText(children);
    return !className && /^\$.+\$$/.test(text) ? <Maths block={false} tex={text.slice(1, -1)} /> : <code className={className}>{children}</code>;
  },
};

/** A course note: text, maths, programs that run where they stand, and quick
 *  checks. With `quizzes` it is live; without, it is the lecturer's preview. */
export default function CourseNote({
  body,
  quizzes,
  staff,
  onAnswer,
  onAsk,
}: {
  body: string;
  quizzes?: QuizState[];
  staff: boolean;
  onAnswer?: (index: number, choice: number) => Promise<void>;
  onAsk?: (code: string) => void;
}) {
  const parts = useMemo(() => splitNote(body), [body]);
  if (!parts.length) return <p className="text-sm text-muted-foreground">This note is empty.</p>;
  return (
    <div className={styles.note}>
      {parts.map((part, i) =>
        part.kind === "text" ? (
          <div key={i} className="challenge-markdown"><ReactMarkdown components={MARKDOWN}>{markMaths(part.text)}</ReactMarkdown></div>
        ) : part.kind === "code" ? (
          <Program key={`${i}:${part.code}`} language={part.language} code={part.code} onAsk={onAsk} />
        ) : (
          <QuickCheck key={i} quiz={part} state={quizzes?.[part.index]} staff={staff} onAnswer={onAnswer ? (choice) => onAnswer(part.index, choice) : undefined} />
        )
      )}
    </div>
  );
}

function Program({ language, code: original, onAsk }: { language: "python" | "cpp"; code: string; onAsk?: (code: string) => void }) {
  const [code, setCode] = useState(original);
  const [version, setVersion] = useState(0);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ output: string; error: string; figure: string } | null>(null);
  const figureRef = useRef("");
  const lines = code.split("\n").length;
  const asks = language === "python" ? /\binput\s*\(/.test(code) : /\bcin\b|\bgetline\s*\(/.test(code);
  const draws = language === "python" && /\bmatplotlib\b/.test(code);

  async function run() {
    setBusy(true);
    const path = language === "python" ? "main.py" : "main.cpp";
    const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      const res = await post("/api/run-code", { language, mainPath: path, files: [{ path, content: code }], stdin: input });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) throw new Error(data?.error);
      const failed = Number(data.exitCode) !== 0;
      const output = String(data.output ?? "");
      let figure = "";
      if (draws && !failed) {
        const picture = await post("/api/run-figure", { code });
        if (picture.ok) figure = URL.createObjectURL(await picture.blob());
      }
      if (figureRef.current) URL.revokeObjectURL(figureRef.current);
      figureRef.current = figure;
      const help = failed ? explainError(`${data.error ?? ""}\n${output}`, language) : null;
      setResult({ output, error: help ? [help.line ? `Look at line ${help.line}.` : "The program stopped with an error.", help.tip].filter(Boolean).join(" ") : "", figure });
    } catch (e) {
      setResult({ output: "", error: (e instanceof Error && e.message) || "The program could not be run. Check your connection and try again.", figure: "" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.program}>
      <div className={styles.editor} style={{ height: Math.min(440, lines * 24 + 24) }}>
        <LatexEditor key={version} value={code} onChange={setCode} language={language} theme="studio-dark" fontSize={15} className="studio-editor-codemirror" />
      </div>
      {asks ? (
        <label className={styles.input}>
          Input for the program
          <textarea rows={2} value={input} onChange={(e) => setInput(e.target.value)} placeholder="One value on each line" />
        </label>
      ) : null}
      <div className={styles.actions}>
        <button type="button" className={styles.run} disabled={busy} onClick={() => void run()}>{busy ? "Running…" : "Run"}</button>
        {code !== original ? <button type="button" onClick={() => { setCode(original); setVersion((v) => v + 1); setResult(null); }}>Undo my changes</button> : null}
        {onAsk ? <button type="button" className={styles.ask} onClick={() => onAsk(code)}>Ask about this</button> : null}
      </div>
      {result ? (
        <div className={styles.output} aria-live="polite">
          {result.error ? <p>{result.error}</p> : null}
          {result.output ? <pre>{result.output}</pre> : result.error || result.figure ? null : <p>The program ran and printed nothing.</p>}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {result.figure ? <img src={result.figure} alt="The graph this program drew" /> : null}
        </div>
      ) : null}
    </div>
  );
}

function QuickCheck({ quiz, state, staff, onAnswer }: { quiz: Extract<NotePart, { kind: "quiz" }>; state?: QuizState; staff: boolean; onAnswer?: (choice: number) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  // Only an answer given just now is celebrated, not one from last week.
  const [fresh, setFresh] = useState(false);
  const chosen = state?.chosen ?? null;
  const counts = staff ? state?.counts : null;
  const total = counts?.reduce((a, b) => a + b, 0) ?? 0;
  const right = counts && quiz.correct !== null ? counts[quiz.correct] : 0;
  return (
    <div className={styles.quiz}>
      <div className="challenge-markdown"><ReactMarkdown components={MARKDOWN}>{markMaths(quiz.question || "This quick check has no question yet.")}</ReactMarkdown></div>
      <ul>
        {quiz.options.map((option, i) => {
          const isRight = quiz.correct === i;
          const known = staff || chosen !== null;
          const share = total && counts ? Math.round((counts[i] / total) * 100) : 0;
          const mark = known && isRight ? styles.right : chosen === i ? styles.wrong : "";
          const label = (
            <>
              <span className="challenge-markdown"><ReactMarkdown components={{ ...MARKDOWN, p: ({ children }) => <>{children}</> }}>{markMaths(option)}</ReactMarkdown></span>
              {known && isRight ? <em>Right answer</em> : chosen === i ? <em>Your answer</em> : null}
              {counts ? <b>{counts[i]}</b> : null}
              {counts ? <i aria-hidden="true" style={{ width: `${share}%` }} /> : null}
            </>
          );
          return (
            <li key={i}>
              {known || !onAnswer ? (
                <div className={mark}>{label}</div>
              ) : (
                <button type="button" disabled={busy} onClick={() => { setBusy(true); setFresh(true); void onAnswer(i).finally(() => setBusy(false)); }}>{label}</button>
              )}
            </li>
          );
        })}
      </ul>
      {counts ? (
        <p aria-live="polite">{total ? `${total} answered, ${Math.round((right / total) * 100)}% right.` : "No answers yet. They appear here as students choose."}</p>
      ) : chosen !== null ? (
        <>
          <p aria-live="polite" className={chosen === quiz.correct ? styles.won : undefined}>{chosen === quiz.correct ? "Well done, that's right." : "Not quite. Look at the right answer and read this part again."}</p>
          {fresh && chosen === quiz.correct ? <Fireworks className={styles.burst} /> : null}
        </>
      ) : null}
    </div>
  );
}
