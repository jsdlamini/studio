"use client";

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { CheckIcon, CornerDownLeftIcon, PencilIcon, Trash2Icon, TriangleAlertIcon, Undo2Icon } from "lucide-react";
import styles from "@/components/mark-entry.module.css";
import AssessmentSetup, { type SetupDraft } from "@/components/assessment-setup";
import FinalMarks from "@/components/final-marks";
import { OUTCOMES, workOutFinal, type FinalRule } from "@/lib/final-mark";
import { countedPercent, describeRule, formatCa, KIND_NAMES, KINDS, toPercent, workOutCa } from "@/lib/assessment-ca";
import {
  checkPaste, doubtfulMarks, doubtfulMaximums, filterStudents, findStudents, missingMarks, NO_MARK, readEntry, readMark, readPaste, sameEntry, showEntry, untouchedItems, unusualFor, type unusualMark,
  type Entry, type MarkItem, type MarkStudent, type PastedGrid, type Sheet,
} from "@/lib/mark-check";

export type MarkSheetData = Sheet & { lockedItemIds: number[]; schemeVersion: number; canSetUp?: boolean; final?: FinalRule | null };
type Change = { itemId: number; studentId: string; entry: Entry };
type Tab = "quick" | "paste" | "sheet" | "check" | "final" | "setup";

const fullName = (s: MarkStudent) => `${s.name} ${s.surname}`.trim();
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type MarkEntryProps = {
  groupId: string;
  /** For the whole class. */
  courseId?: number;
  data: MarkSheetData;
  onData: (update: (now: MarkSheetData) => MarkSheetData) => void;
  onEditStudent?: (s: MarkStudent) => void;
  onDeleteStudent?: (s: MarkStudent) => void;
};

/** Entering marks for a group or a whole class: in the table, one script at a
 *  time, or from a pasted list. Every way checks a mark before it is saved. */
export default function MarkEntry({ groupId, courseId, data, onData, onEditStudent, onDeleteStudent }: MarkEntryProps) {
  const items = data.items;
  const locked = useMemo(() => new Set(data.lockedItemIds), [data.lockedItemIds]);
  const [tab, setTab] = useState<Tab>("sheet");
  // Kept here, so that looking at the table does not lose an unfinished setup.
  const [draft, setDraft] = useState<SetupDraft | null>(null);
  // Start on what is being marked now: the newest one with marks but not finished.
  const [itemId, setItemId] = useState<number | null>(() => {
    const count = (i: MarkItem) => data.marks.filter((m) => m.itemId === i.id && (m.score != null || m.absent)).length;
    const open = items.filter((i) => !data.lockedItemIds.includes(i.id));
    return (open.find((i) => count(i) > 0 && count(i) < data.students.length) ?? open.find((i) => !count(i)) ?? open[0] ?? items[0])?.id ?? null;
  });
  const item = items.find((i) => i.id === itemId) ?? items[0] ?? null;

  const entries = useMemo(() => new Map(data.marks.map((m) => [`${m.itemId}:${m.studentId}`, { score: m.score, absent: m.absent === true }])), [data.marks]);
  const entryOf = useCallback((item: number, student: string): Entry => entries.get(`${item}:${student}`) ?? NO_MARK, [entries]);

  const post = useCallback(async (body: Record<string, unknown>): Promise<string | null> => {
    try {
      const res = await fetch("/api/groups/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, courseId, ...body }),
      });
      if (res.ok) return null;
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      return json?.error || "That was not saved. Try again.";
    } catch {
      return "That was not saved. Check your connection and try again.";
    }
  }, [groupId, courseId]);

  /** Shows a change only once it is saved. Resolves to what went wrong, or null. */
  const save = useCallback(async (changes: Change[]): Promise<string | null> => {
    const marks = changes.map((c) => ({ itemId: c.itemId, studentId: c.studentId, ...c.entry }));
    const wrong = await post({ marks });
    if (wrong) return wrong;
    const changed = new Set(marks.map((m) => `${m.itemId}:${m.studentId}`));
    onData((now) => ({ ...now, marks: [...now.marks.filter((m) => !changed.has(`${m.itemId}:${m.studentId}`)), ...marks.filter((m) => m.score != null || m.absent)] }));
    return null;
  }, [post, onData]);

  const setMax = useCallback(async (id: number, maxMarks: number) => {
    const wrong = await post({ itemId: id, maxMarks });
    if (wrong) return wrong;
    // A saved setup gets a new version on the server too.
    onData((now) => ({ ...now, schemeVersion: now.schemeVersion && now.schemeVersion + 1, items: now.items.map((i) => (i.id === id ? { ...i, maxMarks } : i)) }));
    setDraft(null);
    return null;
  }, [post, onData]);

  const doubts = useMemo(() => doubtfulMarks(data), [data]);
  const maximums = useMemo(() => doubtfulMaximums(data), [data]);
  const untouched = useMemo(() => untouchedItems(data), [data]);
  const toCheck = doubts.length + maximums.length + untouched.length;

  const nothing = !item ? "There is nothing to mark yet." : !data.students.length ? "No students have joined yet. Their names appear here when they do." : null;
  const setup = data.canSetUp ? (
    <AssessmentSetup groupId={groupId} courseId={courseId} data={data} draft={draft} setDraft={setDraft} onSaved={(sheet) => { onData(() => sheet); setDraft(null); }} />
  ) : null;
  if (nothing && !setup) return <p className={styles.pad}>{nothing}</p>;

  const tabs: [Tab, string][] = [["sheet", "Table"], ["quick", "Quick marking"], ["paste", "Paste a list"], ["check", "Check marks"], ...(setup ? [["final", "Final marks"], ["setup", "Assessment setup"]] as [Tab, string][] : [])];
  const isLocked = item ? locked.has(item.id) : false;
  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <div className={styles.tabs} role="group" aria-label="Ways to enter marks">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}{id === "check" && toCheck ? <span className={styles.count} aria-label={`${toCheck} to look at`}>{toCheck}</span> : null}
            </button>
          ))}
        </div>
        {item && !nothing && (tab === "quick" || tab === "paste") ? (
          <div className={styles.pick}>
            <label>
              Marking
              <select className={styles.box} value={item.id} onChange={(e) => setItemId(Number(e.target.value))}>
                {items.map((i) => <option key={i.id} value={i.id}>{i.title}{locked.has(i.id) ? " (closed)" : ""}</option>)}
              </select>
            </label>
            <OutOf key={`${item.id}:${item.maxMarks}`} item={item} canSet={Boolean(data.canSetUp) && !isLocked} setMax={setMax} />
          </div>
        ) : null}
      </div>
      {tab === "setup" ? setup : nothing || !item ? <p className={styles.pad}>{nothing}{setup && !item ? " Choose Assessment setup to add practicals and tests." : ""}</p> : tab === "final" ? (
        <FinalMarks data={data} courseId={courseId} post={post} onData={onData} setUp={() => setTab("setup")} />
      ) : tab === "sheet" ? (
        <FullSheet data={data} locked={locked} entryOf={entryOf} save={save} setMax={setMax} onEditStudent={onEditStudent} onDeleteStudent={onDeleteStudent} />
      ) : tab === "check" ? (
        <Checks data={data} doubts={doubts} maximums={maximums} untouched={untouched} locked={locked} save={save} mark={(id) => { setItemId(id); setTab("quick"); }} setUp={setup ? () => setTab("setup") : undefined} />
      ) : isLocked ? (
        <p className={styles.pad}>{item.title} is closed for editing. Choose another one above.</p>
      ) : tab === "quick" ? (
        <Quick key={item.id} item={item} data={data} entryOf={entryOf} save={save} />
      ) : (
        <Paste key={item.id} item={item} data={data} save={save} />
      )}
    </div>
  );
}

function OutOf({ item, canSet, setMax }: { item: MarkItem; canSet: boolean; setMax: (id: number, max: number) => Promise<string | null> }) {
  const [text, setText] = useState(String(item.maxMarks));
  async function commit() {
    if (Number(text) === item.maxMarks) return setText(String(item.maxMarks));
    const wrong = await setMax(item.id, text.trim() ? Number(text) : NaN);
    if (wrong) {
      showToast(wrong, "error");
      setText(String(item.maxMarks));
    } else showToast(`${item.title} is now out of ${Number(text)}. The marks stay as they are, and the percentages and CA are worked out again.`, "success");
  }
  if (!canSet) return <span className={styles.muted}>Out of <b>{item.maxMarks}</b></span>;
  return (
    <label>
      Out of
      <input
        className={`${styles.box} ${styles.outOf}`}
        inputMode="numeric"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      />
    </label>
  );
}

function StudentNumber({ id, typed }: { id: string; typed: string }) {
  const q = typed.trim();
  const at = /\d/.test(q) ? id.toLowerCase().lastIndexOf(q.toLowerCase()) : -1;
  return <span className={styles.id}>{at < 0 ? id : <>{id.slice(0, at)}<b>{id.slice(at, at + q.length)}</b>{id.slice(at + q.length)}</>}</span>;
}

type Saved = { student: MarkStudent; entry: Entry; before: Entry; odd: ReturnType<typeof unusualMark> };

/** One script after another: part of the number, Enter, the mark, Enter. */
function Quick({ item, data, entryOf, save }: { item: MarkItem; data: MarkSheetData; entryOf: (i: number, s: string) => Entry; save: (c: Change[]) => Promise<string | null> }) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<MarkStudent | null>(null);
  const [on, setOn] = useState(0);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const findRef = useRef<HTMLInputElement>(null);
  const markRef = useRef<HTMLInputElement>(null);

  const found = useMemo(() => findStudents(data.students, query), [data.students, query]);
  const student = chosen ?? (found.length === 1 ? found[0] : null);
  const before = student ? entryOf(item.id, student.studentId) : NO_MARK;
  const done = data.students.filter((s) => !sameEntry(entryOf(item.id, s.studentId), NO_MARK)).length;

  useEffect(() => { findRef.current?.focus(); }, []);

  function choose(s: MarkStudent) {
    setChosen(s);
    setProblem("");
    markRef.current?.focus();
  }

  async function submit(entry: Entry) {
    if (!student || busy) return;
    if (!sameEntry(entry, before)) {
      setBusy(true);
      const wrong = await save([{ itemId: item.id, studentId: student.studentId, entry }]);
      setBusy(false);
      if (wrong) return setProblem(wrong);
    }
    const odd = entry.score == null ? null : unusualFor(data, student.studentId, item, entry.score);
    setSaved((list) => [{ student, entry, before, odd }, ...list.filter((x) => x.student.studentId !== student.studentId)]);
    setQuery("");
    setChosen(null);
    setText("");
    setProblem("");
    findRef.current?.focus();
  }

  function submitText() {
    if (!student) return findRef.current?.focus();
    const read = readMark(text, item.maxMarks);
    if ("problem" in read) return setProblem(read.problem);
    if (sameEntry(read.entry, NO_MARK)) return setProblem("Type the mark first.");
    void submit(read.entry);
  }

  async function replace(x: Saved, entry: Entry) {
    const wrong = await save([{ itemId: item.id, studentId: x.student.studentId, entry }]);
    if (wrong) return showToast(wrong, "error");
    setSaved((list) => (sameEntry(entry, x.before) ? list.filter((y) => y !== x) : list.map((y) => (y === x ? { ...x, entry, odd: null } : y))));
    findRef.current?.focus();
  }

  return (
    <div className={`${styles.body} ${styles.quick}`}>
      <section className={styles.enter} aria-label="Enter a mark">
        <div className={styles.field}>
          <label htmlFor="quick-find">Student number or name</label>
          <input
            id="quick-find"
            ref={findRef}
            value={query}
            autoComplete="off"
            enterKeyHint="next"
            onChange={(e) => { setQuery(e.target.value); setChosen(null); setOn(0); setProblem(""); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setOn((n) => Math.max(0, Math.min(Math.min(found.length, 6) - 1, n + (e.key === "ArrowDown" ? 1 : -1))));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const pick = student ?? found[on];
                if (pick) choose(pick);
              }
            }}
          />
          {query && !found.length ? <p role="alert" className={styles.bad}>No student in this list fits “{query.trim()}”.</p> : !query ? <p className={`${styles.muted} ${styles.small}`}>The last few digits are enough. Press Enter to go to the mark.</p> : null}
        </div>
        {student ? (
          <div className={styles.found} role="status">
            <CheckIcon size={18} aria-hidden="true" />
            <div>
              <strong>{fullName(student)}</strong>
              <StudentNumber id={student.studentId} typed={query} />
              <span className={styles.id}>{student.group ? `, ${student.group}` : ""}{student.programme ? `, ${student.programme}` : ""}</span>
              {!sameEntry(before, NO_MARK) ? <p className={styles.warn}>Already has {readEntry(before, item.maxMarks)}. Saving replaces it.</p> : null}
            </div>
          </div>
        ) : found.length ? (
          <div>
            <ul className={styles.matches}>
              {found.slice(0, 6).map((s, i) => (
                <li key={s.userId}>
                  <button type="button" data-on={i === on} onClick={() => choose(s)}>
                    <b>{fullName(s)}</b> <StudentNumber id={s.studentId} typed={query} />
                  </button>
                </li>
              ))}
            </ul>
            {found.length > 6 ? <p className={`${styles.muted} ${styles.small}`}>{found.length - 6} more. Type another digit.</p> : null}
          </div>
        ) : null}
        <div className={styles.field}>
          <label htmlFor="quick-mark">Mark out of {item.maxMarks}</label>
          <input
            id="quick-mark"
            ref={markRef}
            className={styles.big}
            value={text}
            autoComplete="off"
            inputMode="decimal"
            enterKeyHint="done"
            aria-invalid={problem ? true : undefined}
            aria-describedby="quick-problem"
            onChange={(e) => { setText(e.target.value); setProblem(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitText(); } }}
          />
          <p id="quick-problem" role="alert" className={styles.bad}>{problem}</p>
        </div>
        <div className={styles.go}>
          <button type="button" className={styles.main} disabled={!student || busy} onClick={submitText}>Save and next <CornerDownLeftIcon size={16} aria-hidden="true" /></button>
          <button type="button" className={styles.plain} disabled={!student || busy} onClick={() => void submit({ score: null, absent: true })}>Absent</button>
        </div>
      </section>
      <section className={styles.done} aria-label="Saved marks">
        <div className={styles.progress}><strong>{done} of {data.students.length} marked</strong><span className={styles.muted}>{data.students.length - done} left</span></div>
        <div className={styles.track}><i style={{ width: `${(done / data.students.length) * 100}%` }} /></div>
        <ul className={styles.saved} aria-live="polite">
          {saved.map((x) => (
            <li key={x.student.studentId}>
              <div><strong>{fullName(x.student)}</strong><br /><span className={styles.id}>{x.student.studentId}</span></div>
              <span className={styles.num}>{readEntry(x.entry, item.maxMarks)}</span>
              <button type="button" className={styles.undo} title="Undo" aria-label={`Undo ${fullName(x.student)}`} onClick={() => void replace(x, x.before)}><Undo2Icon size={17} aria-hidden="true" /></button>
              {x.odd ? (
                <div className={styles.note}>
                  <span className={`${styles.warn} ${styles.icon}`}><TriangleAlertIcon size={15} aria-hidden="true" />Usually about {x.odd.usual}.</span>
                  {x.odd.meant != null ? <button type="button" className={styles.link} onClick={() => void replace(x, { score: x.odd?.meant ?? null, absent: false })}>Change to {x.odd.meant}</button> : null}
                  <button type="button" className={styles.link} onClick={() => setSaved((list) => list.map((y) => (y === x ? { ...x, odd: null } : y)))}>Keep {x.entry.score}</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {!saved.length ? <p className={styles.muted}>Marks you save appear here, and you can undo each one.</p> : null}
      </section>
    </div>
  );
}

/** Marks copied from a spreadsheet, with every row checked before saving. */
function Paste({ item, data, save }: { item: MarkItem; data: MarkSheetData; save: (c: Change[]) => Promise<string | null> }) {
  const [text, setText] = useState("");
  const [grid, setGrid] = useState<PastedGrid | null>(null);
  const [fixes, setFixes] = useState<Record<number, { studentId?: string; text?: string }>>({});
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => (grid ? checkPaste(grid, data, item, fixes) : []), [grid, data, item, fixes]);
  const ready = rows.filter((r) => r.status === "ready");
  const problems = rows.filter((r) => r.status === "problem").length;
  const names = useMemo(() => [...data.students].sort((a, b) => fullName(a).localeCompare(fullName(b))), [data.students]);
  const fix = (key: number, change: { studentId?: string; text?: string }) => setFixes((f) => ({ ...f, [key]: { ...f[key], ...change } }));

  function read(value: string) {
    setText(value);
    setFixes({});
    setGrid(value.trim() ? readPaste(value, data.students, item.title) : null);
  }

  async function saveReady() {
    setBusy(true);
    // The same student twice with the same mark is one change.
    const changes = new Map(ready.flatMap((r) => (r.student && r.entry ? [[r.student.studentId, { itemId: item.id, studentId: r.student.studentId, entry: r.entry }] as const] : [])));
    const wrong = await save([...changes.values()]);
    setBusy(false);
    if (wrong) return showToast(wrong, "error");
    showToast(`${plural(changes.size, "mark")} saved for ${item.title}.`, "success");
    if (!problems) read("");
  }

  if (!grid) {
    return (
      <div className={`${styles.body} ${styles.pad}`}>
        <div className={styles.field}>
          <label htmlFor="paste-marks">Copy the student numbers and marks in your spreadsheet, and paste them here</label>
          <textarea id="paste-marks" className={styles.paste} value={text} placeholder={"202304417\t72\n202301982\t55"} onChange={(e) => read(e.target.value)} />
          <p className={styles.muted}>Extra columns, such as names, are fine. You see every row before anything is saved. Write Absent for a student who did not write.</p>
        </div>
      </div>
    );
  }
  return (
    <>
      <div className={`${styles.body} ${styles.pad}`}>
        <p><strong>{plural(rows.length, "row")} pasted.</strong> <span className={styles.muted}>Nothing is saved until you press Save.</span></p>
        {grid.markColumns.length > 1 ? (
          <label className={styles.icon} style={{ marginTop: 10 }}>
            Use the marks in
            <select className={styles.box} value={grid.markColumn ?? ""} onChange={(e) => { setFixes({}); setGrid({ ...grid, markColumn: Number(e.target.value) }); }}>
              {grid.markColumns.map((c) => <option key={c.index} value={c.index}>{c.label}</option>)}
            </select>
          </label>
        ) : null}
        {grid.markColumn == null ? <p role="alert" className={styles.bad}>No marks were found. Copy the column with the marks as well.</p> : null}
        <table className={styles.table} style={{ marginTop: 14 }}>
          <thead><tr><th>In your list</th><th>Student in Studio</th><th>{item.title}</th><th>Check</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const changed = fixes[r.key] !== undefined;
              return (
                <tr key={r.key} data-bad={r.status === "problem"}>
                  <td>{r.source}</td>
                  <td>
                    {r.student && fixes[r.key]?.studentId === undefined ? fullName(r.student) : (
                      <select className={styles.box} style={{ maxWidth: 220 }} aria-label={`Student for ${r.source}`} value={r.student?.studentId ?? ""} onChange={(e) => fix(r.key, { studentId: e.target.value })}>
                        <option value="">Choose a student</option>
                        {names.map((s) => <option key={s.userId} value={s.studentId}>{fullName(s)}, {s.studentId}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    {r.status === "problem" || changed ? (
                      <input className={`${styles.box} ${styles.markBox}`} aria-label={`Mark for ${r.source}`} value={r.text} onChange={(e) => fix(r.key, { text: e.target.value })} />
                    ) : <b>{r.entry ? readEntry(r.entry, item.maxMarks) : ""}</b>}
                  </td>
                  <td>
                    {r.status === "problem" ? <span className={`${styles.warn} ${styles.icon}`}><TriangleAlertIcon size={15} aria-hidden="true" />{r.problem}</span>
                      : r.status === "empty" ? <span className={styles.muted}>No mark, left out</span>
                      : r.status === "same" ? <span className={styles.muted}>Already saved</span>
                      : <span className={`${styles.ok} ${styles.icon}`}><CheckIcon size={15} aria-hidden="true" />{sameEntry(r.before, NO_MARK) ? "Ready" : `Replaces ${showEntry(r.before)}`}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className={styles.foot}>
        <span className={styles.muted}>{problems ? `${plural(problems, "row needs", "rows need")} you, and will be left out until fixed.` : ""}</span>
        <button type="button" className={styles.plain} onClick={() => read("")}>Start again</button>
        <button type="button" className={styles.main} disabled={!ready.length || busy} onClick={() => void saveReady()}>{busy ? "Saving…" : `Save ${plural(ready.length, "mark")}`}</button>
      </div>
    </>
  );
}

/** Marks already saved that deserve a second look. */
function Checks({ data, doubts, maximums, untouched, locked, save, mark, setUp }: {
  data: MarkSheetData;
  doubts: ReturnType<typeof doubtfulMarks>;
  maximums: ReturnType<typeof doubtfulMaximums>;
  untouched: MarkItem[];
  locked: Set<number>;
  save: (c: Change[]) => Promise<string | null>;
  mark: (itemId: number) => void;
  setUp?: () => void;
}) {
  const missing = useMemo(() => missingMarks(data), [data]);
  return (
    <div className={`${styles.body} ${styles.pad}`}>
      <div className={styles.checks}>
        {!doubts.length && !maximums.length && !missing.length && !untouched.length ? <p className={styles.icon}><CheckIcon size={18} aria-hidden="true" className={styles.ok} />Every saved mark looks right.</p> : null}
        {doubts.length || maximums.length ? (
          <section>
            <h3>Marks that look wrong</h3>
            <ul>
              {maximums.map(({ item, highest }) => (
                <li key={`max-${item.id}`}>
                  <div><strong>{item.title}</strong><p>The highest mark is {highest}, but it is set as out of {item.maxMarks}. Check “Out of”.</p></div>
                  {!locked.has(item.id) ? <button type="button" className={styles.link} onClick={() => mark(item.id)}>Open {item.title}</button> : null}
                </li>
              ))}
              {doubts.map((d) => (
                <li key={`${d.item.id}:${d.student.studentId}`}>
                  <div>
                    <strong>{fullName(d.student)}</strong> <span className={styles.id}>{d.student.studentId}</span>
                    <p>{d.item.title}: <b>{d.impossible ? d.score : readEntry({ score: d.score, absent: false }, d.item.maxMarks)}</b>. <span className={d.impossible ? styles.bad : styles.muted}>{d.reason}</span></p>
                  </div>
                  {locked.has(d.item.id) ? <span className={styles.muted}>Closed for editing</span> : <CheckFix key={d.score} doubt={d} save={save} />}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {untouched.length ? (
          <section>
            <h3>Nobody has a mark here</h3>
            <p className={styles.muted}>Until marks are entered, {untouched.length === 1 ? "this counts" : "these count"} as zero and {untouched.length === 1 ? "pulls" : "pull"} every CA down.{setUp ? " If you are not using it, remove it in Assessment setup, or let blank marks be left out." : ""}</p>
            <ul>
              {untouched.map((item) => (
                <li key={item.id}>
                  <div><strong>{item.title}</strong></div>
                  {setUp ? <button type="button" className={styles.link} onClick={setUp}>Open Assessment setup</button> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {missing.length ? (
          <section>
            <h3>No mark yet</h3>
            <p className={styles.muted}>Most of the class has a mark here, but these students don’t. {data.rule.blanks === "zero" ? "An empty mark counts as zero in CA." : "An empty mark is left out of CA."}</p>
            <ul>
              {missing.map(({ item, students }) => (
                <li key={item.id}>
                  <div><strong>{item.title}</strong><p>{students.map(fullName).join(", ")}</p></div>
                  {!locked.has(item.id) ? <button type="button" className={styles.link} onClick={() => mark(item.id)}>Add {students.length === 1 ? "it" : "them"}</button> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function CheckFix({ doubt, save }: { doubt: ReturnType<typeof doubtfulMarks>[number]; save: (c: Change[]) => Promise<string | null> }) {
  const [text, setText] = useState(String(doubt.meant ?? doubt.score));
  const [busy, setBusy] = useState(false);
  async function submit() {
    const read = readMark(text, doubt.item.maxMarks);
    if ("problem" in read) return showToast(read.problem, "error");
    setBusy(true);
    const wrong = await save([{ itemId: doubt.item.id, studentId: doubt.student.studentId, entry: read.entry }]);
    setBusy(false);
    showToast(wrong ?? `${fullName(doubt.student)}: ${showEntry(read.entry) || "no mark"} saved.`, wrong ? "error" : "success");
  }
  return (
    <form className={styles.icon} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <input className={`${styles.box} ${styles.markBox}`} aria-label={`${doubt.item.title} mark for ${fullName(doubt.student)}`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="submit" className={styles.link} disabled={busy || text.trim() === String(doubt.score)}>Save</button>
    </form>
  );
}

function FullSheet({ data, locked, entryOf, save, setMax, onEditStudent, onDeleteStudent }: {
  data: MarkSheetData;
  locked: Set<number>;
  entryOf: (i: number, s: string) => Entry;
  save: (c: Change[]) => Promise<string | null>;
  setMax: (id: number, max: number) => Promise<string | null>;
  onEditStudent?: (s: MarkStudent) => void;
  onDeleteStudent?: (s: MarkStudent) => void;
}) {
  const [search, setSearch] = useState("");
  // What to show: everything, one kind, or a single item's id.
  const [show, setShow] = useState("all");
  const [group, setGroup] = useState("");
  const [editing, setEditing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const query = useDeferredValue(search);
  const groups = useMemo(() => [...new Set(data.students.flatMap((s) => (s.group ? [s.group] : [])))], [data.students]);
  const shown = useMemo(
    () => filterStudents(group ? data.students.filter((s) => s.group === group) : data.students, query),
    [data.students, group, query]
  );
  const all = show === "all";
  const pick = (items: MarkItem[]) => (all ? items : items.filter((i) => i.kind === show || String(i.id) === show));
  const work = pick(data.items.filter((i) => i.kind !== "exam"));
  const exams = pick(data.items.filter((i) => i.kind === "exam"));
  const capped = all ? work.filter((i) => i.cap != null) : [];
  const only = data.items.find((i) => String(i.id) === show);
  const ruleWords = useMemo(() => describeRule(data.items, data.rule), [data.items, data.rule]);

  // Tab goes to the next box, as in any form. Enter and the arrows go down.
  const move = useCallback((row: number, itemId: number, by: number): boolean => {
    const next = boxRef.current?.querySelector<HTMLInputElement>(`input[data-row="${row + by}"][data-item="${itemId}"]`);
    next?.focus();
    next?.select();
    return Boolean(next);
  }, []);
  const head = (i: MarkItem) => <th key={i.id} scope="col">{i.title}<small>{locked.has(i.id) ? "closed" : i.maxMarks === 100 ? "percentage" : `out of ${i.maxMarks}`}</small></th>;
  const cell = (i: MarkItem, s: MarkStudent, row: number) => {
    const entry = entryOf(i.id, s.studentId);
    return <td key={i.id}><Cell key={showEntry(entry)} item={i} student={s} entry={entry} row={row} locked={locked.has(i.id)} save={save} move={move} /></td>;
  };
  const kinds = KINDS.flatMap((kind) => {
    const items = data.items.filter((i) => i.kind === kind);
    return items.length ? [[kind, KIND_NAMES[kind].many, items] as const] : [];
  });
  return (
    <>
      <div className={styles.sheetTools}>
        <input className={styles.box} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a name or part of a number" aria-label="Find a student" />
        {groups.length > 1 ? (
          <select className={styles.box} aria-label="Group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">All groups</option>
            {groups.map((g) => <option key={g}>{g}</option>)}
          </select>
        ) : null}
        <select className={styles.box} aria-label="Marks to show" value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">All marks</option>
          {kinds.map(([id, label, items]) => (
            <optgroup key={id} label={label}>
              {items.length > 1 ? <option value={id}>All {label.toLowerCase()}</option> : null}
              {items.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
            </optgroup>
          ))}
        </select>
        {only ? <span className={styles.pick}><OutOf key={`${only.id}:${only.maxMarks}`} item={only} canSet={Boolean(data.canSetUp) && !locked.has(only.id)} setMax={setMax} /></span> : null}
        <span className={styles.muted} role="status">{search.trim() || group ? `${shown.length} of ${plural(data.students.length, "student")}` : plural(data.students.length, "student")}</span>
        {onEditStudent || onDeleteStudent ? <button type="button" className={styles.link} aria-pressed={editing} onClick={() => setEditing((v) => !v)}>{editing ? "Done" : "Edit students"}</button> : null}
      </div>
      <div className={styles.sheet} ref={boxRef}>
        <table>
          <thead>
            <tr>
              <th scope="col">Student</th>
              {work.map(head)}
              {capped.map((i) => <th key={`cap-${i.id}`} scope="col">{i.title} capped<small>at {i.cap}%</small></th>)}
              {all ? <th scope="col" title={ruleWords}>CA<small>percentage</small></th> : null}
              {exams.map(head)}
              {all && data.final ? <th scope="col">Final<small>percentage</small></th> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((s, row) => {
              const ca = all ? workOutCa(data.items, (i) => entryOf(i.id, s.studentId), data.rule).ca : null;
              const final = all && data.final ? workOutFinal(data.items, (i) => entryOf(i.id, s.studentId), data.rule, data.final) : null;
              const short = ca != null && data.rule.needed != null && Number(formatCa(ca)) < data.rule.needed;
              return (
                <tr key={s.userId}>
                  <td>
                    <strong>{fullName(s)}</strong>
                    <br />
                    <span className={styles.id}>{s.studentId}{s.group ? `, ${s.group}` : ""}{s.programme ? `, ${s.programme}` : ""}</span>
                    {editing && onEditStudent ? <button type="button" className={styles.undo} style={{ display: "inline-grid", height: 26, width: 30 }} title="Edit student details" aria-label={`Edit ${fullName(s)}`} onClick={() => onEditStudent(s)}><PencilIcon size={13} aria-hidden="true" /></button> : null}
                    {editing && onDeleteStudent ? <button type="button" className={styles.undo} style={{ display: "inline-grid", height: 26, width: 30 }} title="Delete student" aria-label={`Delete ${fullName(s)}`} onClick={() => onDeleteStudent(s)}><Trash2Icon size={13} aria-hidden="true" /></button> : null}
                  </td>
                  {work.map((i) => cell(i, s, row))}
                  {capped.map((i) => <td key={`cap-${i.id}`} className={styles.derived}>{formatCa(countedPercent(i, entryOf(i.id, s.studentId)) ?? 0)}</td>)}
                  {all ? <td className={styles.derived}>{ca == null ? "" : formatCa(ca)}{short ? <small className={styles.short}>under {data.rule.needed}</small> : null}</td> : null}
                  {exams.map((i) => cell(i, s, row))}
                  {final ? <td className={styles.derived}>{final.final ?? ""}{final.final != null && final.outcome !== "pass" ? <small className={styles.short}>{OUTCOMES[final.outcome].split(",")[0]}</small> : null}</td> : null}
                </tr>
              );
            })}
          </tbody>
        </table>
        {all && shown.length ? <p className={styles.ruleWords}><b>CA:</b> {ruleWords}</p> : null}
        {!shown.length ? <p className={styles.pad}>No student {group ? `in ${group} ` : ""}fits “{search.trim()}”.</p> : null}
      </div>
    </>
  );
}

/** Drawn again only when its own mark changes: a class has thousands of these. */
const Cell = memo(function Cell({ item, student, entry, row, locked, save, move }: {
  item: MarkItem; student: MarkStudent; entry: Entry; row: number; locked: boolean;
  save: (c: Change[]) => Promise<string | null>;
  move: (row: number, itemId: number, by: number) => boolean;
}) {
  const saved = showEntry(entry);
  const [text, setText] = useState(saved);
  const [problem, setProblem] = useState("");

  // Saved on leaving the box, and only when it changed.
  async function leave() {
    if (text.trim() === saved) return setProblem("");
    const read = readMark(text, item.maxMarks);
    if ("problem" in read) {
      setProblem(read.problem);
      return showToast(`${fullName(student)}, ${item.title}: ${read.problem} It was not saved.`, "error");
    }
    if (sameEntry(read.entry, entry)) return setText(saved);
    const wrong = await save([{ itemId: item.id, studentId: student.studentId, entry: read.entry }]);
    if (wrong) {
      setProblem(wrong);
      showToast(wrong, "error");
    }
  }
  // The mark as it is saved, not while it is being typed.
  const percent = item.maxMarks !== 100 && text.trim() === saved ? toPercent(entry.score, item.maxMarks) : null;
  return (
    <>
    <input
      value={text}
      disabled={locked}
      inputMode="decimal"
      autoComplete="off"
      data-row={row}
      data-item={item.id}
      aria-label={`${item.title}, ${fullName(student)}`}
      aria-invalid={problem ? true : undefined}
      title={problem || undefined}
      onChange={(e) => { setText(e.target.value); setProblem(""); }}
      onBlur={() => void leave()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          if (!move(row, item.id, e.key === "ArrowUp" || e.shiftKey ? -1 : 1)) e.currentTarget.blur();
        } else if (e.key === "Escape" && (text !== saved || problem)) {
          // Puts the saved mark back, and keeps the window open.
          e.preventDefault();
          e.stopPropagation();
          setText(saved);
          setProblem("");
        }
      }}
    />
    {item.maxMarks !== 100 ? <span className={`${styles.percent} ${percent != null && percent > 100 ? styles.bad : ""}`}>{percent == null ? "" : percent > 100 ? "too high" : `${formatCa(percent)}%`}</span> : null}
    </>
  );
}, (a, b) => a.item === b.item && a.student === b.student && a.row === b.row && a.locked === b.locked && a.save === b.save && sameEntry(a.entry, b.entry));
