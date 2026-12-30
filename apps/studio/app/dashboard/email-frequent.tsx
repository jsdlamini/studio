"use client";

// Choose the people who use the app most, and write to each of them by name.
import { useRef, useState } from "react";
import { Button } from "@wiserfiles/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@wiserfiles/ui/dialog";
import { showToast } from "@wiserfiles/ui/toast";
import { addressChange, emailHtml, personal, type Message } from "@/lib/admin-email";
import type { FrequentUser } from "@/lib/frequent-users";
import EmailPreview from "@/components/email-preview";
import { Card, Choice, field, linkButton, Table, useLoad, Waiting, when } from "./parts";

const API = "/api/admin-email-frequent";
const WEEK = 7 * 86_400_000;
const GAP = 600; // The email service takes two a second.
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const called = (u: FrequentUser) => u.name || u.email;

export default function EmailFrequent({ onPerson }: { onPerson: (p: { id: string; name: string }) => void }) {
  const [top, setTop] = useState(20);
  const [days, setDays] = useState(90);
  const [students, setStudents] = useState<"0" | "1">("1");
  const { data, error, reload, loading } = useLoad<{ me: string; users: FrequentUser[] }>(`${API}?days=${days}&students=${students}`);
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [openedAt] = useState(() => Date.now());
  const [writing, setWriting] = useState<FrequentUser[] | null>(null);
  // Kept here so that closing the window does not lose what was written.
  const [message, setMessage] = useState<Message>(() => addressChange());
  const [own, setOwn] = useState<Record<string, Message>>({});

  const shown = (data?.users ?? []).slice(0, top);
  const recent = (u: FrequentUser) => u.emailedAt !== null && openedAt - Date.parse(u.emailedAt) < WEEK;
  const ticked = (u: FrequentUser) => ticks[u.user_id] ?? !recent(u);
  const chosen = shown.filter(ticked);
  const skipped = shown.filter((u) => recent(u) && !ticked(u)).length;
  const tickAll = (on: boolean) => setTicks({ ...ticks, ...Object.fromEntries(shown.map((u) => [u.user_id, on])) });

  return (
    <Card id="frequent" title="Email your most frequent users" note="Those who came on the most days come first. People who used the PDF tools are counted too." actions={
      <Button size="lg" disabled={!chosen.length || loading} onClick={() => setWriting(chosen)}>Write to {people(chosen.length)}</Button>
    }>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Choice label="How many people" options={[[20, "Top 20"], [50, "Top 50"], [100, "Top 100"]]} value={top} onChange={setTop} />
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Counting the last" className={field}><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option></select>
        <select value={students} onChange={(e) => setStudents(e.target.value as "0" | "1")} aria-label="Who to include" className={field}><option value="1">Everyone</option><option value="0">Not students</option></select>
      </div>
      {!shown.length || error ? <Waiting error={error} reload={reload} empty={data ? "Nobody was active in this time." : undefined} /> : (
        <div aria-busy={loading} className={loading ? "opacity-60" : ""}>
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="font-semibold tabular-nums">{chosen.length} of {shown.length} chosen</span>
            <button type="button" className={linkButton} onClick={() => tickAll(true)}>Choose all</button>
            <button type="button" className={linkButton} onClick={() => tickAll(false)}>Choose none</button>
            {skipped ? <span className="text-muted-foreground">{people(skipped)} had an email from you this week, so {skipped === 1 ? "is" : "are"} not chosen.</span> : null}
          </div>
          <div className="max-h-[28rem] overflow-y-auto">
            <Table narrow head={["", "Person", "Uses", "Days active", "Last seen", "Last email"]} wide={["Uses", "Last seen", "Last email"]}>
              {shown.map((u) => (
                <tr key={u.user_id} className="tabular-nums">
                  <td className="w-8"><input type="checkbox" className="size-4 align-middle" checked={ticked(u)} onChange={(e) => setTicks({ ...ticks, [u.user_id]: e.target.checked })} aria-label={`Choose ${called(u)}`} /></td>
                  <td className="break-words sm:min-w-52"><button type="button" className={linkButton} onClick={() => onPerson({ id: u.user_id, name: called(u) })}>{called(u)}</button><span className="block [overflow-wrap:anywhere] text-muted-foreground">{[u.name && u.email, u.isStudent && "Student"].filter(Boolean).join(" · ")}</span></td>
                  <td className="whitespace-nowrap max-md:hidden">{[u.studio && "Studio", u.pdfTools && "PDF tools"].filter(Boolean).join(", ")}</td>
                  <td>{u.activeDays}</td>
                  <td className="whitespace-nowrap text-muted-foreground max-md:hidden">{when(u.lastSeen)}</td>
                  <td className="text-muted-foreground max-md:hidden">{u.emailedAt ? <><span className="whitespace-nowrap">{when(u.emailedAt)}</span><span className="block">{u.emailedSubject}</span></> : "—"}</td>
                </tr>
              ))}
            </Table>
          </div>
        </div>
      )}
      {writing ? (
        <Composer to={writing} me={data?.me ?? ""} message={message} setMessage={setMessage} own={own} setOwn={setOwn}
          onClose={(sent) => { setWriting(null); if (sent) { setTicks({}); reload(); } }} />
      ) : null}
    </Card>
  );
}

type Result = { sent: string[]; already: string[]; failed: FrequentUser[]; reason: string; left: FrequentUser[] };

async function post(body: object): Promise<{ sentTo?: string; already?: boolean }> {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) throw new Error(d?.error || "The email was not sent.");
  return d;
}

function Composer({ to, me, message, setMessage, own, setOwn, onClose }: {
  to: FrequentUser[]; me: string; message: Message; setMessage: (m: Message) => void;
  own: Record<string, Message>; setOwn: (o: Record<string, Message>) => void; onClose: (sent: boolean) => void;
}) {
  const [at, setAt] = useState(0);
  const [tested, setTested] = useState("");
  const [testing, setTesting] = useState(false);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const stop = useRef(false);

  const person = to[at];
  const theirs = own[person.user_id];
  const draft = theirs ?? message;
  const edit = (m: Message) => (theirs ? setOwn({ ...own, [person.user_id]: m }) : setMessage(m));
  const seen = personal(draft, person.name);
  const written = (m: Message) => m.subject.trim() !== "" && m.body.trim() !== "";
  const unready = to.find((u) => !written(own[u.user_id] ?? message));
  const differ = to.filter((u) => own[u.user_id]).length;

  async function test() {
    setTesting(true);
    setProblem("");
    try {
      const d = await post({ test: true, userId: person.user_id, ...draft });
      setTested(JSON.stringify(draft));
      showToast(`Test sent to ${d.sentTo}`);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "The test was not sent.");
    } finally {
      setTesting(false);
    }
  }

  async function send(list: FrequentUser[], before?: Result) {
    setAsking(false);
    setResult(null);
    stop.current = false;
    const r: Result = { sent: [...(before?.sent ?? [])], already: [...(before?.already ?? [])], failed: [], reason: "", left: [] };
    let inARow = 0;
    for (const [i, u] of list.entries()) {
      // Three failures in a row mean that something is wrong for everyone.
      if (stop.current || inARow === 3) { r.left = list.slice(i); break; }
      setProgress({ done: i, of: list.length });
      try {
        const d = await post({ userId: u.user_id, ...(own[u.user_id] ?? message) });
        (d.already ? r.already : r.sent).push(u.user_id);
        inARow = 0;
      } catch (e) {
        r.failed.push(u);
        r.reason = e instanceof Error ? e.message : "";
        inARow += 1;
      }
      if (i < list.length - 1) await new Promise((done) => setTimeout(done, GAP));
    }
    setProgress(null);
    setResult(r);
  }

  const again = result ? [...result.failed, ...result.left] : [];
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !progress) onClose(result !== null); }}>
      <DialogContent className="max-h-[92vh] overflow-y-auto p-6 sm:max-w-5xl" showCloseButton={!progress}>
        <DialogTitle className="pr-8 font-display text-xl font-bold">Write to {people(to.length)}</DialogTitle>
        <DialogDescription>Each person gets their own email. Nobody sees who else you wrote to.</DialogDescription>
        {progress ? (
          <div role="status" className="space-y-3 py-8">
            <p className="text-base font-semibold tabular-nums">Sending {progress.done + 1} of {progress.of}</p>
            <div className="h-2 rounded-full bg-secondary"><div className="h-full rounded-full bg-[var(--bar)]" style={{ width: `${(100 * progress.done) / progress.of}%` }} /></div>
            <p className="text-muted-foreground">Keep this page open until it is done.</p>
            <Button variant="outline" size="lg" onClick={() => { stop.current = true; }}>Stop</Button>
          </div>
        ) : result ? (
          <div className="space-y-3 py-4">
            <p className="text-base font-semibold">Sent to {people(result.sent.length)}</p>
            {result.already.length ? <p>{people(result.already.length)} already had this email today, so it was not sent to them again.</p> : null}
            {result.failed.length ? <p role="alert" className="text-[var(--danger)]">Not sent to {result.failed.map((u) => u.email).join(", ")}. {result.reason}</p> : null}
            {result.left.length ? <p>Stopped before {people(result.left.length)}.</p> : null}
            <div className="flex justify-end gap-2">
              {again.length ? <Button variant="outline" size="lg" onClick={() => void send(again, result)}>Send to the other {again.length}</Button> : null}
              <Button size="lg" onClick={() => onClose(true)}>Done</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); setAsking(true); }}>
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="min-w-0 space-y-4">
                <div className="flex min-h-10 flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-semibold">{theirs ? `Only for ${called(person)}` : "Message for everyone"}</h3>
                  {theirs ? <button type="button" className={linkButton} onClick={() => { const rest = { ...own }; delete rest[person.user_id]; setOwn(rest); }}>Use everyone’s message instead</button> : null}
                </div>
                <label className="block font-semibold">Subject<input required maxLength={200} value={draft.subject} onChange={(e) => edit({ ...draft, subject: e.target.value })} className={`${field} mt-1 w-full font-normal`} /></label>
                <label className="block font-semibold">Message<textarea required maxLength={20000} rows={16} value={draft.body} onChange={(e) => edit({ ...draft, body: e.target.value })} className={`${field} mt-1 h-auto w-full py-2 font-normal leading-relaxed`} /></label>
                <div className="flex flex-wrap items-center gap-3"><span className="font-semibold">Look</span><Choice label="Look of the email" options={[["everyday", "Everyday"], ["festive", "New Year"]]} value={draft.look ?? "everyday"} onChange={(look) => edit({ ...draft, look })} /></div>
                <p className="text-muted-foreground">{"{name}"} becomes each person’s name. A web address on its own line becomes a button.</p>
              </div>
              <div className="min-w-0 space-y-4">
                <div className="flex min-h-10 items-center justify-between gap-2">
                  <h3 className="min-w-0 text-base font-semibold">What {called(person)} gets</h3>
                  {to.length > 1 ? (
                    <div className="flex shrink-0 items-center gap-2 tabular-nums">
                      <Button type="button" variant="outline" size="lg" disabled={!at} onClick={() => setAt(at - 1)} aria-label="Person before">Back</Button>
                      {at + 1} of {to.length}
                      <Button type="button" variant="outline" size="lg" disabled={at === to.length - 1} onClick={() => setAt(at + 1)} aria-label="Next person">Next</Button>
                    </div>
                  ) : null}
                </div>
                <div className="overflow-hidden rounded-lg border border-border">
                  <p className="border-b border-border px-4 py-2.5"><span className="block break-all text-muted-foreground">To {person.email}</span><span className="font-semibold">{seen.subject || "No subject yet"}</span></p>
                  <EmailPreview title={`Email to ${called(person)}`} html={emailHtml(seen)} className="h-[33rem]" />
                </div>
                {theirs ? null : <button type="button" className={linkButton} onClick={() => setOwn({ ...own, [person.user_id]: message })}>Write something different for {called(person)}</button>}
              </div>
            </div>
            {problem ? <p role="alert" className="mt-4 text-[var(--danger)]">{problem}</p> : null}
            {asking ? (
              <div role="alertdialog" aria-label="Check before sending" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--line-strong)] p-4">
                <p className="max-w-[60ch]"><strong>Send to {people(to.length)} now?</strong> This can’t be undone.{differ ? ` ${people(differ)} will get their own version.` : ""}{tested !== JSON.stringify(message) ? " You have not sent yourself a test of this version." : ""}</p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="lg" onClick={() => setAsking(false)}>Not yet</Button>
                  <Button type="button" size="lg" onClick={() => void send(to)}>Yes, send</Button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                {unready ? <span className="mr-auto text-muted-foreground">The email to {called(unready)} needs a subject and a message.</span> : null}
                <Button type="button" variant="outline" size="lg" disabled={testing || !written(draft)} onClick={() => void test()} title={me ? `Goes to ${me}` : undefined}>{testing ? "Sending…" : "Send this one to me"}</Button>
                <Button type="submit" size="lg" disabled={testing || Boolean(unready)}>Send to {people(to.length)}</Button>
              </div>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
