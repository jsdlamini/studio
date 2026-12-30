"use client";

import { useCallback, useEffect, useState } from "react";
import ThemeToggle from "@wiserfiles/ui/theme-toggle";
import ReportPages from "./report-pages";
import styles from "./learn-studio.module.css";
import own from "./report.module.css";
import type { Assignment } from "@/lib/assignment-store";
import { formatDue } from "@/lib/due";
import type { ProjectSummary } from "@/lib/project-list";
import type { Report, ReportComment } from "@/lib/report-store";
import type { StoredResearchProject } from "@/lib/research-project-store";
import { isBinaryAssetPath } from "@/lib/project-assets";
import { rootDocument } from "@/lib/zip-project";

type Data = { assignment: Assignment; state: "upcoming" | "open" | "late" | "closed"; report: Report | null; comments: ReportComment[]; started: boolean };
/** Chosen but not handed in yet, so the student sees exactly what will be read. */
type Chosen = { file: File; url: string; project?: { id: string; name: string }; warning?: string };

const Back = ({ href, label }: { href: string; label: string }) => (
  <a className={styles.back} style={{ textDecoration: "none" }} href={href}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 3L5 9l6 6" /></svg>
    {label}
  </a>
);

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message && !/fetch/i.test(e.message) ? e.message : fallback);

export default function ReportWork({ courseId, id }: { courseId: number; id: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [on, setOn] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/reports?assignment=${id}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setData(json);
      setError("");
    } catch (e) {
      setError(messageOf(e, "The assignment could not be loaded."));
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  useEffect(() => () => { if (chosen) URL.revokeObjectURL(chosen.url); }, [chosen]);

  if (!data) {
    return (
      <main className={styles.root}>
        <div className={styles.home}>
          {error ? (
            <div className={styles.notice} role="alert"><p>{error}</p><button type="button" className={styles.secondary} onClick={() => void load()}>Try again</button><a className={styles.secondary} href={`/course/${courseId}`}>Back to class</a></div>
          ) : <p>Loading the assignment…</p>}
        </div>
      </main>
    );
  }

  const { assignment: a, state, report, comments, started } = data;
  const due = !a.dueAt ? "No deadline" : state === "closed" ? `Closed ${formatDue(a.dueAt)}` : state === "late" ? `Was due ${formatDue(a.dueAt)}. New work is marked as late.` : `Due ${formatDue(a.dueAt)}`;

  if (report?.returnedAt && !report.reopened) {
    return (
      <main className={`${styles.root} ${styles.lesson}`}>
        <header className={styles.bar}><Back href={`/course/${courseId}`} label="Class" /><strong>{a.title}</strong><span className={styles.barEnd}><ThemeToggle /></span></header>
        <div className={own.screen}>
          <ReportPages url={`/api/courses/reports/${report.id}/file?v=${report.version}`} comments={comments} chosen={on} onChoose={setOn} />
          <aside className={own.panel} aria-label="Your mark and comments">
            <section>
              <h2>Your mark</h2>
              <p className={own.score}><b>{report.score}</b><span className={styles.soft}>out of {a.maxMarks}{report.late ? ", handed in late" : ""}</span></p>
              {report.feedback ? <p className={own.feedback} style={{ marginTop: 12 }}>{report.feedback}</p> : null}
            </section>
            <section>
              <h2>Comments</h2>
              {comments.length ? <CommentList comments={comments} on={on} onChoose={setOn} /> : <p className={styles.soft}>There are no comments on the pages.</p>}
            </section>
            <section><a className={styles.secondary} href={`/api/courses/reports/${report.id}/file`} download={report.fileName}>Download your report</a></section>
          </aside>
        </div>
      </main>
    );
  }

  const canHandIn = report?.reopened || (state !== "closed" && !started);
  const choosing = canHandIn && (!report || replacing || report.reopened);
  return (
    <main className={styles.root}>
      <header className={styles.bar}><Back href={`/course/${courseId}`} label="Class" /><span className={styles.barEnd}><ThemeToggle /></span></header>
      <div className={styles.home}>
        <div style={{ flex: "1 1 100%" }}>
          <h1 style={{ fontSize: 34, lineHeight: 1.15 }}>{a.title}</h1>
          <p className={styles.soft} style={{ marginTop: 4 }}>{due}{/[.]$/.test(due) ? "" : "."} Marked out of {a.maxMarks}.</p>
        </div>
        <section className={`${styles.panel} ${styles.main}`}>
          {a.instructions ? <p className={own.prompt} style={{ marginBottom: 22 }}>{a.instructions}</p> : null}
          {report ? (
            <div role="status">
              <h2 style={{ fontSize: 22 }}>{report.reopened ? "Hand in a new file" : "Handed in"}</h2>
              <p style={{ marginTop: 4 }}>
                {report.reopened ? "Your lecturer asked for your report again. The one you handed in before was " : ""}
                <a href={`/api/courses/reports/${report.id}/file`} target="_blank" rel="noreferrer" style={{ textDecoration: "underline", fontWeight: 600 }}>{report.fileName}</a>
                {report.reopened ? "." : `, ${formatDue(report.handedInAt)}${report.late ? ", late" : ""}.`}
              </p>
              {!report.reopened ? <p className={styles.soft} style={{ marginTop: 6 }}>{started ? "Your lecturer has started marking it, so it can't be replaced." : "Your mark and the comments appear here when your lecturer gives it back."}</p> : null}
              {canHandIn && !choosing ? <button type="button" className={styles.secondary} style={{ marginTop: 16 }} onClick={() => setReplacing(true)}>Hand in another version</button> : null}
            </div>
          ) : !canHandIn ? <p>The deadline has passed, and you didn&apos;t hand in a report.</p> : <h2 style={{ fontSize: 22 }}>Hand in your report</h2>}
          {choosing ? <HandIn id={id} replaces={Boolean(report)} chosen={chosen} setChosen={setChosen} onDone={(next) => { setData((d) => d && { ...d, ...next }); setChosen(null); setReplacing(false); }} /> : null}
        </section>
      </div>
    </main>
  );
}

export function CommentList({ comments, on, onChoose, tools }: { comments: ReportComment[]; on: number | null; onChoose: (id: number) => void; tools?: (c: ReportComment) => React.ReactNode }) {
  return (
    <ol className={own.comments}>
      {comments.map((c, i) => (
        <li key={c.id} data-on={c.id === on || undefined}>
          <button type="button" className={own.comment} aria-pressed={c.id === on} onClick={() => onChoose(c.id)}>
            <i>{i + 1}</i><p>{c.body}</p><small>Page {c.page}</small>
          </button>
          {tools?.(c)}
        </li>
      ))}
    </ol>
  );
}

function HandIn({ id, replaces, chosen, setChosen, onDone }: { id: number; replaces: boolean; chosen: Chosen | null; setChosen: (c: Chosen | null) => void; onDone: (d: Pick<Data, "report" | "comments" | "started">) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  function choose(file: File | undefined) {
    if (!file) return;
    setError("");
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return setError("Choose a PDF. In Word, use Save as and choose PDF.");
    if (file.size > 25 * 1024 * 1024) return setError("Reports can be up to 25 MB.");
    setChosen({ file, url: URL.createObjectURL(file) });
  }

  async function openPicker() {
    setPicking(true);
    setError("");
    try {
      const res = await fetch("/api/research-projects?view=list", { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setProjects((json.projects as ProjectSummary[]).filter((p) => p.type === "latex"));
    } catch (e) {
      setPicking(false);
      setError(messageOf(e, "Your projects could not be loaded. Try again."));
    }
  }

  /** Builds the PDF from the project as it is saved now. */
  async function build(p: ProjectSummary) {
    setBusy(`Making the PDF of ${p.name}…`);
    setError("");
    try {
      const res = await fetch(`/api/research-projects/${encodeURIComponent(p.id)}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      const project = json.project as StoredResearchProject;
      // Pictures come from the project's own store on the server.
      const files = project.entries.filter((e) => e.kind === "file" && (e.content || !isBinaryAssetPath(e.path))).map((e) => ({ path: e.path, content: e.content }));
      const made = await fetch("/api/latex-compile", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rootFile: rootDocument(project.entries, project.selectedPath) ?? "main.tex", files, projectId: p.id }),
      });
      if (!made.ok) {
        console.error("[report] compile:", await made.text().catch(() => ""));
        throw new Error(made.status === 429 ? "Too many PDFs in a minute. Wait a little and try again." : `${p.name} has errors, so there is no PDF of it yet. Open it in the editor and fix them first.`);
      }
      const name = `${p.name.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "report"}.pdf`;
      const file = new File([await made.blob()], name, { type: "application/pdf" });
      setChosen({ file, url: URL.createObjectURL(file), project: { id: p.id, name: p.name }, warning: made.headers.get("X-Latex-Failed") ? "This project has errors, so parts may be missing. Look through every page before you hand it in." : undefined });
      setPicking(false);
    } catch (e) {
      setError(messageOf(e, "The PDF could not be made. Check your connection and try again."));
    } finally {
      setBusy("");
    }
  }

  async function handIn() {
    if (!chosen) return;
    setBusy("Handing in…");
    setError("");
    try {
      const form = new FormData();
      form.set("assignment", String(id));
      form.set("file", chosen.file);
      if (chosen.project) form.set("projectId", chosen.project.id);
      const res = await fetch("/api/courses/reports", { method: "POST", body: form });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      onDone(json);
    } catch (e) {
      setError(messageOf(e, "It was not handed in. Check your connection and try again."));
    } finally {
      setBusy("");
    }
  }

  const problem = error ? <p role="alert" className={own.bad} style={{ marginTop: 14 }}>{error}</p> : null;
  if (chosen) {
    return (
      <>
        <p style={{ marginTop: 14 }}><strong>{chosen.file.name}</strong>. {chosen.warning ?? "Check that this is the right one."}</p>
        <div className={own.preview}><ReportPages url={chosen.url} comments={[]} chosen={null} onChoose={() => undefined} /></div>
        {problem}
        <div className={own.row}>
          <button type="button" className={styles.primary} disabled={busy !== ""} onClick={() => void handIn()}>{busy || (replaces ? "Hand in and replace the earlier one" : "Hand in")}</button>
          <button type="button" className={styles.secondary} disabled={busy !== ""} onClick={() => { setChosen(null); setError(""); }}>Choose another</button>
        </div>
      </>
    );
  }
  if (picking) {
    return (
      <>
        <p className={styles.soft} style={{ marginTop: 14 }} role="status">{busy || (projects === null ? "Loading your projects…" : projects.length ? "Choose the project to hand in. You see the PDF before it goes." : "You have no LaTeX projects in your account yet.")}</p>
        <div className={own.ways}>
          {projects?.map((p) => <button key={p.id} type="button" className={own.way} disabled={busy !== ""} onClick={() => void build(p)}><b>{p.name}</b><span>Changed {formatDue(p.updatedAt)}</span></button>)}
        </div>
        {problem}
        <button type="button" className={own.link} style={{ marginTop: 14 }} disabled={busy !== ""} onClick={() => { setPicking(false); setError(""); }}>Back</button>
      </>
    );
  }
  return (
    <>
      <div className={own.ways}>
        <label className={own.way}><b>Choose a PDF</b><span>From this device, up to 25 MB</span><input type="file" accept="application/pdf,.pdf" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} /></label>
        <button type="button" className={own.way} onClick={() => void openPicker()}><b>Use a Studio project</b><span>Studio makes the PDF from your LaTeX</span></button>
      </div>
      {problem}
    </>
  );
}
