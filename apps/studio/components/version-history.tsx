"use client";

// Earlier versions of the open project: name one, see what changed since, or
// go back to it.
import { useEffect, useMemo, useRef, useState } from "react";
import { changesOnly, diffLines } from "@/lib/diff-lines";
import { isBinaryAssetPath } from "@/lib/project-assets";
import type { ProjectVersion, VersionEntry } from "@/lib/project-versions";
import css from "./version-history.module.css";

type Files = { entries: VersionEntry[]; selectedPath: string };
type Props = {
  projectId: string;
  /** Guests have no account to keep versions in. */
  signedIn: boolean;
  entries: VersionEntry[];
  /** Puts the project, as it is on the screen, in the account. */
  saveNow: () => Promise<void>;
  onRestore: (files: Files) => void;
  onClose: () => void;
};

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const label = (v: ProjectVersion) => v.name || `${new Date(v.savedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${timeOf(v.savedAt)}`;

export default function VersionHistory({ projectId, signedIn, entries, saveNow, onRestore, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [versions, setVersions] = useState<ProjectVersion[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState<{ version: ProjectVersion; files: Files } | null>(null);
  const url = `/api/research-projects/${encodeURIComponent(projectId)}/versions`;

  async function call<T>(query = "", init?: RequestInit): Promise<T> {
    const res = await fetch(url + query, { cache: "no-store", ...init });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new Error(data?.error || "Your account could not be reached. Try again.");
    return data as T;
  }
  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); } finally { setBusy(false); }
  }
  const post = (body: object) => call<{ versions: ProjectVersion[] }>("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  useEffect(() => {
    dialog.current?.showModal();
    if (!signedIn) return;
    let gone = false;
    fetch(url, { cache: "no-store" })
      .then(async (res) => { const data = await res.json(); if (!res.ok) throw new Error(); return data; })
      .then((data) => { if (!gone) setVersions(data.versions); }, () => { if (!gone) setError("The earlier versions could not be loaded. Close this and try again."); });
    return () => { gone = true; };
  }, [url, signedIn]);

  const open = (version: ProjectVersion) => attempt(async () => setCompare({ version, files: await call<Files>(`?version=${version.id}`) }));
  const restore = (version: ProjectVersion) => attempt(async () => {
    const files = compare?.version.id === version.id ? compare.files : await call<Files>(`?version=${version.id}`);
    // Keep what is on the screen first, so that going back can be undone.
    await saveNow();
    await post({ keep: true });
    onRestore(files);
  });

  const days = useMemo(() => {
    const groups = new Map<string, ProjectVersion[]>();
    for (const v of versions ?? []) groups.set(dayOf(v.savedAt), [...(groups.get(dayOf(v.savedAt)) ?? []), v]);
    return [...groups];
  }, [versions]);

  return (
    <dialog ref={dialog} className={css.dialog} aria-labelledby="version-history-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) dialog.current?.close(); }}>
      <div className={css.head}>
        {compare ? <button type="button" className={css.plain} onClick={() => setCompare(null)}>Back</button> : null}
        <h2 id="version-history-title">{compare ? `Changes since ${label(compare.version)}` : "Version history"}</h2>
        {compare ? <button type="button" className={css.button} disabled={busy} onClick={() => void restore(compare.version)}>Go back to this</button> : null}
        <button type="button" className={css.plain} onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <div className={css.body}>
        {error ? <p className={css.error} role="alert">{error}</p> : null}
        {!signedIn ? <p>Sign in to keep earlier versions of your projects.</p>
        : compare ? <Changes before={compare.files.entries} now={entries} />
        : (
          <>
            <form className={css.name} onSubmit={(e) => {
              e.preventDefault();
              void attempt(async () => { await saveNow(); setVersions((await post({ name })).versions); setName(""); });
            }}>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="Name for this version" placeholder="Name this version, like “Sent to supervisor”" />
              <button type="submit" className={css.button} disabled={busy || !name.trim()}>Keep this version</button>
            </form>
            {versions === null ? (error ? null : <p className={css.soft} style={{ marginTop: 16 }}>Loading…</p>)
            : versions.length === 0 ? <p className={css.soft} style={{ marginTop: 16 }}>No earlier versions yet. One is kept about every ten minutes while you work.</p>
            : days.map(([day, list]) => (
              <section key={day}>
                <h3 className={css.day}>{day}</h3>
                <ul className={css.list}>
                  {list.map((v) => (
                    <li key={v.id}>
                      <div>
                        {v.name ? <strong>{v.name}</strong> : null}
                        <span className={v.name ? css.soft : undefined}>{timeOf(v.savedAt)}</span> <span className={css.soft}>{v.fileCount} file{v.fileCount === 1 ? "" : "s"}</span>
                      </div>
                      <div>
                        {v.name ? (
                          <button type="button" className={css.plain} disabled={busy} aria-label={`Delete ${label(v)}`} onClick={() => {
                            if (window.confirm(`Delete the version “${v.name}”? Your project stays as it is.`)) void attempt(async () => setVersions((await call<{ versions: ProjectVersion[] }>(`?version=${v.id}`, { method: "DELETE" })).versions));
                          }}>Delete</button>
                        ) : null}
                        <button type="button" className={css.plain} disabled={busy} aria-label={`See changes since ${label(v)}`} onClick={() => void open(v)}>See changes</button>
                        <button type="button" className={css.plain} disabled={busy} aria-label={`Go back to ${label(v)}`} onClick={() => void restore(v)}>Go back to this</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </dialog>
  );
}

function Changes({ before, now }: { before: VersionEntry[]; now: VersionEntry[] }) {
  const files = useMemo(() => {
    const text = (list: VersionEntry[]) => new Map(list.filter((e) => e.kind === "file").map((e) => [e.path, e.content]));
    const [old, current] = [text(before), text(now)];
    return [...new Set([...old.keys(), ...current.keys()])].sort().flatMap((path) => {
      const [a, b] = [old.get(path), current.get(path)];
      const note = a === undefined ? "added since" : b === undefined ? "deleted since" : "";
      // Versions hold the names of pictures, not the pictures.
      if (isBinaryAssetPath(path)) return note ? [{ path, note, lines: [] }] : [];
      return a === b ? [] : [{ path, note, lines: changesOnly(diffLines(a ?? "", b ?? "")) }];
    });
  }, [before, now]);
  if (!files.length) return <p>Nothing has changed since this version.</p>;
  return files.map((f) => (
    <section key={f.path}>
      <h3 className={css.file}>{f.path}{f.note ? <span className={css.soft}> ({f.note})</span> : null}</h3>
      {f.lines.length ? (
        <div className={css.diff}>
          {f.lines.map((line, i) => (
            <div key={i}>
              {line.skipped ? <div className={css.gap}>{line.skipped} unchanged line{line.skipped === 1 ? "" : "s"}</div> : null}
              <div className={`${css.line} ${line.type === "add" ? css.add : line.type === "remove" ? css.remove : ""}`}>
                <span aria-label={line.type === "add" ? "Added" : line.type === "remove" ? "Removed" : undefined}>{line.type === "add" ? "+" : line.type === "remove" ? "−" : ""}</span>
                <span style={{ textAlign: "left", userSelect: "text" }}>{line.text || " "}</span>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  ));
}
