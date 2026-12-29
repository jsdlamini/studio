"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SignInButton, SignUpButton } from "@clerk/nextjs";
import { showToast } from "@wiserfiles/ui/toast";
import ContestHosting from "@/components/contest-hosting";
import { formatDue } from "@/lib/due";
import { latePlace } from "@/lib/contest-text";
import type { Contest, ContestsPage, Problem } from "@/lib/contests";
import styles from "./contests-home.module.css";

type Board = {
  scoringMode: string;
  teamMode: boolean;
  frozen: boolean;
  entries: { userId: string; displayName: string; points: number; solved: number; penalty?: number }[];
  me: { displayName: string; optedIn: boolean };
};

export type Send = (url: string, body: Record<string, unknown>, done?: string) => Promise<Record<string, unknown> | null>;

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const never = () => () => undefined;

/** A time in the reader's own time zone, which only the browser knows. */
export function When({ iso }: { iso: string }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return <time dateTime={iso}>{inBrowser ? formatDue(iso) : "…"}</time>;
}

export default function ContestsHome({ contests, problems, currentId, userId, canHost }: ContestsPage & { userId: string | null; canHost: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [board, setBoard] = useState<Board | null>(null);
  const [boardFailed, setBoardFailed] = useState(false);

  const loadBoard = useCallback(async () => {
    if (!userId) return;
    const res = await fetch("/api/leaderboard", { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json) setBoard(json);
    setBoardFailed(!json);
  }, [userId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBoard();
    // Contests open and close, and others keep solving, while the page is open.
    const timer = setInterval(() => {
      if (document.hidden) return;
      router.refresh();
      void loadBoard();
    }, 30_000);
    return () => clearInterval(timer);
  }, [loadBoard, router]);

  const send = useCallback<Send>(async (url, body, done) => {
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) {
        showToast(json?.error || "That didn't work. Try again.", "error");
        return null;
      }
      if (done) showToast(done, "success");
      router.refresh();
      void loadBoard();
      return json;
    } catch {
      showToast("That didn't work. Check your connection and try again.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  }, [loadBoard, router]);

  const current = contests.find((c) => c.id === currentId) ?? null;
  // A host finds their own under "Contests you run".
  const listed = contests.filter((c) => !(canHost && c.isHost));
  const open = listed.filter((c) => c.phase === "live").sort((a, b) => Number(b.id === currentId) - Number(a.id === currentId) || Number(b.joined) - Number(a.joined));
  const soon = listed.filter((c) => c.phase === "soon").reverse();
  const over = listed.filter((c) => c.phase === "over");
  const row = (c: Contest) => <ContestRow key={c.id} contest={c} current={c.id === currentId} signedIn={Boolean(userId)} busy={busy} send={send} />;

  return (
    <main className={styles.page}>
      <header>
        <div>
          <h1>Contests</h1>
          <p>Solve Python and C++ problems, earn points and see where you stand. Each answer is checked by running your code.</p>
        </div>
      </header>

      <div className={styles.body}>
        <div className={styles.main}>
          <section aria-labelledby="open-now">
            <h2 id="open-now">Open now</h2>
            {open.length ? <ul className={styles.rows}>{open.map(row)}</ul> : (
              <p className={styles.empty}>No contest is open at the moment. {userId ? "If you were given an invite code, use it here to join. The practice problems below are always open." : "The practice problems below are always open."}</p>
            )}
          </section>
          {soon.length ? (
            <section aria-labelledby="coming-up"><h2 id="coming-up">Coming up</h2><ul className={styles.rows}>{soon.map(row)}</ul></section>
          ) : null}

          {canHost ? <ContestHosting contests={contests.filter((c) => c.isHost)} problems={problems} busy={busy} send={send} /> : null}

          <Practice problems={problems} signedIn={Boolean(userId)} />

          {over.length ? (
            <section aria-labelledby="finished"><h2 id="finished">Finished</h2><ul className={styles.rows}>{over.slice(0, 10).map(row)}</ul></section>
          ) : null}
        </div>

        <div className={styles.side}>
          {userId ? (
            <>
              <JoinWithCode busy={busy} send={send} onCourse={(id) => router.push(`/course/${id}`)} />
              <Leaderboard board={board} failed={boardFailed} me={current?.team ? `team-${current.team.id}` : userId} name={current?.name ?? null} busy={busy} send={send} retry={loadBoard} />
            </>
          ) : (
            <section className={styles.panel}>
              <h2>Take part</h2>
              <p>You need a free account to join a contest and to have your answers checked.</p>
              <div className={styles.buttons}>
                <SignUpButton mode="modal"><button type="button" className={styles.primary}>Create an account</button></SignUpButton>
                <SignInButton mode="modal"><button type="button" className={styles.secondary}>Sign in</button></SignInButton>
              </div>
            </section>
          )}
          <section className={styles.how} aria-labelledby="how">
            <h2 id="how">How it works</h2>
            <dl>
              <dt>Solving a problem</dt>
              <dd>It opens in the editor with some starter code. When you submit, your program is run on inputs you can&apos;t see, and the first one that fails is shown to you.</dd>
              <dt>Trying without risk</dt>
              <dd>&ldquo;Practice&rdquo; in the editor checks your answer without recording points or a wrong try.</dd>
              <dt>Most points</dt>
              <dd>Harder problems are worth more. If two people are level, whoever solved their first problem sooner is ahead. Hints cost points.</dd>
              <dt>Fewest penalties</dt>
              <dd>The most problems solved wins. Ties go to the lowest penalty: the minutes from the start to each solve, plus 20 for every wrong try on a problem you solve.</dd>
              <dt>Where points go</dt>
              <dd>To the open contest you joined last. When none is open, they count as practice.</dd>
              <dt>After a contest closes</dt>
              <dd>Its leaderboard never changes. You can still join and solve the problems, and you alone are shown the position your points would have given you.</dd>
            </dl>
          </section>
        </div>
      </div>
    </main>
  );
}

function ContestRow({ contest: c, current, signedIn, busy, send }: { contest: Contest; current: boolean; signedIn: boolean; busy: boolean; send: Send }) {
  const href = `/contest/${c.slug}`;
  return (
    <li className={styles.contest}>
      <div className={styles.about}>
        <h3>{c.isPublic || c.joined ? <Link href={href}>{c.name}</Link> : c.name}</h3>
        {c.example ? <p>A sample contest to try things out. The other competitors are made up.</p> : c.description ? <p>{c.description}</p> : null}
        <p className={styles.soft}>
          {c.phase === "soon" && c.startsAt ? <>Starts <When iso={c.startsAt} />. </> : null}
          {c.endsAt ? <>{c.phase === "over" ? "Ended" : "Ends"} <When iso={c.endsAt} />. </> : null}
          {c.problemIds.length ? count(c.problemIds.length, "problem") : "All practice problems"}, {count(c.people, "competitor")}. {c.teamMode ? "Teams. " : ""}{c.scoring === "icpc" ? "Fewest penalties wins." : "Most points wins."}
        </p>
        {c.prizes.length ? <p>Prizes: {c.prizes.join(", ")}</p> : null}
        {c.late?.solvedIds.length ? (
          <p className={styles.late}><strong>{latePlace(c.late, c.scoring)}</strong> You solved {count(c.late.solvedIds.length, "problem")} after it closed, so the leaderboard has not changed.</p>
        ) : null}
        {c.joined && c.problemIds.length && !c.late?.joinedLate ? (
          <p className={styles.progress}>
            <span className={styles.track} aria-hidden="true"><i style={{ width: `${(c.solved / c.problemIds.length) * 100}%` }} /></span>
            {c.solved} of {c.problemIds.length} solved{current && c.phase === "live" ? ". Your points go here." : ""}
          </p>
        ) : null}
        {c.joined && c.teamMode && c.phase !== "over" ? <Team contest={c} busy={busy} send={send} /> : null}
      </div>
      <div className={styles.act}>
        {c.joined || c.phase === "over" || c.isHost ? (
          c.isPublic || c.joined ? <Link href={href} className={c.joined && c.phase === "live" ? styles.primary : styles.secondary}>{c.phase === "over" ? "See results" : c.joined && c.phase === "live" ? "Go to problems" : "Open"}</Link> : null
        ) : signedIn ? (
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void send(`/api/contest/${c.slug}`, {}, `You have joined ${c.name}.`)}>Join</button>
        ) : (
          <Link href={href} className={styles.secondary}>Look inside</Link>
        )}
      </div>
    </li>
  );
}

function Team({ contest: c, busy, send }: { contest: Contest; busy: boolean; send: Send }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  if (c.team) return <p>Your team is {c.team.name}. Teammates join with the code <strong className={styles.code}>{c.team.joinCode}</strong></p>;
  return (
    <div className={styles.team}>
      <p>You need a team before you can submit.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void send("/api/teams", { action: "create", contestId: c.id, name }, "Your team is ready. Share its code."); }}>
        <label>Start a team<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Team name" /></label>
        <button type="submit" className={styles.secondary} disabled={busy || !name.trim()}>Start</button>
      </form>
      <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) void send("/api/teams", { action: "join", contestId: c.id, joinCode: code }, "You are in the team."); }}>
        <label>Or join one<input value={code} maxLength={12} onChange={(e) => setCode(e.target.value)} placeholder="Team code" autoCapitalize="characters" autoComplete="off" /></label>
        <button type="submit" className={styles.secondary} disabled={busy || !code.trim()}>Join</button>
      </form>
    </div>
  );
}

function JoinWithCode({ busy, send, onCourse }: { busy: boolean; send: Send; onCourse: (id: number) => void }) {
  const [code, setCode] = useState("");
  async function join(e: FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    const done = await send("/api/cohorts", { action: "join", joinCode: code });
    if (!done) return;
    setCode("");
    // Course codes work here too.
    if (typeof done.courseId === "number") {
      showToast(done.pending ? "Your lecturer has to let you in first." : "You have joined the course.", "success");
      if (!done.pending) onCourse(done.courseId);
    } else showToast(done.late ? "This contest has closed, but you can still solve its problems and see where you would have come." : "You have joined the contest.", "success");
  }
  return (
    <section className={styles.panel} aria-labelledby="join">
      <h2 id="join">Have an invite code?</h2>
      <form className={styles.inline} onSubmit={(e) => void join(e)}>
        <input value={code} onChange={(e) => setCode(e.target.value)} aria-label="Invite code" placeholder="Code from the host" autoCapitalize="characters" autoComplete="off" />
        <button type="submit" className={styles.primary} disabled={busy || !code.trim()}>Join</button>
      </form>
    </section>
  );
}

function Leaderboard({ board, failed, me, name, busy, send, retry }: { board: Board | null; failed: boolean; me: string; name: string | null; busy: boolean; send: Send; retry: () => Promise<void> }) {
  const [naming, setNaming] = useState(false);
  const [draft, setDraft] = useState("");
  const penalties = board?.scoringMode === "icpc";
  const ranked = (board?.entries ?? []).map((e, i) => ({ ...e, rank: i + 1 }));
  const mine = ranked.find((e) => e.userId === me);
  const shown = ranked.slice(0, 10);
  if (mine && mine.rank > 10) shown.push(mine);
  const save = async (optedIn: boolean) => {
    const displayName = optedIn ? draft.trim() : board?.me.displayName ?? "";
    if (await send("/api/challenges/opt-in", { displayName, optedIn }, optedIn ? "Saved." : "You are off the leaderboard.")) setNaming(false);
  };
  return (
    <section aria-labelledby="board">
      <h2 id="board">Leaderboard</h2>
      <p className={styles.soft}>{name ?? "Practice outside contests"}</p>
      {!board ? (failed ? (
        <p>The leaderboard could not be loaded. <button type="button" className={styles.link} onClick={() => void retry()}>Try again</button></p>
      ) : <p>Loading…</p>) : (
        <>
          {board.frozen ? <p>Frozen by the host. New solves show when the contest ends.</p> : null}
          {shown.length ? (
            <table className={styles.board}>
              <thead><tr><th scope="col">#</th><th scope="col">Name</th><th scope="col">Solved</th><th scope="col">{penalties ? "Penalty" : "Points"}</th></tr></thead>
              <tbody>{shown.map((e) => (
                <tr key={e.userId} className={e.userId === me ? styles.me : undefined}>
                  <td>{e.rank}</td><td>{e.displayName || "No name"}{e.userId === me ? " (you)" : ""}</td><td>{e.solved}</td><td>{penalties ? e.penalty : e.points}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p>Nobody is on it yet.</p>}
          {board.teamMode ? null : naming ? (
            <form className={styles.inline} onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void save(true); }}>
              <input value={draft} maxLength={40} onChange={(e) => setDraft(e.target.value)} aria-label="Name others see" placeholder="Name others see" autoFocus />
              <button type="submit" className={styles.primary} disabled={busy || !draft.trim()}>Save</button>
            </form>
          ) : (
            <p>
              <button type="button" className={styles.link} onClick={() => { setDraft(board.me.displayName); setNaming(true); }}>{board.me.optedIn ? "Change my name" : "Put me on the leaderboard"}</button>
              {board.me.optedIn ? <button type="button" className={styles.link} disabled={busy} onClick={() => void save(false)}>Take me off</button> : null}
            </p>
          )}
        </>
      )}
    </section>
  );
}

const LEVELS = ["easy", "medium", "hard"] as const;
const LEVEL_NAME = { easy: "Easy", medium: "Medium", hard: "Hard" };

function Practice({ problems, signedIn }: { problems: Problem[]; signedIn: boolean }) {
  const [language, setLanguage] = useState<Problem["language"]>("python");
  const list = problems.filter((p) => p.language === language && !p.copy);
  const solved = list.filter((p) => p.solved).length;
  const next = list.find((p) => !p.solved);
  const href = (p: Problem) => `/research-studio?challenge=${encodeURIComponent(p.slug)}`;
  return (
    <section aria-labelledby="practice">
      <div className={styles.head}>
        <h2 id="practice">Practice problems</h2>
        <div className={styles.switch} role="group" aria-label="Language">
          {(["python", "cpp"] as const).map((l) => (
            <button key={l} type="button" aria-pressed={language === l} onClick={() => setLanguage(l)}>{l === "cpp" ? "C++" : "Python"}</button>
          ))}
        </div>
      </div>
      <p>
        {signedIn ? `You have solved ${solved} of ${list.length}.` : `${count(list.length, "problem")}, from first steps to sorting and secret messages.`}
      </p>
      {signedIn && next ? <p><Link href={href(next)} className={styles.secondary}>{solved ? "Next" : "Start with"}: {next.title}</Link></p> : null}
      {LEVELS.map((level) => {
        const group = list.filter((p) => p.difficulty === level);
        if (!group.length) return null;
        return (
          <details key={level} className={styles.level} open={level === (next?.difficulty ?? "easy")}>
            <summary><h3>{LEVEL_NAME[level]}</h3><span>{signedIn ? `${group.filter((p) => p.solved).length} of ${group.length} solved` : count(group.length, "problem")}</span></summary>
            <ul className={styles.problems}>
              {group.map((p) => {
                const inside = (
                  <>
                    <span className={styles.tick} data-solved={p.solved || undefined}>{p.solved ? <svg viewBox="0 0 16 16" role="img" aria-label="Solved"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.4" /></svg> : null}</span>
                    <span><strong>{p.title}</strong><span>{p.summary}</span></span>
                    <span className={styles.points}>{p.points} points</span>
                  </>
                );
                return (
                  <li key={p.id}>
                    {signedIn ? <Link href={href(p)}>{inside}</Link>
                      : <SignInButton mode="modal" forceRedirectUrl={href(p)}><button type="button">{inside}</button></SignInButton>}
                  </li>
                );
              })}
            </ul>
          </details>
        );
      })}
    </section>
  );
}
