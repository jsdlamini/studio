"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";
import { byTopic, noteProblem } from "@/lib/course-notes";
import type { Material, MaterialKind } from "@/lib/course-teaching";

// The editor and the maths fonts load only when someone opens a note.
const CourseNote = dynamic(() => import("@/components/course-note"), { ssr: false, loading: () => <p className="text-sm text-muted-foreground">Opening…</p> });

type Draft = { id: number | null; kind: MaterialKind; title: string; topic: string; body: string; isDraft: boolean };

const KINDS: [MaterialKind, string, string][] = [
  ["note", "Note", "Write here, with code that runs and quick checks"],
  ["file", "File", "PDF, slides, Word, Excel or code, up to 25 MB"],
  ["video", "Video", "From YouTube or Vimeo"],
  ["link", "Link", "Any web page"],
];

/** The address that plays a YouTube or Vimeo video inside the page. */
function videoAddress(address: string): string | null {
  try {
    const url = new URL(address);
    const host = url.hostname.replace(/^(www|m)\./, "");
    const last = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
    if (host === "youtu.be" || host === "youtube.com") {
      const id = host === "youtu.be" ? last : url.searchParams.get("v") || (/^\/(live|shorts|embed)\//.test(url.pathname) ? last : "");
      return /^[\w-]{6,20}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    return host === "vimeo.com" && /^\d+$/.test(last) ? `https://player.vimeo.com/video/${last}` : null;
  } catch {
    return null;
  }
}

const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Everything a student reads or watches, by week or topic. */
export default function CourseMaterialsPanel({ courseId, isTeacher, staff = isTeacher, onAsk }: {
  courseId: number;
  isTeacher: boolean;
  staff?: boolean;
  onAsk?: (about: { materialId: number; title: string; code: string }) => void;
}) {
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [courses, setCourses] = useState<{ id: number; code: string; title: string; timing?: { name: string } }[] | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/materials?courseId=${courseId}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setMaterials(json.materials);
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "The notes could not be loaded.");
    }
  }, [courseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Results of a quick check arrive while the lecturer watches.
  const watching = staff && Boolean(materials?.find((m) => m.id === open)?.quizzes.length);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    return () => clearInterval(timer);
  }, [watching, load]);

  async function post(url: string, body: Record<string, unknown> | FormData): Promise<Record<string, unknown> | null> {
    setBusy(true);
    try {
      const res = await fetch(url, body instanceof FormData
        ? { method: "POST", body }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, ...body }) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        showToast(json?.error || "That didn't work. Try again.", "error");
        return null;
      }
      await load();
      return json;
    } catch {
      showToast("That didn't work. Check your connection and try again.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  }
  const save = (body: Record<string, unknown>) => post("/api/courses/materials", body);

  async function openCopy() {
    const json = await fetch("/api/courses", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    setCourses(((json?.courses ?? []) as { id: number; code: string; title: string; timing?: { name: string }; is_teacher: boolean }[]).filter((c) => c.is_teacher && c.id !== courseId));
  }

  const topics = [...new Set((materials ?? []).map((m) => m.topic).filter(Boolean))];
  const add = (kind: MaterialKind) => setDraft({ id: null, kind, title: "", topic: topics.at(-1) ?? "", body: "", isDraft: false });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Course notes</h2>
        {isTeacher && !draft ? (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Add to the course">
            {KINDS.map(([kind, label, hint]) => (
              <Button key={kind} size="sm" variant={kind === "note" ? "default" : "outline"} title={hint} onClick={() => add(kind)}>{kind === "note" ? "Write a note" : kind === "file" ? "Share a file" : `Add a ${label.toLowerCase()}`}</Button>
            ))}
          </div>
        ) : null}
      </div>

      {draft ? (
        <MaterialForm
          key={draft.id ?? draft.kind}
          courseId={courseId}
          initial={draft}
          topics={topics}
          busy={busy}
          onCancel={() => setDraft(null)}
          onSave={async (d, file) => {
            let done;
            if (d.kind === "file" && d.id === null) {
              const form = new FormData();
              form.set("courseId", String(courseId));
              form.set("title", d.title);
              form.set("topic", d.topic);
              form.set("isDraft", String(d.isDraft));
              form.set("file", file!);
              done = await post("/api/courses/materials/file", form);
            } else {
              done = await save({ action: d.id === null ? "create" : "update", materialId: d.id, kind: d.kind, title: d.title, topic: d.topic, body: d.body, isDraft: d.isDraft });
            }
            if (!done) return;
            showToast(d.isDraft ? "Saved as a draft. Only you can see it." : "Students can see it now", "success");
            setDraft(null);
            if (d.kind === "note") setOpen(Number(done.id) || d.id);
          }}
        />
      ) : null}

      {error ? (
        <p role="alert" className="text-sm">{error} <button type="button" className="underline underline-offset-4" onClick={() => void load()}>Try again</button></p>
      ) : materials === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !materials.length ? (
        draft ? null : <p className="text-sm text-muted-foreground">{isTeacher ? "Nothing here yet. Write a note or share your slides, and group them by week." : "Nothing here yet."}</p>
      ) : (
        byTopic(materials).map((group) => (
          <section key={group.topic} aria-label={group.topic || "Other"}>
            {group.topic || topics.length ? <h3 className="mb-1 text-sm font-semibold text-muted-foreground">{group.topic || "Other"}</h3> : null}
            <ul className="divide-y divide-input rounded-lg border border-input">
              {group.items.map((m) => {
                const isOpen = open === m.id;
                const video = m.kind === "video" ? videoAddress(m.body) : null;
                const opens = m.kind === "note" || video !== null;
                const about = m.isDraft ? "Draft, only you can see it" : m.kind === "file" ? size(m.fileSize) : m.kind === "note" ? "" : m.kind === "video" ? "Video" : new URL(m.body, "https://x.invalid").hostname;
                return (
                  <li key={m.id}>
                    <div className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
                      {opens ? (
                        <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : m.id)} className="flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-2 text-left">
                          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: isOpen ? "rotate(90deg)" : undefined }}><path d="M5 2.5L9.5 7L5 11.5" /></svg>
                          <span className="min-w-0"><span className="text-sm font-medium break-words">{m.title}</span>{about ? <span className="block text-xs text-muted-foreground">{about}</span> : null}</span>
                        </button>
                      ) : (
                        <a href={m.kind === "file" ? `/api/courses/materials/file?id=${m.id}` : m.body} target="_blank" rel="noreferrer" className="flex min-h-11 min-w-0 flex-1 basis-48 flex-col justify-center pl-5.5 hover:underline">
                          <span className="text-sm font-medium break-words">{m.title}</span><span className="text-xs text-muted-foreground">{about}</span>
                        </a>
                      )}
                      {isTeacher ? (
                        <span className="flex gap-1">
                          {m.isDraft ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void save({ action: "set-draft", materialId: m.id, isDraft: false })}>Share</Button> : null}
                          <Button size="sm" variant="ghost" onClick={() => { setOpen(null); setDraft({ id: m.id, kind: m.kind, title: m.title, topic: m.topic, body: m.body, isDraft: m.isDraft }); }}>Edit</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm(`Delete "${m.title}"?`)) void save({ action: "delete", materialId: m.id }); }}>Delete</Button>
                        </span>
                      ) : null}
                    </div>
                    {isOpen && opens ? (
                      <div className="border-t border-input px-4 py-4 md:px-6">
                        {video ? (
                          <div className="aspect-video overflow-hidden rounded-lg bg-black"><iframe src={video} title={m.title} className="h-full w-full border-0" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowFullScreen /></div>
                        ) : (
                          <CourseNote
                            body={m.body}
                            quizzes={m.quizzes}
                            staff={staff}
                            onAnswer={staff ? undefined : async (index, choice) => {
                              const res = await fetch("/api/courses/teaching", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ courseId, action: "answer-quiz", id: m.id, index, choice }) }).catch(() => null);
                              if (!res?.ok) showToast((await res?.json().catch(() => null))?.error || "Your answer was not saved. Try again.", "error");
                              await load();
                            }}
                            onAsk={staff || !onAsk ? undefined : (code) => onAsk({ materialId: m.id, title: m.title, code })}
                          />
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {isTeacher && !draft ? (
        courses === null ? (
          <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4" onClick={() => void openCopy()}>Copy notes from another course</button>
        ) : courses.length ? (
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Copy notes from
            <select
              className="h-9 rounded-md border border-input bg-background px-2"
              value=""
              disabled={busy}
              onChange={(e) => void save({ action: "copy-from", fromCourseId: Number(e.target.value) }).then((done) => {
                if (!done) return;
                setCourses(null);
                showToast(`${done.copied} copied as drafts. Share each one when you are ready.`, "success");
              })}
            >
              <option value="">Choose a course</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}{c.timing?.name ? `, ${c.timing.name}` : ""}</option>)}
            </select>
          </label>
        ) : <p className="text-sm text-muted-foreground">You don&apos;t teach another course to copy from.</p>
      ) : null}
    </div>
  );
}

const PIECES: [string, string][] = [
  ["Heading", "\n## Heading\n"],
  ["Python that runs", "\n```python\nprint(\"Hello\")\n```\n"],
  ["C++ that runs", "\n```cpp\n#include <iostream>\nint main() {\n    std::cout << \"Hello\";\n}\n```\n"],
  ["Quick check", "\n```quiz\nWhat does print(2 + 3) show?\n- 23\n- [x] 5\n- 2 + 3\n```\n"],
  ["Maths", "\n$$\nE = mc^2\n$$\n"],
];

function MaterialForm({ courseId, initial, topics, busy, onCancel, onSave }: {
  courseId: number;
  initial: Draft;
  topics: string[];
  busy: boolean;
  onCancel: () => void;
  onSave: (draft: Draft, file: File | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState(false);
  const [problem, setProblem] = useState("");
  const area = useRef<HTMLTextAreaElement | null>(null);
  const set = (patch: Partial<Draft>) => { setDraft((d) => ({ ...d, ...patch })); setProblem(""); };

  function insert(piece: string) {
    const el = area.current;
    const at = el ? el.selectionEnd : draft.body.length;
    const before = draft.body.slice(0, at);
    const text = before && !before.endsWith("\n") ? `\n${piece}` : before ? piece : piece.trimStart();
    set({ body: before + text + draft.body.slice(at) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + text.length, at + text.length); });
  }

  function submit(isDraft: boolean) {
    const missing = draft.kind === "file" && draft.id === null && !file ? "Choose a file."
      : !draft.title.trim() && !file ? "Give it a title."
      : draft.kind === "note" ? noteProblem(draft.body) : null;
    if (missing) return setProblem(missing);
    void onSave({ ...draft, isDraft }, file);
  }

  return (
    <form className="flex flex-col gap-3 rounded-lg border border-input p-3 md:p-4" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
      {draft.kind === "file" && draft.id === null ? (
        <label
          className="block cursor-pointer rounded-lg border-2 border-dashed border-input px-4 py-6 text-center text-sm focus-within:outline focus-within:outline-2"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) { setFile(f); setProblem(""); } }}
        >
          <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); setProblem(""); } }} />
          <span className="block font-semibold">{file ? file.name : "Choose a file, or drop it here"}</span>
          <span className="mt-1 block text-muted-foreground">{file ? `${size(file.size)}. Click to choose a different one.` : "PDF, slides, Word, Excel, code or ZIP, up to 25 MB"}</span>
        </label>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <div className="min-w-52 flex-[2] space-y-1.5">
          <Label htmlFor={`m-title-${courseId}`}>Title</Label>
          <Input id={`m-title-${courseId}`} value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder={file ? file.name : "For example, Loops"} autoFocus={draft.kind !== "file"} />
        </div>
        <div className="min-w-40 flex-1 space-y-1.5">
          <Label htmlFor={`m-topic-${courseId}`}>Week or topic</Label>
          <Input id={`m-topic-${courseId}`} value={draft.topic} onChange={(e) => set({ topic: e.target.value })} placeholder="Week 1" list={`m-topics-${courseId}`} />
          <datalist id={`m-topics-${courseId}`}>{topics.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
      </div>
      {draft.kind === "link" || draft.kind === "video" ? (
        <div className="space-y-1.5">
          <Label htmlFor={`m-url-${courseId}`}>{draft.kind === "video" ? "YouTube or Vimeo link" : "Web address"}</Label>
          <Input id={`m-url-${courseId}`} value={draft.body} onChange={(e) => set({ body: e.target.value })} placeholder="https://" />
        </div>
      ) : draft.kind === "note" ? (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {preview ? null : PIECES.map(([label, piece]) => <Button key={label} type="button" size="sm" variant="outline" onClick={() => insert(piece)}>{label}</Button>)}
            <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-pressed={preview} onClick={() => setPreview((v) => !v)}>{preview ? "Back to writing" : "Preview"}</Button>
          </div>
          {preview ? (
            <div className="rounded-md border border-input p-4"><CourseNote body={draft.body} staff={false} /></div>
          ) : (
            <textarea
              ref={area}
              value={draft.body}
              onChange={(e) => set({ body: e.target.value })}
              rows={16}
              aria-label="The note"
              placeholder="Write or paste your notes. Use the buttons to add code that runs, a quick check or maths."
              className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm leading-relaxed"
            />
          )}
        </div>
      ) : null}
      {problem ? <p role="alert" className="text-sm font-medium text-destructive">{problem}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Share with students"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => submit(true)}>Save as draft</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
