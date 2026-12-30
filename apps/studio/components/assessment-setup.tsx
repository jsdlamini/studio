"use client";

import { useMemo, useState } from "react";
import { showToast } from "@wiserfiles/ui/toast";
import { PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react";
import type { MarkSheetData } from "@/components/mark-entry";
import shared from "@/components/mark-entry.module.css";
import styles from "@/components/assessment-setup.module.css";
import { describeRule, formatCa, KIND_NAMES, KINDS, MAX_OF_A_KIND, schemeProblem, workOutCa, type AssessKind, type CaPart, type CaRule, type Take } from "@/lib/assessment-ca";

type DraftItem = { key: string; id: number | null; order: number | null; kind: AssessKind; title: string; maxMarks: number; cap: number | null; share: number };
export type SetupDraft = { items: DraftItem[]; rule: CaRule };
type Removing = { titles: string[]; marks: number };

const COUNTING = KINDS.filter((k) => k !== "exam");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Keeps the shares in step with what there is: one for each kind, and never
 *  "the best 2" of a single test. */
function tidy(draft: SetupDraft): SetupDraft {
  const parts = COUNTING.flatMap((kind): CaPart[] => {
    const n = draft.items.filter((i) => i.kind === kind).length;
    if (!n) return [];
    const part = draft.rule.parts.find((p) => p.kind === kind) ?? { kind, weight: 0, take: "all" as Take, count: 1 };
    if (part.take === "drop" && n < 2) return [{ ...part, take: "all", count: 1 }];
    // Only trims what no longer fits. An empty box stays empty while typing.
    const most = part.take === "drop" ? n - 1 : n;
    return [part.count > most ? { ...part, count: most } : part];
  });
  return { ...draft, rule: { ...draft.rule, parts } };
}

const start = (data: MarkSheetData): SetupDraft =>
  tidy({ rule: data.rule, items: data.items.map((i) => ({ key: String(i.id), id: i.id, order: i.order, kind: i.kind, title: i.title, maxMarks: i.maxMarks, cap: i.cap, share: i.share })) });

type Way = "best" | "all" | "drop" | "each" | "total";
const WAYS: [Way, string, string][] = [
  ["best", "Best tests, and everything else", "For example the best 2 tests out of 3, and all the practicals."],
  ["all", "Everything counts", "The average of each kind, with a share for each."],
  ["drop", "Leave out the lowest", "Each student’s weakest one of each kind is dropped."],
  ["each", "A share for each one", "Test 1 counts 20%, Test 2 counts 30%, and so on."],
  ["total", "Add up all the marks", "Work out of 50 counts five times as much as work out of 10."],
];

function wayOf(rule: CaRule): Way {
  if (rule.method !== "parts") return rule.method;
  return rule.parts.some((p) => p.take === "best") ? "best" : rule.parts.some((p) => p.take === "drop") ? "drop" : "all";
}

function switchTo(draft: SetupDraft, way: Way): SetupDraft {
  const { rule, items } = draft;
  const of = (kind: AssessKind) => items.filter((i) => i.kind === kind).length;
  if (way === "total") return { items, rule: { ...rule, method: "total" } };
  if (way === "each") {
    // Starts from the shares there are now, split evenly within each kind.
    const fresh = items.every((i) => !i.share);
    const left = new Map(rule.parts.map((p) => [p.kind, { weight: p.weight || 0, n: of(p.kind) }]));
    return {
      rule: { ...rule, method: "each" },
      items: !fresh ? items : items.map((i) => {
        const part = left.get(i.kind);
        if (!part?.n) return i;
        const share = Number((part.weight / part.n).toFixed(1));
        left.set(i.kind, { weight: part.weight - share, n: part.n - 1 });
        return { ...i, share };
      }),
    };
  }
  const parts = rule.parts.map((p): CaPart => {
    const n = of(p.kind);
    if (way === "best" && p.kind === (of("test") ? "test" : p.kind) && n > 1) return { ...p, take: "best", count: Math.min(2, n - 1) };
    if (way === "drop" && n > 1) return { ...p, take: "drop", count: 1 };
    return { ...p, take: "all", count: 1 };
  });
  return { items, rule: { ...rule, method: "parts", parts } };
}

/** A number box that lets people type freely. Empty is NaN, or null when that is allowed. */
export function NumberBox({ value, onChange, label, suffix }: { value: number | null; onChange: (n: number) => void; label: string; suffix?: string }) {
  const show = (v: number | null) => (v == null || Number.isNaN(v) ? "" : String(v));
  const read = (t: string) => (t.trim() ? Number(t.replace(",", ".")) : NaN);
  const [text, setText] = useState(show(value));
  const shown = Object.is(read(text), value ?? NaN) ? text : show(value);
  return (
    <span className={styles.number}>
      <input className={`${shared.box} ${styles.smallBox}`} aria-label={label} inputMode="decimal" autoComplete="off" value={shown}
        onChange={(e) => { const t = e.target.value; if (/^\d*[.,]?\d*$/.test(t)) { setText(t); onChange(read(t)); } }} />
      {suffix}
    </span>
  );
}

/** What the course assesses and how CA comes out of it, for its teacher and
 *  admins. Shows what a change does to the class before it is saved. */
export default function AssessmentSetup({ groupId, courseId, data, draft, setDraft, onSaved }: {
  groupId: string;
  courseId?: number;
  data: MarkSheetData;
  draft: SetupDraft | null;
  setDraft: (d: SetupDraft | null) => void;
  onSaved: (sheet: MarkSheetData) => void;
}) {
  const first = useMemo(() => start(data), [data]);
  const now = draft ?? first;
  const { items, rule } = now;
  const [removing, setRemoving] = useState<Removing | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const locked = new Set(data.lockedItemIds);
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(first);
  const wrong = schemeProblem(items, rule);

  function set(next: SetupDraft) {
    setRemoving(null);
    setProblem("");
    setDraft(tidy(next));
  }
  const setRule = (change: Partial<CaRule>) => set({ items, rule: { ...rule, ...change } });
  const setItem = (key: string, change: Partial<DraftItem>) => set({ rule, items: items.map((i) => (i.key === key ? { ...i, ...change } : i)) });
  const setPart = (kind: AssessKind, change: Partial<CaPart>) => setRule({ parts: rule.parts.map((p) => (p.kind === kind ? { ...p, ...change } : p)) });

  function add(kind: AssessKind) {
    const same = items.filter((i) => i.kind === kind);
    const names = new Set(items.map((i) => i.title.trim().toLowerCase()));
    let n = same.length + 1;
    while (names.has(`${KIND_NAMES[kind].one} ${n}`.toLowerCase())) n += 1;
    const maxMarks = same.at(-1)?.maxMarks ?? KIND_NAMES[kind].maxMarks;
    let key = items.length;
    while (items.some((i) => i.key === `new-${key}`)) key += 1;
    const item: DraftItem = { key: `new-${key}`, id: null, order: null, kind, title: `${KIND_NAMES[kind].one} ${n}`, maxMarks, cap: null, share: 0 };
    set({ rule, items: KINDS.flatMap((k) => (k === kind ? [...same, item] : items.filter((i) => i.kind === k))) });
  }

  const marks = useMemo(() => new Map(data.marks.map((m) => [`${m.itemId}:${m.studentId}`, m])), [data.marks]);
  const counted = useMemo(() => {
    const out = new Map<number, number>();
    for (const m of data.marks) if (m.score != null || m.absent) out.set(m.itemId, (out.get(m.itemId) ?? 0) + 1);
    return out;
  }, [data.marks]);
  /** Puts back what was removed with its marks, and leaves the other changes. */
  function putBack() {
    const has = new Set(items.map((i) => i.key));
    const all = [...items, ...first.items.filter((i) => !has.has(i.key) && i.id != null && counted.get(i.id))];
    set({ rule, items: KINDS.flatMap((k) => all.filter((i) => i.kind === k).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))) });
  }

  const effect = useMemo(() => {
    if (wrong || !data.students.length) return null;
    const round = (n: number | null) => (n == null ? null : Number(formatCa(n)));
    const rows = data.students.map((s) => {
      const of = (id: number | null) => (id == null ? null : marks.get(`${id}:${s.studentId}`));
      const after = workOutCa(items, (i) => of(i.id), rule);
      return { s, before: round(workOutCa(data.items, (i) => of(i.id), data.rule).ca), after: round(after.ca), lines: after.lines, done: items.filter((i) => of(i.id)?.score != null).length };
    });
    const mean = (n: (number | null)[]) => { const v = n.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return {
      before: mean(rows.map((r) => r.before)),
      after: mean(rows.map((r) => r.after)),
      differ: rows.filter((r) => r.before !== r.after).length,
      short: rule.needed == null ? null : rows.filter((r) => r.after != null && r.after < (rule.needed as number)).length,
      // The student with the most marks shows the sum best.
      example: rows.reduce((a, b) => (b.done > a.done ? b : a)),
    };
  }, [data, items, rule, marks, wrong]);

  async function save(deleteMarks?: number) {
    setBusy(true);
    setProblem("");
    try {
      const res = await fetch("/api/groups/assess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groupId, courseId, scheme: { version: data.schemeVersion, items: items.map(({ kind, order, title, maxMarks, cap, share }) => ({ kind, order, title, maxMarks, cap, share })), rule, deleteMarks } }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string; removing?: Removing; sheet?: MarkSheetData } | null;
      if (res.ok && json?.sheet) {
        showToast("Assessment setup saved, and CA worked out again.", "success");
        return onSaved(json.sheet);
      }
      if (json?.removing) setRemoving(json.removing);
      else setProblem(json?.error || "That was not saved. Try again.");
    } catch {
      setProblem("That was not saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const kinds = KINDS.filter((k) => items.some((i) => i.kind === k));
  const counting = kinds.filter((k) => k !== "exam");
  const each = rule.method === "each";
  const sum = each ? items.filter((i) => i.kind !== "exam").reduce((a, i) => a + (i.share || 0), 0) : rule.parts.reduce((a, p) => a + (p.weight || 0), 0);
  const way = wayOf(rule);

  return (
    <>
      <div className={`${shared.body} ${styles.setup}`}>
        <section aria-labelledby="setup-what">
          <h3 id="setup-what">What you assess</h3>
          <p className={shared.muted}>The same for every group in the course. Changing what something is out of never changes a mark, only its percentage.</p>
          {kinds.map((kind) => {
            const own = items.filter((i) => i.kind === kind);
            return (
              <div key={kind} className={styles.kind} role="group" aria-label={KIND_NAMES[kind].many}>
                <div className={styles.kindHead}>
                  <h4>{KIND_NAMES[kind].many} <span className={shared.muted}>{own.length}</span></h4>
                  <button type="button" className={styles.add} disabled={own.length >= MAX_OF_A_KIND} onClick={() => add(kind)}><PlusIcon size={15} aria-hidden="true" />Add {KIND_NAMES[kind].one.toLowerCase()}</button>
                </div>
                <ul>
                  {own.map((i) => {
                    const closed = i.id != null && locked.has(i.id);
                    const n = i.id == null ? 0 : counted.get(i.id) ?? 0;
                    return (
                      <li key={i.key} className={styles.item}>
                        <input className={`${shared.box} ${styles.name}`} aria-label={`Name of ${i.title}`} maxLength={40} value={i.title} onChange={(e) => setItem(i.key, { title: e.target.value })} />
                        <span className={styles.scoring}>
                          <select className={shared.box} aria-label={`How ${i.title} is marked`} disabled={closed} value={i.maxMarks === 100 ? "percent" : "marks"} onChange={(e) => setItem(i.key, { maxMarks: e.target.value === "percent" ? 100 : KIND_NAMES[kind].maxMarks === 100 ? 50 : KIND_NAMES[kind].maxMarks })}>
                            <option value="percent">Percentage</option>
                            <option value="marks">Marks out of</option>
                          </select>
                          {i.maxMarks !== 100 ? (closed ? <b>{i.maxMarks}</b> : <NumberBox label={`${i.title} is out of`} value={i.maxMarks} onChange={(maxMarks) => setItem(i.key, { maxMarks })} />) : null}
                        </span>
                        {kind === "exam" ? null : i.cap == null ? (
                          <button type="button" className={styles.full} title="Set the most it can count, for a make-up test for example" aria-label={`${i.title} counts in full. Set a limit`} onClick={() => setItem(i.key, { cap: 50 })}>Counts in full</button>
                        ) : (
                          <label className={styles.cap}>
                            Counts up to <NumberBox label={`The most ${i.title} can count, in percent`} value={i.cap} suffix="%" onChange={(cap) => setItem(i.key, { cap: cap === 100 ? null : cap })} />
                          </label>
                        )}
                        <span className={`${shared.muted} ${styles.marks}`}>{closed ? "closed for editing" : n ? plural(n, "mark") : "no marks yet"}</span>
                        <button type="button" className={shared.undo} disabled={closed} title={closed ? "Closed for editing" : `Remove ${i.title}`} aria-label={`Remove ${i.title}`} onClick={() => set({ rule, items: items.filter((x) => x.key !== i.key) })}><Trash2Icon size={16} aria-hidden="true" /></button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <div className={styles.more}>
            {KINDS.filter((k) => !kinds.includes(k)).map((k) => <button key={k} type="button" className={styles.add} onClick={() => add(k)}><PlusIcon size={15} aria-hidden="true" />{KIND_NAMES[k].many}</button>)}
          </div>
        </section>

        {counting.length ? (
          <section aria-labelledby="setup-ca">
            <h3 id="setup-ca">How CA is worked out</h3>
            <p className={shared.muted}>Every mark is turned into a percentage first. Exams are kept apart from CA.</p>
            <div className={styles.ways} role="radiogroup" aria-labelledby="setup-ca">
              {WAYS.map(([id, label, note]) => (
                <label key={id} data-on={way === id}>
                  <input type="radio" name="ca-way" checked={way === id} onChange={() => set(switchTo(now, id))} />
                  <span><b>{label}</b><small>{note}</small></span>
                </label>
              ))}
            </div>
            {rule.method === "parts" ? (
              <ul className={styles.parts}>
                {rule.parts.map((p) => {
                  const n = items.filter((i) => i.kind === p.kind).length;
                  const many = KIND_NAMES[p.kind].many;
                  return (
                    <li key={p.kind}>
                      <b>{n === 1 ? KIND_NAMES[p.kind].one : many}</b>
                      <span className={styles.take}>
                        {n > 1 ? (
                          <select className={shared.box} aria-label={`Which ${many.toLowerCase()} count`} value={p.take} onChange={(e) => setPart(p.kind, { take: e.target.value as Take, count: e.target.value === "best" ? Math.min(2, n - 1) : 1 })}>
                            <option value="all">All {n} count</option>
                            <option value="best">Only the best</option>
                            <option value="drop">Leave out the lowest</option>
                          </select>
                        ) : <span className={shared.muted}>There is one, and it counts</span>}
                        {n > 1 && p.take !== "all" ? <NumberBox label={`How many ${many.toLowerCase()}`} value={p.count} suffix={`of ${n}`} onChange={(count) => setPart(p.kind, { count })} /> : null}
                      </span>
                      <span className={styles.weight}><NumberBox label={`Share of CA for ${many.toLowerCase()}`} value={p.weight} suffix="% of CA" onChange={(weight) => setPart(p.kind, { weight })} /></span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {each ? (
              <ul className={`${styles.parts} ${styles.shares}`}>
                {items.filter((i) => i.kind !== "exam").map((i) => (
                  <li key={i.key}>
                    <b>{i.title}</b>
                    <NumberBox label={`Share of CA for ${i.title}`} value={i.share} suffix="% of CA" onChange={(share) => setItem(i.key, { share })} />
                  </li>
                ))}
              </ul>
            ) : null}
            {rule.method !== "total" ? <p className={Math.abs(sum - 100) < 0.05 ? styles.sum : `${styles.sum} ${shared.warn}`}>The shares make {formatCa(sum)}%{Math.abs(sum - 100) < 0.05 ? "" : ", and need to make 100%"}.</p> : null}
            <div className={styles.options}>
              <label>
                A mark not entered yet
                <select className={shared.box} value={rule.blanks} onChange={(e) => setRule({ blanks: e.target.value as CaRule["blanks"] })}>
                  <option value="zero">counts as zero</option>
                  <option value="skip">is left out until you enter it</option>
                </select>
              </label>
              <label>
                <input type="checkbox" checked={rule.needed != null} onChange={(e) => setRule({ needed: e.target.checked ? 40 : null })} />
                Students need a certain CA to sit the exam
              </label>
              {rule.needed != null ? <NumberBox label="CA needed to sit the exam" value={rule.needed} suffix="%" onChange={(needed) => setRule({ needed })} /> : null}
            </div>
            <p className={shared.muted}>Absent always counts as zero.</p>
          </section>
        ) : null}

        {effect && counting.length ? (
          <section aria-labelledby="setup-effect" className={styles.effect}>
            <h3 id="setup-effect">What this gives</h3>
            <p>{describeRule(items, rule)}</p>
            <p>
              {changed && effect.differ
                ? <>CA changes for <b>{plural(effect.differ, "student")}</b>. The average goes from {effect.before == null ? "nothing" : `${formatCa(effect.before)}%`} to <b>{effect.after == null ? "nothing" : `${formatCa(effect.after)}%`}</b>.</>
                : effect.after == null ? "There are no marks to work CA out from yet." : <>The average CA is <b>{formatCa(effect.after)}%</b>.{changed ? " No student’s CA changes." : ""}</>}
              {effect.short ? <> <b>{plural(effect.short, "student")}</b> {effect.short === 1 ? "is" : "are"} under the {rule.needed}% needed for the exam.</> : null}
            </p>
            {effect.example.done && effect.example.after != null ? (
              <p className={shared.muted}>
                {effect.example.s.name} {effect.example.s.surname}: {rule.method === "total" ? "all marks together" : effect.example.lines.map((l) => `${l.label} ${formatCa(l.value)}% × ${formatCa(l.weight)}`).join(" + ")} = CA {effect.example.after}%.
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
      <div className={shared.foot}>
        {removing ? (
          <>
            <span className={`${shared.bad} ${shared.icon}`} role="alert"><TriangleAlertIcon size={16} aria-hidden="true" /><span>{removing.titles.join(", ")} {removing.titles.length === 1 ? "has" : "have"} {plural(removing.marks, "mark")}. Removing {removing.titles.length === 1 ? "it" : "them"} deletes {removing.marks === 1 ? "that mark" : "those marks"}, and that can’t be undone.</span></span>
            <button type="button" className={shared.plain} disabled={busy} onClick={putBack}>Keep them</button>
            <button type="button" className={`${shared.main} ${styles.danger}`} disabled={busy} onClick={() => void save(removing.marks)}>Delete {plural(removing.marks, "mark")} and save</button>
          </>
        ) : (
          <>
            <span role="status" className={problem || (changed && wrong) ? shared.bad : shared.muted}>{problem || (changed ? wrong ?? "Not saved yet." : "")}</span>
            <button type="button" className={shared.plain} disabled={!changed || busy} onClick={() => { setDraft(null); setProblem(""); }}>Undo changes</button>
            <button type="button" className={shared.main} disabled={!changed || Boolean(wrong) || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save setup"}</button>
          </>
        )}
      </div>
    </>
  );
}
