"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@wiserfiles/ui/button";
import { showToast } from "@wiserfiles/ui/toast";
import { KIND_NAMES, KINDS, type AssessKind } from "@/lib/assessment-ca";
import { Card, field, linkButton, Table, useLoad, Waiting } from "./parts";

/** One setting: what is saved, what is on the screen, and the way between them. */
function useSetting<T>(url: string, read: (body: Record<string, unknown>) => T, write: (value: T) => unknown) {
  const { data, error, reload } = useLoad<Record<string, unknown>>(url);
  const [draft, setDraft] = useState<T | null>(null);
  const [saved, setSaved] = useState<T | null>(null);
  const [saving, setSaving] = useState(false);
  const stored = saved ?? (data ? read(data) : null);
  const value = draft ?? stored;
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(stored);

  async function save() {
    if (value === null) return;
    setSaving(true);
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(write(value)) });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(body?.error);
      // Some answers hold the value as it was stored, tidied up.
      setSaved((body && read(body)) ?? value);
      setDraft(null);
      showToast("Saved");
    } catch (e) {
      showToast((e instanceof Error && e.message) || "Not saved. Try again.", "error");
    } finally {
      setSaving(false);
    }
  }
  return { data, value, set: setDraft, changed, saving, save, error, reload };
}

function SettingCard({ title, note, setting, invalid, children }: { title: string; note: string; setting: Omit<ReturnType<typeof useSetting<unknown>>, "set">; invalid?: string; children: ReactNode }) {
  return (
    <Card title={title} note={note} actions={setting.value === null ? null : (
      <div className="flex items-center gap-3">
        {setting.changed ? <span role="status" className="text-sm text-muted-foreground">{invalid || "Not saved yet"}</span> : null}
        <Button size="lg" onClick={() => void setting.save()} disabled={!setting.changed || setting.saving || Boolean(invalid)}>{setting.saving ? "Saving…" : "Save"}</Button>
      </div>
    )}>
      {setting.value === null ? <Waiting error={setting.error} reload={setting.reload} /> : children}
    </Card>
  );
}

const box = "size-5 accent-[var(--accent)] disabled:opacity-40";

export default function SettingsTab() {
  return (
    <>
      <MarksSetting />
      <WindowsSetting />
      <DomainsSetting />
      <QuotaSetting />
      <ButtonsSetting />
      <Marketing />
    </>
  );
}

const ROLES = [["user", "User"], ["assistant", "Assistant"], ["admin", "Admin"]] as const;
type ButtonConfig = Record<(typeof ROLES)[number][0], Record<string, boolean>>;
const BUTTONS = [
  ["newProject", "New project"], ["learn", "Learn to code"], ["contests", "Contests"], ["groups", "Practical groups"], ["scores", "View my assessment scores"],
  ["assessClass", "Assess whole class"], ["editStudent", "Edit student details"], ["deleteStudent", "Delete student"],
];

function ButtonsSetting() {
  const s = useSetting<ButtonConfig | null>("/api/studio-buttons", (d) => (d.config as ButtonConfig | undefined) ?? null, (config) => ({ config }));
  const config = s.value;
  return (
    <SettingCard title="Buttons on the home page" note="Which buttons each kind of person sees" setting={s}>
      {config ? (
        <Table narrow head={["Button", ...ROLES.map(([, name]) => name)]}>
          {BUTTONS.map(([key, label]) => (
            <tr key={key}>
              <td>{label}</td>
              {ROLES.map(([role, name]) => <td key={role}><input type="checkbox" className={box} aria-label={`${label}, for ${name}`} checked={Boolean(config[role][key])} onChange={() => s.set({ ...config, [role]: { ...config[role], [key]: !config[role][key] } })} /></td>)}
            </tr>
          ))}
        </Table>
      ) : null}
    </SettingCard>
  );
}

type Marks = { hiddenKinds: string[]; hiddenSessions: { kind: string; order: number }[]; hiddenCa: boolean; hiddenTest3Capped: boolean; hiddenExam: boolean };
type Item = { kind: AssessKind; order: number; title: string };

function MarksSetting() {
  const s = useSetting<Marks | null>("/api/student-marks-visibility", (d) => (d.config as Marks | undefined) ?? null, (config) => ({ config }));
  const c = s.value;
  const kindHidden = (kind: string) => c?.hiddenKinds.includes(kind) ?? false;
  const hidden = (kind: string, order: number) => c?.hiddenSessions.some((x) => x.kind === kind && x.order === order) ?? false;
  const items = (s.data?.sessions as Item[] | undefined) ?? [];
  const kinds = KINDS.flatMap((kind) => {
    const own = items.filter((i) => i.kind === kind);
    return own.length ? [[kind, `All ${KIND_NAMES[kind].many.toLowerCase()}`, own] as const] : [];
  });
  const flags = [["hiddenTest3Capped", "What a capped test counts as"], ["hiddenCa", "Continuous assessment (CA)"], ["hiddenExam", "Exam"]] as const;
  return (
    <SettingCard title="Marks that students can see" note="What shows on a student's own “My scores” page, in every course" setting={s}>
      {c ? (
        <Table head={["Marks", "Students can see them"]}>
          {kinds.flatMap(([kind, label, items]) => [
            <tr key={kind}><td className="font-semibold">{label}</td><td><input type="checkbox" className={box} aria-label={label} checked={!kindHidden(kind)} onChange={() => s.set({ ...c, hiddenKinds: kindHidden(kind) ? c.hiddenKinds.filter((k) => k !== kind) : [...c.hiddenKinds, kind] })} /></td></tr>,
            ...items.map((i) => (
              <tr key={`${kind}-${i.order}`}>
                <td><span className="pl-5">{i.title}</span></td>
                <td><input type="checkbox" className={box} aria-label={i.title} disabled={kindHidden(kind)} checked={!kindHidden(kind) && !hidden(kind, i.order)}
                  onChange={() => s.set({ ...c, hiddenSessions: hidden(kind, i.order) ? c.hiddenSessions.filter((x) => !(x.kind === kind && x.order === i.order)) : [...c.hiddenSessions, { kind, order: i.order }] })} /></td>
              </tr>
            )),
          ])}
          {flags.map(([key, label]) => <tr key={key}><td className="font-semibold">{label}</td><td><input type="checkbox" className={box} aria-label={label} checked={!c[key]} onChange={() => s.set({ ...c, [key]: !c[key] })} /></td></tr>)}
        </Table>
      ) : null}
    </SettingCard>
  );
}

type Window = { kind: AssessKind; order: number; startDate: string | null; endDate: string | null; enforced: boolean };
const windowName = (w: Window) => (w.kind === "exam" && w.order === 1 ? "Exam" : `${KIND_NAMES[w.kind].one} ${w.order}`);

function WindowsSetting() {
  const s = useSetting<Window[] | null>("/api/assessment-windows", (d) => (d.windows as Window[] | undefined) ?? null, (windows) => ({ windows }));
  const list = s.value;
  const wrong = list?.find((w) => w.startDate && w.endDate && w.endDate < w.startDate);
  const patch = (at: Window, change: Partial<Window>) => s.set(list!.map((w) => (w === at ? { ...w, ...change } : w)));
  return (
    <SettingCard title="When marks can be entered" note="Lock a column outside its dates. While it is locked nobody can change those marks, admins included. This covers every course." setting={s} invalid={wrong ? `${windowName(wrong)} ends before it starts` : undefined}>
      <Table head={["Marks", "Lock", "First day", "Last day"]}>
        {list?.map((w) => (
          <tr key={`${w.kind}-${w.order}`}>
            <td className="whitespace-nowrap">{windowName(w)}</td>
            <td><input type="checkbox" className={box} aria-label={`Lock ${windowName(w)} outside its dates`} checked={w.enforced} onChange={(e) => patch(w, { enforced: e.target.checked })} /></td>
            <td><input type="date" className={field} aria-label={`First day for ${windowName(w)}`} value={w.startDate ?? ""} onChange={(e) => patch(w, { startDate: e.target.value || null })} /></td>
            <td><input type="date" className={field} aria-label={`Last day for ${windowName(w)}`} value={w.endDate ?? ""} onChange={(e) => patch(w, { endDate: e.target.value || null })} /></td>
          </tr>
        ))}
      </Table>
    </SettingCard>
  );
}

function DomainsSetting() {
  const s = useSetting<string | null>("/api/admin-settings", (d) => (d.lecturerEmailDomains as string | undefined) ?? null, (lecturerEmailDomains) => ({ lecturerEmailDomains }));
  return (
    <SettingCard title="Who counts as a lecturer" note="Anyone with a confirmed email address at one of these can create courses, host contests and manage groups. Put a comma between them." setting={s}>
      <input aria-label="Email endings for lecturers" value={s.value ?? ""} onChange={(e) => s.set(e.target.value)} placeholder="uneswa.ac.sz" className={`${field} w-full max-w-lg`} />
      {s.value?.trim() ? null : <p className="mt-2 text-sm text-[var(--warning)]">With nothing here, only admins can create courses.</p>}
    </SettingCard>
  );
}

type Limits = { guestDailyLimit: string; registeredDailyLimit: string };

function QuotaSetting() {
  const s = useSetting<Limits | null>("/api/admin-quota", (d) => {
    const l = d.limits as Record<keyof Limits, number> | undefined;
    return l ? { guestDailyLimit: String(l.guestDailyLimit), registeredDailyLimit: String(l.registeredDailyLimit) } : null;
  }, (v) => ({ guestDailyLimit: Number(v!.guestDailyLimit), registeredDailyLimit: Number(v!.registeredDailyLimit) }));
  const v = s.value;
  // An empty box used to be saved as 0, which turned AI off for everyone.
  const invalid = v && [v.guestDailyLimit, v.registeredDailyLimit].some((x) => !/^\d{1,6}$/.test(x)) ? "Enter a whole number in both" : undefined;
  const inputs = [["guestDailyLimit", "Not signed in"], ["registeredDailyLimit", "Signed in"]] as const;
  return (
    <SettingCard title="AI help each day" note="How many times one person can use AI writing, review and code help in a day. 0 turns it off." setting={s} invalid={invalid}>
      <div className="flex flex-wrap gap-4">
        {inputs.map(([key, label]) => <label key={key} className="font-semibold">{label}<input type="number" min={0} inputMode="numeric" value={v?.[key] ?? ""} onChange={(e) => s.set({ ...v!, [key]: e.target.value })} className={`${field} mt-1 block w-40 font-normal`} /></label>)}
      </div>
    </SettingCard>
  );
}

const PLATFORMS = [["twitter", "X"], ["linkedin", "LinkedIn"], ["tiktok", "TikTok"], ["reddit", "Reddit"], ["producthunt", "Product Hunt"]];

function Marketing() {
  const [platform, setPlatform] = useState("");
  const [turn, setTurn] = useState(0);
  return (
    <Card title="Ready-made posts" note="Text to share about the Studio">
      <div className="flex flex-wrap gap-2">
        {PLATFORMS.map(([key, label]) => <Button key={key} size="lg" variant={platform === key ? "default" : "outline"} aria-pressed={platform === key} onClick={() => { setPlatform(key); setTurn(0); }}>{label}</Button>)}
      </div>
      {platform ? <Posts key={`${platform}${turn}`} platform={platform} turn={turn} more={() => setTurn(turn + 1)} /> : null}
    </Card>
  );
}

function Posts({ platform, turn, more }: { platform: string; turn: number; more: () => void }) {
  const { data, error, reload } = useLoad<{ content?: string; snippets?: { id: number; text: string }[] }>(`/api/marketing-snippets?platform=${platform}${turn ? "&rotate=1" : ""}`);
  if (!data) return <div className="mt-4"><Waiting error={error} reload={reload} /></div>;
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); showToast("Copied"); } catch { showToast("Your browser did not allow copying. Select the text instead.", "error"); }
  };
  const posts = data.snippets ?? (data.content ? [{ id: 0, text: data.content }] : []);
  return (
    <div className="mt-4 space-y-4">
      {posts.map((p) => (
        <div key={p.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-border pt-4">
          <p className="max-h-96 min-w-0 max-w-[70ch] flex-1 basis-64 overflow-y-auto whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{p.text}</p>
          <Button variant="outline" size="lg" onClick={() => void copy(p.text)}>Copy</Button>
        </div>
      ))}
      {data.snippets && platform !== "tiktok" ? <button type="button" onClick={more} className={`text-sm ${linkButton}`}>Show others</button> : null}
    </div>
  );
}
