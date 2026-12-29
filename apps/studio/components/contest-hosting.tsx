"use client";

// For lecturers: set up a contest, choose its problems, share the code and
// follow the results.
import { useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { showToast } from "@wiserfiles/ui/toast";
import { When, type Send } from "@/components/contests-home";
import type { Contest, Problem } from "@/lib/contests";
import styles from "./contests-home.module.css";

const QRCodeSVG = dynamic(() => import("qrcode.react").then((m) => m.QRCodeSVG), { ssr: false });

const siteOrigin = () => (process.env.NEXT_PUBLIC_SITE_URL || window.location.origin).replace(/\/$/, "");
/** The time typed is the host's own time, so it is turned into a full date here and not on the server. */
const toIso = (local: string) => (local ? new Date(local).toISOString() : null);

type Props = { problems: Problem[]; busy: boolean; send: Send };

export default function ContestHosting({ contests, problems, busy, send }: Props & { contests: Contest[] }) {
  const [creating, setCreating] = useState(false);
  const [fresh, setFresh] = useState<number | null>(null);
  return (
    <section aria-labelledby="hosting" className={styles.hosting}>
      <div className={styles.head}>
        <h2 id="hosting">Contests you run</h2>
        {creating ? null : <button type="button" className={styles.secondary} onClick={() => setCreating(true)}>New contest</button>}
      </div>
      {creating ? (
        <NewContest problems={problems.filter((p) => !p.copy)} busy={busy} send={send} onClose={(id) => { setCreating(false); if (id) setFresh(id); }} />
      ) : null}
      {contests.length ? <ul className={styles.rows}>{contests.map((c) => <Hosted key={c.id} contest={c} problems={problems} busy={busy} send={send} startSharing={c.id === fresh} />)}</ul>
        : creating ? null : <p>Set one up for your class: pick the problems, choose when it opens, and share the code. Only lecturers see this part.</p>}
    </section>
  );
}

function NewContest({ problems, busy, send, onClose }: Props & { onClose: (id?: number) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [scoring, setScoring] = useState("solve");
  const [isPublic, setPublic] = useState(false);
  const [teamMode, setTeams] = useState(false);
  const [prizes, setPrizes] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const wrongWay = Boolean(starts && ends && new Date(ends) <= new Date(starts));

  async function create(e: FormEvent) {
    e.preventDefault();
    const done = await send("/api/cohorts", {
      action: "create", name, description, startsAt: toIso(starts), endsAt: toIso(ends), scoringMode: scoring, isPublic, teamMode,
      prizes: prizes.split("\n").map((l) => l.trim()).filter(Boolean).map((label, i) => ({ place: i + 1, label })),
      challengeSlugs: problems.filter((p) => picked.has(p.id)).map((p) => p.slug),
    }, "Your contest is ready. Share its code.");
    if (done) onClose(Number((done.contest as { id: number }).id));
  }

  return (
    <form className={styles.form} onSubmit={(e) => void create(e)}>
      <label className={styles.wide}>Name<input required value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Friday sprint" autoFocus /></label>
      <label className={styles.wide}>What it is about (optional)<input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></label>
      <label>Opens<input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} /></label>
      <label>Closes<input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} aria-invalid={wrongWay} /></label>
      <p className={`${styles.wide} ${styles.soft}`} role={wrongWay ? "alert" : undefined}>{wrongWay ? "It closes before it opens. Change one of the times." : "Leave the times empty to open it now and close it yourself."}</p>
      <label>How it is won
        <select value={scoring} onChange={(e) => setScoring(e.target.value)}>
          <option value="solve">Most points</option>
          <option value="icpc">Most solved, fewest penalties</option>
        </select>
      </label>
      <label>Prizes, one on each line (optional)<textarea rows={2} value={prizes} onChange={(e) => setPrizes(e.target.value)} /></label>
      <label className={styles.check}><input type="checkbox" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} /><span>Public. Anyone can find it here and join without a code.</span></label>
      <label className={styles.check}><input type="checkbox" checked={teamMode} onChange={(e) => setTeams(e.target.checked)} /><span>People compete in teams.</span></label>
      <div className={styles.wide}><PickProblems problems={problems} picked={picked} onPick={setPicked} /></div>
      <div className={`${styles.wide} ${styles.buttons}`}>
        <button type="submit" className={styles.primary} disabled={busy || !name.trim() || !picked.size || wrongWay}>Create contest</button>
        <button type="button" className={styles.secondary} onClick={() => onClose()}>Cancel</button>
        {picked.size ? null : <span className={styles.soft}>Choose at least one problem.</span>}
      </div>
    </form>
  );
}

function PickProblems({ problems, picked, onPick }: { problems: Problem[]; picked: Set<number>; onPick: (next: Set<number>) => void }) {
  const points = problems.filter((p) => picked.has(p.id)).reduce((t, p) => t + p.points, 0);
  return (
    <fieldset className={styles.pick}>
      <legend>Problems: {picked.size} chosen, {points} points</legend>
      <div>
        {(["python", "cpp"] as const).map((l) => (
          <ul key={l} aria-label={l === "cpp" ? "C++" : "Python"}>
            <li><strong>{l === "cpp" ? "C++" : "Python"}</strong></li>
            {problems.filter((p) => p.language === l).map((p) => (
              <li key={p.id}>
                <label title={p.summary}>
                  <input type="checkbox" checked={picked.has(p.id)} onChange={() => { const next = new Set(picked); if (!next.delete(p.id)) next.add(p.id); onPick(next); }} />
                  <span>{p.title}</span><span className={styles.soft}>{p.difficulty}, {p.points}</span>
                </label>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </fieldset>
  );
}

type Results = { challenges: { id: number }[]; members: { userId: string; displayName: string; role: string; studentId: string; statuses: string[] }[] };

function Hosted({ contest: c, problems, busy, send, startSharing }: Props & { contest: Contest; startSharing: boolean }) {
  const [part, setPart] = useState<"share" | "problems" | "results" | "close" | null>(startSharing ? "share" : null);
  const [picked, setPicked] = useState<Set<number>>(new Set(c.problemIds));
  const [results, setResults] = useState<Results | null>(null);
  const update = (fields: Record<string, unknown>, done: string) => send("/api/cohorts", { action: "update", contestId: c.id, ...fields }, done);

  async function openResults() {
    setPart("results");
    const res = await fetch(`/api/cohorts/progress?cohortId=${c.id}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json) setResults(json);
    else { setPart(null); showToast("The results could not be loaded. Try again.", "error"); }
  }
  const tab = (key: typeof part, label: string, act: () => void) => (
    <button type="button" className={styles.link} aria-expanded={part === key} onClick={() => (part === key ? setPart(null) : act())}>{label}</button>
  );
  const url = part === "share" ? `${siteOrigin()}/contest/${c.slug}?code=${c.joinCode}` : "";
  const titles = new Map(problems.map((p) => [p.id, p.title]));
  const competitors = (results?.members ?? []).filter((m) => m.role === "student");
  const columns = (results?.challenges ?? []).map((ch, i) => ({ id: ch.id, i })).filter((ch) => c.problemIds.includes(ch.id));

  return (
    <li className={styles.hosted}>
      <h3>{c.name}</h3>
      <p className={styles.soft}>
        {c.phase === "over" ? "Closed. " : c.phase === "soon" ? "Not open yet. " : "Open. "}
        {c.phase === "soon" && c.startsAt ? <>Opens <When iso={c.startsAt} />. </> : null}
        {c.phase !== "over" && c.endsAt ? <>Closes <When iso={c.endsAt} />. </> : null}
        {c.problemIds.length} {c.problemIds.length === 1 ? "problem" : "problems"}, {c.people} {c.people === 1 ? "competitor" : "competitors"}.{c.frozen && c.phase !== "over" ? " The leaderboard is frozen." : ""}
      </p>
      <div className={styles.links}>
        {tab("share", "Share", () => setPart("share"))}
        {tab("results", "Results", () => void openResults())}
        {tab("problems", "Problems", () => { setPicked(new Set(c.problemIds)); setPart("problems"); })}
        {c.phase === "over" ? null : <button type="button" className={styles.link} disabled={busy} onClick={() => void update({ freezeAt: c.frozen ? null : new Date().toISOString() }, c.frozen ? "The leaderboard is live again." : "The leaderboard is frozen.")}>{c.frozen ? "Unfreeze leaderboard" : "Freeze leaderboard"}</button>}
        {c.phase === "over" ? <button type="button" className={styles.link} disabled={busy} onClick={() => void update({ endsAt: null }, "The contest is open again.")}>Open again</button> : tab("close", "Close", () => setPart("close"))}
      </div>

      {part === "share" ? (
        <div className={styles.share}>
          <span className={styles.qr}><QRCodeSVG value={url} size={132} bgColor="#ffffff" fgColor="#1c2b4a" title="Scan to join" /></span>
          <div>
            <p>Invite code</p>
            <p className={styles.bigCode}>{c.joinCode}</p>
            <button type="button" className={styles.secondary} onClick={() => void navigator.clipboard.writeText(url).then(() => showToast("Link copied.", "success"), () => showToast(url, "info"))}>Copy the link</button>
          </div>
        </div>
      ) : part === "close" ? (
        <div>
          <p>Close {c.name} now? Nobody can earn more points, and the results stay. You can open it again.</p>
          <div className={styles.buttons}>
            <button type="button" className={styles.primary} disabled={busy} onClick={() => void update({ endsAt: new Date().toISOString() }, "The contest is closed.").then((ok) => { if (ok) setPart(null); })}>Close it</button>
            <button type="button" className={styles.secondary} onClick={() => setPart(null)}>Keep it open</button>
          </div>
        </div>
      ) : part === "problems" ? (
        <div>
          <PickProblems problems={problems.filter((p) => !p.copy || c.problemIds.includes(p.id))} picked={picked} onPick={setPicked} />
          <div className={styles.buttons}>
            <button type="button" className={styles.primary} disabled={busy || !picked.size} onClick={() => {
              const slugs = problems.filter((p) => picked.has(p.id)).map((p) => p.slug);
              void send("/api/cohorts", { action: "setChallenges", contestId: c.id, challengeSlugs: slugs }, "Problems saved.").then((ok) => { if (ok) setPart(null); });
            }}>Save problems</button>
            <button type="button" className={styles.secondary} onClick={() => setPart(null)}>Cancel</button>
          </div>
        </div>
      ) : part === "results" ? (
        !results ? <p>Loading…</p> : competitors.length === 0 ? <p>Nobody has joined yet.</p> : (
          <div className={styles.scroll}>
            <table className={styles.results}>
              <thead><tr><th scope="col">Name</th><th scope="col">Solved</th>{columns.map((ch) => <th key={ch.id} scope="col">{titles.get(ch.id) ?? "Problem"}</th>)}</tr></thead>
              <tbody>{competitors.map((m) => (
                <tr key={m.userId}>
                  <th scope="row">{m.displayName}{m.studentId ? ` (${m.studentId})` : ""}</th>
                  <td>{columns.filter((ch) => m.statuses[ch.i] === "solved").length}</td>
                  {columns.map((ch) => <td key={ch.id}>{m.statuses[ch.i] === "solved" ? "Solved" : m.statuses[ch.i] === "attempted" ? "Tried" : ""}</td>)}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )
      ) : null}
    </li>
  );
}
