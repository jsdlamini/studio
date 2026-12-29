"use client";

import { useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@wiserfiles/ui/dialog";
import { showToast } from "@wiserfiles/ui/toast";
import type { LatexUser } from "@/lib/admin-analytics";
import EmailFrequent from "./email-frequent";
import { Card, Choice, field, linkButton, PersonDialog, Table, useLoad, Waiting, when } from "./parts";

type Person = { id: string; name: string };
type Role = "user" | "assistant" | "admin";
type User = { user_id: string; name: string; email: string; role: Role; created_at: string; isSelf: boolean };
const ROLES: Record<Role, { label: string; means: string }> = {
  user: { label: "User", means: "They keep their own projects and courses, and lose any extra access." },
  assistant: { label: "Assistant", means: "They can use what assistants can: groups and marking, but not this dashboard." },
  admin: { label: "Admin", means: "They will see everyone's activity, email people, open every course and change these settings." },
};
const PER_PAGE = 15;

export default function PeopleTab() {
  const [person, setPerson] = useState<Person | null>(null);
  return (
    <>
      <Accounts onPerson={setPerson} />
      <MostActive onPerson={setPerson} />
      <EmailFrequent onPerson={setPerson} />
      <LatexPeople />
      <Groups />
      <PersonDialog person={person} onClose={() => setPerson(null)} />
    </>
  );
}

function Accounts({ onPerson }: { onPerson: (p: Person) => void }) {
  const { data, error, reload } = useLoad<{ users: User[] }>("/api/admin-users");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [sort, setSort] = useState<"new" | "name">("new");
  const [page, setPage] = useState(1);
  const [change, setChange] = useState<{ user: User; to: Role } | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!change) return;
    setSaving(true);
    try {
      const r = await fetch("/api/admin-users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: change.user.user_id, role: change.to }) });
      const d = await r.json().catch(() => null);
      if (!r.ok) throw new Error(d?.error);
      showToast(`${change.user.name || change.user.email} is now: ${ROLES[change.to].label}`);
      setChange(null);
      reload();
    } catch (e) {
      showToast((e instanceof Error && e.message) || "The role was not changed. Try again.", "error");
    } finally {
      setSaving(false);
    }
  }

  const q = search.trim().toLowerCase();
  const found = (data?.users ?? [])
    .filter((u) => (!role || u.role === role) && `${u.name} ${u.email}`.toLowerCase().includes(q))
    .sort((a, b) => (sort === "new" ? b.created_at.localeCompare(a.created_at) : (a.name || a.email).localeCompare(b.name || b.email)));
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const at = Math.min(page, pages);

  return (
    <Card title="Accounts" note={data ? `${data.users.length.toLocaleString("en-GB")} people have signed up` : undefined}>
      {!data ? <Waiting error={error} reload={reload} /> : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Name or email" aria-label="Search accounts" className={`${field} w-full sm:w-72`} />
            <select value={role} onChange={(e) => { setRole(e.target.value as Role | ""); setPage(1); }} aria-label="Role" className={field}>
              <option value="">All roles</option>
              {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as "new" | "name")} aria-label="Order" className={field}><option value="new">Newest first</option><option value="name">By name</option></select>
          </div>
          {found.length ? (
            <Table head={["Person", "Joined", "Role"]}>
              {found.slice((at - 1) * PER_PAGE, at * PER_PAGE).map((u) => (
                <tr key={u.user_id}>
                  <td className="min-w-56"><button type="button" className={linkButton} onClick={() => onPerson({ id: u.user_id, name: u.name || u.email })}>{u.name || u.email || "No name"}</button>{u.name ? <span className="block text-muted-foreground">{u.email}</span> : null}</td>
                  <td className="whitespace-nowrap text-muted-foreground">{new Date(u.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                  <td>{u.isSelf ? <span className="font-semibold">{ROLES[u.role].label} (you)</span> : (
                    <select value={u.role} aria-label={`Role of ${u.name || u.email}`} onChange={(e) => setChange({ user: u, to: e.target.value as Role })} className={field}>
                      {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
                    </select>
                  )}</td>
                </tr>
              ))}
            </Table>
          ) : <Waiting empty="Nobody matches that." />}
          {pages > 1 ? (
            <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted-foreground">
              Page {at} of {pages}
              <div className="flex gap-2">
                <Button variant="outline" size="lg" disabled={at <= 1} onClick={() => setPage(at - 1)}>Previous</Button>
                <Button variant="outline" size="lg" disabled={at >= pages} onClick={() => setPage(at + 1)}>Next</Button>
              </div>
            </div>
          ) : null}
        </>
      )}
      <Dialog open={change !== null} onOpenChange={(open) => { if (!open && !saving) setChange(null); }}>
        <DialogContent className="p-6 sm:max-w-md" showCloseButton={false}>
          {change ? (
            <>
              <DialogTitle className="font-display text-xl font-bold leading-tight">Change {change.user.name || change.user.email} to {ROLES[change.to].label}?</DialogTitle>
              <DialogDescription>{ROLES[change.to].means}</DialogDescription>
              <div className="mt-2 flex justify-end gap-2">
                <Button variant="outline" size="lg" onClick={() => setChange(null)} disabled={saving}>Cancel</Button>
                <Button size="lg" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Change role"}</Button>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

type ActiveUser = { user_id: string; name: string; email: string; isStudent: boolean; actions: number; activeDays: number; pageviews: number; lastSeen: string };

function MostActive({ onPerson }: { onPerson: (p: Person) => void }) {
  const [students, setStudents] = useState<"0" | "1">("0");
  const [days, setDays] = useState(30);
  const [all, setAll] = useState(false);
  const { data, error, reload, loading } = useLoad<{ users: ActiveUser[] }>(`/api/admin-active-users?days=${days}&students=${students}`);
  const users = data?.users ?? [];
  return (
    <Card title="Most active" note={students === "0" ? "People who are not students in any course or group" : "Everyone who signed in, students too"} actions={
      <div className="flex flex-wrap gap-2">
        <Choice label="Who to show" options={[["0", "Not students"], ["1", "Everyone"]]} value={students} onChange={setStudents} />
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days to show" className={field}><option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option></select>
      </div>
    }>
      {!users.length ? <Waiting error={error} reload={reload} empty={data ? "Nobody was active in this time." : undefined} /> : (
        <div aria-busy={loading} className={loading ? "opacity-60" : ""}>
          <Table head={["Person", "Days active", "Actions", "Pages opened", "Last seen"]}>
            {(all ? users : users.slice(0, 10)).map((u) => (
              <tr key={u.user_id} className="tabular-nums">
                <td className="min-w-52"><button type="button" className={linkButton} onClick={() => onPerson({ id: u.user_id, name: u.name || u.email || "No name" })}>{u.name || u.email || "No name"}</button><span className="block text-muted-foreground">{[u.name && u.email, students === "1" && u.isStudent && "Student"].filter(Boolean).join(" · ")}</span></td>
                <td>{u.activeDays}</td><td>{u.actions}</td><td>{u.pageviews}</td><td className="whitespace-nowrap text-muted-foreground">{when(u.lastSeen)}</td>
              </tr>
            ))}
          </Table>
          {users.length > 10 ? <button type="button" onClick={() => setAll(!all)} className={`mt-3 text-sm ${linkButton}`}>{all ? "Show fewer" : `Show all ${users.length}`}</button> : null}
        </div>
      )}
    </Card>
  );
}

type Audience = "all" | "no-pdf";
type Draft = { to: { userId: string; name: string } | null; audience: Audience; subject: string; body: string };
const HELP = {
  subject: "Can we help you make your PDF?",
  body: "Hello,\n\nYou started a research project in the Studio, but it has not made a PDF yet.\n\nOpen your project and choose Compile. If something is wrong, the message tells you what to fix.",
};

function LatexPeople() {
  const { data, error, reload } = useLoad<{ users: LatexUser[] }>("/api/admin-latex-usage");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [all, setAll] = useState(false);
  const users = data?.users ?? [];
  return (
    <Card id="latex" title="LaTeX projects" note="Everyone who has a project or has tried to make a PDF" actions={
      <Button size="lg" onClick={() => setDraft({ to: null, audience: "no-pdf", ...HELP })} disabled={!users.length}>Write an email</Button>
    }>
      {!users.length ? <Waiting error={error} reload={reload} empty={data ? "Nobody has started a project yet." : undefined} /> : (
        <>
          <Table head={["Person", "Projects", "PDFs made", "Failed", "Last active", ""]}>
            {(all ? users : users.slice(0, 10)).map((u) => (
              <tr key={u.user_id} className="tabular-nums">
                <td className="min-w-52"><span className="font-semibold">{u.name || u.email || "No name"}</span>{u.name ? <span className="block text-muted-foreground">{u.email}</span> : null}</td>
                <td>{u.projects}</td><td>{u.compiles}</td><td>{u.failed}</td><td className="whitespace-nowrap text-muted-foreground">{when(u.lastSeen)}</td>
                <td>{u.email ? <button type="button" className={linkButton} aria-label={`Email ${u.name || u.email}`} onClick={() => setDraft({ to: { userId: u.user_id, name: u.name || u.email }, audience: "all", ...(u.compiles ? { subject: "", body: "" } : HELP) })}>Email</button> : null}</td>
              </tr>
            ))}
          </Table>
          {users.length > 10 ? <button type="button" onClick={() => setAll(!all)} className={`mt-3 text-sm ${linkButton}`}>{all ? "Show fewer" : `Show all ${users.length}`}</button> : null}
        </>
      )}
      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) setDraft(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto p-6 sm:max-w-xl">
          <DialogTitle className="pr-8 font-display text-xl font-bold">{draft?.to ? `Email ${draft.to.name}` : "Email several people"}</DialogTitle>
          <DialogDescription>Each person gets their own copy, with a button that opens the Studio.</DialogDescription>
          {draft ? <EmailForm draft={draft} setDraft={setDraft} /> : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function EmailForm({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft | null) => void }) {
  const { data: counts, error, reload } = useLoad<Record<Audience, number>>("/api/admin-email-users");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const people = draft.to ? 1 : counts?.[draft.audience];

  async function send() {
    setSending(true);
    setProblem("");
    try {
      const { to, audience, subject, body } = draft;
      const r = await fetch("/api/admin-email-users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(to ? { userId: to.userId } : { audience }), subject, body }) });
      const d = (await r.json().catch(() => null)) as { sent?: number; failed?: string[]; error?: string } | null;
      if (!r.ok || !d?.failed) throw new Error(d?.error);
      if (d.failed.length) { setProblem(`Sent to ${d.sent}. Not sent to: ${d.failed.join(", ")}`); return; }
      showToast(`Sent to ${d.sent} ${d.sent === 1 ? "person" : "people"}`);
      setDraft(null);
    } catch (e) {
      setProblem((e instanceof Error && e.message) || "The connection was lost, so some emails may have been sent. Check before you send again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {draft.to ? null : error ? <Waiting error={error} reload={reload} /> : (
        <fieldset className="space-y-2">
          <legend className="mb-1 font-semibold">Who gets it</legend>
          {([["no-pdf", "People with a project that has never made a PDF"], ["all", "Everyone with a LaTeX project"]] as const).map(([k, text]) => (
            <label key={k} className="flex items-center gap-2.5"><input type="radio" name="audience" className="size-4" checked={draft.audience === k} onChange={() => setDraft({ ...draft, audience: k })} />{text}{counts ? ` (${counts[k]})` : ""}</label>
          ))}
        </fieldset>
      )}
      <label className="block font-semibold">Subject<input required maxLength={200} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className={`${field} mt-1 w-full font-normal`} /></label>
      <label className="block font-semibold">Message<textarea required rows={9} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={`${field} mt-1 h-auto w-full py-2 font-normal`} /></label>
      {problem ? <p role="alert" className="text-[var(--danger)]">{problem}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="lg" onClick={() => setDraft(null)} disabled={sending}>Cancel</Button>
        <Button type="submit" size="lg" disabled={sending || !people || !draft.subject.trim() || !draft.body.trim()}>{sending ? "Sending…" : people === undefined ? "Send" : `Send to ${people} ${people === 1 ? "person" : "people"}`}</Button>
      </div>
    </form>
  );
}

type Switch = { id: number; name: string; surname: string; studentId: string; fromName: string; toName: string; switchedAt: string };
type Double = { userId: string; name: string; surname: string; studentId: string; groups: string[] };

function Groups() {
  const switches = useLoad<{ switches: Switch[] }>("/api/groups/switches");
  const doubles = useLoad<{ members: Double[] }>("/api/groups/multi-joins");
  return (
    <div id="groups" className="grid scroll-mt-24 gap-6 lg:grid-cols-2">
      <Card title="In more than one group" note="Students with two groups in the same course">
        {!doubles.data?.members.length ? <Waiting error={doubles.error} reload={doubles.reload} empty={doubles.data ? "Nobody is in two groups." : undefined} /> : (
          <Table head={["Student", "Groups"]}>{doubles.data.members.map((r) => <tr key={`${r.userId}-${r.groups.join()}`}><td>{r.name} {r.surname}<span className="block text-muted-foreground">{r.studentId}</span></td><td>{r.groups.join(", ")}</td></tr>)}</Table>
        )}
      </Card>
      <Card title="Group changes" note="Students who moved. Their marks moved with them.">
        {!switches.data?.switches.length ? <Waiting error={switches.error} reload={switches.reload} empty={switches.data ? "Nobody has changed groups." : undefined} /> : (
          <Table head={["Student", "From", "To", "When"]}>{switches.data.switches.map((r) => <tr key={r.id}><td>{r.name} {r.surname}<span className="block text-muted-foreground">{r.studentId}</span></td><td>{r.fromName}</td><td>{r.toName}</td><td className="whitespace-nowrap text-muted-foreground">{when(r.switchedAt)}</td></tr>)}</Table>
        )}
      </Card>
    </div>
  );
}
