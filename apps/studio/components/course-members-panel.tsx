"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { showToast } from "@wiserfiles/ui/toast";
import { DECLINE_REASONS } from "@/lib/class-list";
import RequestList from "@/components/request-list";

type Member = {
  userId: string;
  role: string;
  studentId: string;
  joinedAt: string;
  name: string;
  email: string;
  isSelf: boolean;
};
type Waiting = { key: string; studentId: string; email: string };
type Request = { userId: string; studentId: string; name: string; email: string; check: string };
type Data = { members: Member[]; requests: Request[]; waiting: Waiting[] };

const ROLE_LABEL: Record<string, string> = { lecturer: "Lecturer", assistant: "Assistant" };

export default function CourseMembersPanel({ courseId }: { courseId: number }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);
  const [listText, setListText] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("student");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [otherCourses, setOtherCourses] = useState<{ id: number; code: string; title: string; timing?: { name: string }; member_count: number }[]>([]);
  const [copyFrom, setCopyFrom] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/courses/members?courseId=${courseId}`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error);
      setData(json as Data);
      setError("");
    } catch (e) {
      setError((e instanceof Error && e.message) || "Could not load the class.");
    }
  }, [courseId]);

  useEffect(() => {
    // Fetch-on-mount is intentional; results land in async callbacks.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Requests arrive while the lecturer is looking, for example during class.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function openImport() {
    setImporting((v) => !v);
    if (importing || otherCourses.length) return;
    const res = await fetch("/api/courses", { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    setOtherCourses(
      ((json?.courses ?? []) as { id: number; code: string; title: string; timing?: { name: string }; member_count: number; is_teacher: boolean }[]).filter(
        (c) => c.is_teacher && c.id !== courseId && c.member_count > 1
      )
    );
  }

  async function copyStudents() {
    const result = await post({ action: "copy-from", fromCourseId: Number(copyFrom) });
    if (!result) return;
    setCopyFrom("");
    setImporting(false);
    showToast(`${result.added} student${result.added === 1 ? "" : "s"} added`, "success");
  }

  async function post(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    setBusy(true);
    try {
      const res = await fetch("/api/courses/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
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

  async function importList() {
    const result = await post({ action: "import", text: listText });
    if (!result) return;
    setListText("");
    setImporting(false);
    const skipped = Number(result.skippedCount) || 0;
    const inNow = Number(result.enrolled) || 0;
    showToast(
      [
        `${result.added} on the list`,
        inNow ? `${inNow} already had an account and ${inNow === 1 ? "is" : "are"} in the course now` : "",
        skipped ? `${skipped} line${skipped === 1 ? "" : "s"} skipped` : "",
      ].filter(Boolean).join(". "),
      "success"
    );
  }

  if (error) return <p className="text-xs text-destructive">{error}</p>;
  if (!data) return <p className="text-xs text-muted-foreground">Loading the class…</p>;

  const query = filter.trim().toLowerCase();
  const members = data.members.filter(
    (m) => !query || `${m.name} ${m.email} ${m.studentId}`.toLowerCase().includes(query)
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          Class · {data.members.length} joined
          {data.waiting.length ? `, ${data.waiting.length} still to join` : ""}
        </h2>
        <Button size="sm" onClick={() => void openImport()} aria-expanded={importing}>
          Add students
        </Button>
      </div>

      <RequestList
        title={(n) => `${n} ${n === 1 ? "student is" : "students are"} asking to join`}
        requests={data.requests.map((x) => ({
          userId: x.userId,
          name: x.name || x.email || x.studentId || "Student",
          note: [x.studentId, x.name ? x.email : ""].filter(Boolean).join(" · "),
          check: x.check,
        }))}
        reasons={DECLINE_REASONS}
        reasonId="reject-reason"
        busy={busy}
        onAccept={async (userIds) => {
          const done = await post({ action: "accept", userIds });
          if (done) showToast(`${done.accepted} student${done.accepted === 1 ? "" : "s"} accepted`, "success");
          return Boolean(done);
        }}
        onReject={async (userId, reason) => Boolean(await post({ action: "decline", userId, reason }))}
      />

      {importing ? (
        <div className="flex flex-col gap-2 rounded-lg border border-input p-3">
          <Label htmlFor="class-list">Paste one student per line</Label>
          <textarea
            id="class-list"
            value={listText}
            onChange={(e) => setListText(e.target.value)}
            rows={6}
            placeholder={"202012345, thandi@example.com\n202054321"}
            className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            Copy the columns straight from Excel. Students who already have an account under that email are added now, and
            the rest when they first sign in. Students listed by number type it once when they open the join link.
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void importList()} disabled={busy || !listText.trim()}>
              {busy ? "Adding…" : "Add students"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImporting(false)}>Cancel</Button>
          </div>
          {otherCourses.length ? (
            <div className="mt-1 flex flex-wrap items-end gap-2 border-t border-input pt-3">
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="copy-from">Or copy the students of another course</Label>
                <select
                  id="copy-from"
                  value={copyFrom}
                  onChange={(e) => setCopyFrom(e.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">Choose a course</option>
                  {otherCourses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}{c.timing?.name ? `, ${c.timing.name}` : ""}</option>)}
                </select>
              </div>
              <Button size="sm" variant="outline" disabled={busy || !copyFrom} onClick={() => void copyStudents()}>Copy students</Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {data.members.length > 8 ? (
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a student" aria-label="Find a student" />
      ) : null}

      <ul className="flex max-h-96 flex-col divide-y divide-input overflow-y-auto rounded-lg border border-input">
        {members.map((m) => (
          <li key={m.userId} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm">{m.name || m.email || m.studentId || "Student"}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[ROLE_LABEL[m.role], m.studentId, m.name ? m.email : ""].filter(Boolean).join(" · ") || "No student number"}
              </p>
            </div>
            {m.isSelf ? (
              <span className="text-xs text-muted-foreground">You</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Remove ${m.name || m.studentId || m.email || "this person"} from the course? Their marks are kept.`)) {
                    void post({ action: "remove-member", userId: m.userId });
                  }
                }}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
        {!members.length ? <li className="px-3 py-2 text-xs text-muted-foreground">Nobody matches.</li> : null}
      </ul>

      {data.waiting.length ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium">Still to join ({data.waiting.length})</summary>
          <ul className="mt-2 flex max-h-60 flex-col divide-y divide-input overflow-y-auto rounded-lg border border-input">
            {data.waiting.map((w) => (
              <li key={w.key} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
                <span className="truncate">{[w.studentId, w.email].filter(Boolean).join(" · ")}</span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void post({ action: "remove-waiting", key: w.key })}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void post({ action: "add-by-email", email, role }).then((ok) => {
            if (ok) {
              setEmail("");
              showToast("Added to the course", "success");
            }
          });
        }}
      >
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor="add-email">Add one person who has an account</Label>
          <Input id="add-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </div>
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          aria-label="Role"
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="student">Student</option>
          <option value="assistant">Assistant</option>
          <option value="lecturer">Co-lecturer</option>
        </select>
        <Button type="submit" size="sm" variant="outline" disabled={busy || !email.trim()}>Add</Button>
      </form>
    </div>
  );
}
