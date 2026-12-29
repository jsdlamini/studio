"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { SignInButton, SignUpButton, useAuth } from "@clerk/nextjs";
import { Button } from "@wiserfiles/ui/button";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { normalizeJoinCode } from "@/lib/class-list";

const INTENT_KEY = "wiserfiles-join-intent";

type JoinData = {
  course: { id: number; code: string; title: string; institution: string; period: string };
  cohort: { id: number; name: string; member_count: number };
  classListOnly: boolean;
  needsApproval: boolean;
  pending: boolean;
  /** Why the lecturer said no, or null when they didn't. */
  declined: string | null;
  alreadyMember: boolean;
};

type JoinState =
  | { kind: "loading" }
  | { kind: "error"; message: string; wrongTime?: boolean }
  | { kind: "ready"; data: JoinData };

export default function JoinPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const code = normalizeJoinCode(searchParams?.get("code") || "");
  const { isLoaded, isSignedIn } = useAuth();

  const [state, setState] = useState<JoinState>({ kind: "loading" });
  const [loadedCode, setLoadedCode] = useState("");
  const [codeInput, setCodeInput] = useState(code);
  const [joining, setJoining] = useState(false);
  const [studentId, setStudentId] = useState("");
  const [needsStudentId, setNeedsStudentId] = useState(false);
  const [notice, setNotice] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [declined, setDeclined] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    fetch(`/api/join?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setState({ kind: "error", message: json?.error || "This join link is not valid.", wrongTime: Boolean(json?.wrongTime) });
        } else {
          setState({ kind: "ready", data: json as JoinData });
          setWaiting(Boolean(json?.pending));
          setDeclined(json?.declined ?? null);
        }
        setLoadedCode(code);
      })
      .catch(() => {
        if (!cancelled) setState({ kind: "error", message: "Could not load this join link." });
      });
    return () => { cancelled = true; };
  }, [code, isSignedIn]);

  async function join(withStudentId = studentId) {
    setJoining(true);
    setNotice("");
    try {
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join", joinCode: code, studentId: withStudentId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (json?.needsStudentId) {
          setNeedsStudentId(true);
          setNotice(json.error);
        } else {
          setState({ kind: "error", message: json?.error || "Could not join this course." });
        }
        return;
      }
      if (json?.pending) {
        setWaiting(true);
        setDeclined(null);
        return;
      }
      // Straight into the class: no extra "you're in" screen to click through.
      router.replace(json?.courseId ? `/course/${json.courseId}` : "/research-studio");
    } catch {
      setNotice("Could not join. Check your connection and try again.");
    } finally {
      setJoining(false);
    }
  }

  // While the lecturer decides, keep checking, so the course opens by itself.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const res = await fetch(`/api/join?code=${encodeURIComponent(code)}`, { cache: "no-store" }).catch(() => null);
      const json = res?.ok ? ((await res.json().catch(() => null)) as JoinData | null) : null;
      if (json?.alreadyMember) router.replace(`/course/${json.course.id}`);
      else if (json && !json.pending) {
        setWaiting(false);
        setDeclined(json.declined ?? "");
      }
    }, 6_000);
    return () => clearInterval(timer);
  }, [waiting, code, router]);

  // Someone who pressed "Sign in to join" already chose to join, so finish the
  // job when they come back signed in.
  const autoJoined = useRef(false);
  useEffect(() => {
    if (!isSignedIn || state.kind !== "ready" || autoJoined.current) return;
    let intent = "";
    try {
      intent = sessionStorage.getItem(INTENT_KEY) || "";
    } catch { /* storage blocked: they press Join instead */ }
    if (state.data.pending || state.data.declined !== null) return;
    if (intent !== code && !state.data.alreadyMember) return;
    autoJoined.current = true;
    try { sessionStorage.removeItem(INTENT_KEY); } catch { /* ignore */ }
    if (state.data.alreadyMember) router.replace(`/course/${state.data.course.id}`);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    else void join("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn, state, code]);

  function rememberIntent() {
    try { sessionStorage.setItem(INTENT_KEY, code); } catch { /* ignore */ }
  }

  if (!code) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
        <div className="w-full rounded-xl border border-border bg-popover p-8 text-center">
          <h1 className="font-display text-2xl font-bold">Join a course</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Paste the join link or code your teacher shared with you.
          </p>
          <form
            className="mx-auto mt-5 flex max-w-sm gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const value = normalizeJoinCode(codeInput);
              if (!value) return;
              router.replace(`/join?code=${encodeURIComponent(value)}`);
            }}
          >
            <Input
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="e.g. AB3K9X"
              aria-label="Join code or link"
            />
            <Button type="submit">Continue</Button>
          </form>
        </div>
      </main>
    );
  }

  if (loadedCode !== code || state.kind === "loading") {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
        <p className="text-center text-muted-foreground">Loading…</p>
      </main>
    );
  }

  if (state.kind === "error") {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
        <div className="w-full rounded-xl border border-rose-200 bg-rose-50 p-8 text-center">
          <h1 className="font-display text-xl font-bold text-rose-700">{state.wrongTime ? "Not open for joining" : "Link not available"}</h1>
          <p className="mt-2 text-sm text-rose-600">{state.message}</p>
          {state.wrongTime ? null : <p className="mt-4 text-xs text-rose-500">Ask your teacher to share a fresh link.</p>}
        </div>
      </main>
    );
  }

  const { course, cohort, alreadyMember, classListOnly, needsApproval } = state.data;
  const returnUrl = `/join?code=${encodeURIComponent(code)}`;

  if (isSignedIn && alreadyMember) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
        <p className="text-center text-muted-foreground">Opening {course.code}…</p>
      </main>
    );
  }

  if (isSignedIn && waiting) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
        <div role="status" className="w-full rounded-xl border border-border bg-popover p-8 text-center">
          <h1 className="font-display text-2xl font-bold">Request sent</h1>
          <p className="mt-2 text-sm">Your lecturer has to let you into {course.code} {course.title}.</p>
          <p className="mt-2 text-sm text-muted-foreground">Keep this page open and the course opens by itself. You can also close it and find the course under Your courses later.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4 py-12">
      <div className="w-full rounded-xl border border-border bg-popover p-8 text-center">
        <h1 className="font-display text-2xl font-bold">{course.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {course.code}
          {course.period ? ` · ${course.period}` : ""}
          {course.institution ? ` · ${course.institution}` : ""}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {cohort.member_count} member{cohort.member_count === 1 ? "" : "s"} enrolled
        </p>

        {isLoaded && !isSignedIn ? (
          <div className="mt-6 flex flex-col items-center gap-3" onClickCapture={rememberIntent}>
            <SignUpButton mode="modal" forceRedirectUrl={returnUrl} signInForceRedirectUrl={returnUrl}>
              <Button>Create account and join</Button>
            </SignUpButton>
            <SignInButton mode="modal" forceRedirectUrl={returnUrl} signUpForceRedirectUrl={returnUrl}>
              <Button variant="outline">I already have an account</Button>
            </SignInButton>
            <p className="text-xs text-muted-foreground">Your lecturer can see your name, email, student number, assignment work and the last day you practised.</p>
          </div>
        ) : isLoaded && isSignedIn ? (
          <form
            className="mx-auto mt-6 flex max-w-xs flex-col gap-3 text-left"
            onSubmit={(e) => {
              e.preventDefault();
              void join();
            }}
          >
            {needsStudentId || classListOnly || needsApproval ? (
              <div className="space-y-1.5">
                <Label htmlFor="student-id">Student number{needsApproval && !needsStudentId ? " (helps your lecturer recognise you)" : ""}</Label>
                <Input
                  id="student-id"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-describedby={notice ? "join-notice" : undefined}
                />
              </div>
            ) : null}
            {declined !== null ? (
              <div role="alert" className="rounded-lg bg-muted p-3 text-sm">
                <p className="font-medium">Your lecturer did not accept your request.</p>
                {declined ? <p className="mt-1">{declined}</p> : null}
              </div>
            ) : null}
            {notice ? <p id="join-notice" role="alert" className="text-sm text-rose-600">{notice}</p> : null}
            <Button type="submit" disabled={joining}>{joining ? "One moment…" : needsApproval ? (declined !== null ? "Ask again" : "Ask to join") : "Join this course"}</Button>
            <p className="text-xs text-muted-foreground">Your lecturer can see your name, email, student number, assignment work and the last day you practised.</p>
          </form>
        ) : null}
      </div>
    </main>
  );
}
