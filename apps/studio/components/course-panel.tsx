"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { Button } from "@wiserfiles/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@wiserfiles/ui/dialog";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import { normalizeJoinCode } from "@/lib/class-list";
import { showToast } from "@wiserfiles/ui/toast";
import type { JoinPolicy } from "@/lib/class-list";
import { JOIN_POLICIES } from "@/components/course-invite";
import CoursePhotoField, { savePhoto, type PhotoChange } from "@/components/course-photo-field";
import CourseScene from "@/components/course-scene";
import type { DueWork } from "@/components/studio-home";
import { formatDue } from "@/lib/due";
import { draftProblem, periodPayload, type CourseTiming, type PeriodDraft } from "@/lib/course-period";
import { CycleState, PeriodFields } from "@/components/course-cycle";
import { courseLook } from "@/lib/course-look";
import { coursePhotos } from "@/lib/subject-photo";
import Bin from "@/components/bin";
import styles from "./studio-home.module.css";

type Contents = { students: number; marks: number; work: number };
const some = (n: number, one: string, many: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;

/** What disappears with a course, in one sentence. */
function whatGoes(c: Contents | null): string {
  if (!c) return "Its students, marks, notes and handed-in work go with it.";
  const parts = [
    c.marks ? some(c.marks, "mark", "marks") : "",
    c.work ? `${some(c.work, "piece", "pieces")} of handed-in work` : "",
    "its notes, groups and assignments",
  ].filter(Boolean);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `${c.students ? `${some(c.students, "student loses", "students lose")} access. ` : ""}${list[0].toUpperCase()}${list.slice(1)} go with it.`;
}

export type Course = {
  id: number;
  code: string;
  title: string;
  institution: string;
  timing: CourseTiming;
  owner_id: string;
  cohort_id: number | null;
  member_count: number;
  waiting_count: number;
  group_waiting: number;
  my_role: string | null;
  is_owner: boolean;
  is_teacher: boolean;
  join_code: string | null;
  /** The address of the course's own photo, when it has one. */
  photo?: string | null;
};

/** A course's own colours, for the page it is on. */
export function courseColours(course: { id: number }): CSSProperties {
  const look = courseLook(course);
  return { "--band": look.band, "--deep": look.deep, "--day": look.day, "--night": look.night, "--onNight": look.onNight } as CSSProperties;
}

const FIRST_SHOWN = 8;
const ALWAYS_OPEN: PeriodDraft = { always: true, first: "", last: "", name: "" };

export default function CoursePanel({ due = [], onCourses }: { due?: DueWork[]; onCourses?: (courses: Course[]) => void }) {
  const { isLoaded, isSignedIn } = useAuth();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const tellParent = useRef(onCourses);
  useEffect(() => { tellParent.current = onCourses; });

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [pending, setPending] = useState<{ id: number; code: string; title: string; status: string; reason: string; join_code: string | null }[]>([]);

  const [formCode, setFormCode] = useState("");
  const [formTitle, setFormTitle] = useState("");
  const [formInstitution, setFormInstitution] = useState("");
  const [formPolicy, setFormPolicy] = useState<JoinPolicy>("open");
  const [formPeriod, setFormPeriod] = useState(ALWAYS_OPEN);
  const [formGroups, setFormGroups] = useState("");
  const [formGroupSize, setFormGroupSize] = useState("50");
  const [formPhoto, setFormPhoto] = useState<PhotoChange>(null);
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);

  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [joinError, setJoinError] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);

  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [editCode, setEditCode] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editInstitution, setEditInstitution] = useState("");
  const [editPhoto, setEditPhoto] = useState<PhotoChange>(null);
  const [editError, setEditError] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const cRes = await fetch("/api/courses", { cache: "no-store" });
      if (cRes.ok) {
        const json = await cRes.json();
        const list: Course[] = Array.isArray(json.courses) ? json.courses : [];
        setCourses(list);
        tellParent.current?.(list);
        setCanCreate(Boolean(json.canCreate));
        setPending(Array.isArray(json.requests) ? json.requests : []);
        setError("");
      } else {
        setError("Could not load your courses.");
        return;
      }
    } catch {
      setError("Could not load your courses.");
    }
  }, []);

  useEffect(() => {
    if (!isSignedIn) return;
    // Fetch-on-mount is intentional; results land in async callbacks.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [isSignedIn, load]);

  async function createCourse() {
    const code = formCode.trim();
    const title = formTitle.trim();
    if (!code || !title) {
      setFormError("Course code and title are required.");
      return;
    }
    const problem = draftProblem(formPeriod);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormBusy(true);
    setFormError("");
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          code,
          title,
          institution: formInstitution.trim(),
          policy: formPolicy,
          period: periodPayload(formPeriod),
          groupCount: Number(formGroups) || 0,
          groupSize: Number(formGroupSize) || 50,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setFormError(json?.error || "Could not create the course.");
        return;
      }
      if (await savePhoto(json.course.id, formPhoto)) {
        // The course exists, so sending the form again would only say its code is taken.
        setCreateOpen(false);
        showToast("The course was created, but its photo was not saved. Add it again under Edit details.", "error");
        await load();
        return;
      }
      // Straight to the QR code and link, the next thing a lecturer needs.
      window.location.assign(`/course/${json.course.id}?invite=1`);
    } catch {
      setFormError("Could not create the course.");
    } finally {
      setFormBusy(false);
    }
  }

  async function joinCourse() {
    const code = normalizeJoinCode(joinCodeInput);
    if (!code) {
      setJoinError("Enter the code or paste the link.");
      return;
    }
    setJoinBusy(true);
    setJoinError("");
    try {
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join", joinCode: code }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        if (json?.needsStudentId) {
          // The join page asks for the student number.
          window.location.assign(`/join?code=${encodeURIComponent(code)}`);
          return;
        }
        setJoinError(json?.error || "Could not join this course.");
        return;
      }
      if (json?.pending) {
        setJoinOpen(false);
        setJoinCodeInput("");
        showToast("Request sent. Your lecturer will let you in.", "success");
        await load();
        return;
      }
      if (json?.courseId) {
        window.location.assign(`/course/${json.courseId}`);
        return;
      }
      setJoinOpen(false);
      setJoinCodeInput("");
      showToast("Joined course", "success");
      await load();
    } catch {
      setJoinError("Could not join this course.");
    } finally {
      setJoinBusy(false);
    }
  }

  function openEdit(course: Course) {
    setEditingCourse(course);
    setEditCode(course.code);
    setEditTitle(course.title);
    setEditInstitution(course.institution);
    setEditPhoto(null);
    setEditError("");
  }

  async function updateCourse() {
    if (!editingCourse) return;
    const code = editCode.trim();
    const title = editTitle.trim();
    if (!code || !title) {
      setEditError("Course code and title are required.");
      return;
    }
    setEditBusy(true);
    setEditError("");
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          courseId: editingCourse.id,
          code,
          title,
          institution: editInstitution.trim(),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setEditError(json?.error || "Could not update the course.");
        return;
      }
      const photoProblem = await savePhoto(editingCourse.id, editPhoto);
      if (photoProblem) {
        setEditError(photoProblem);
        return;
      }
      setEditingCourse(null);
      showToast("Course updated", "success");
      await load();
    } catch {
      setEditError("Could not update the course.");
    } finally {
      setEditBusy(false);
    }
  }

  const [deleting, setDeleting] = useState<{ course: Course; contents: Contents | null } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [binChanged, setBinChanged] = useState(0);

  function askToDelete(course: Course) {
    setDeleting({ course, contents: null });
    setDeleteError("");
    void fetch(`/api/bin?courseId=${course.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((contents) => setDeleting((now) => (now?.course.id === course.id ? { course, contents } : now)))
      .catch(() => undefined);
  }

  async function deleteCourse(course: Course) {
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const res = await fetch("/api/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", courseId: course.id, confirm: true }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setDeleteError(json?.error || "The course could not be deleted.");
        return;
      }
      setDeleting(null);
      setBinChanged((n) => n + 1);
      showToast("Course deleted. You can put it back for 30 days.", "success");
      await load();
    } catch {
      setDeleteError("The course could not be deleted. Check your connection.");
    } finally {
      setDeleteBusy(false);
    }
  }

  useEffect(() => {
    if (menuFor === null) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.("[data-course-menu]")) setMenuFor(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [menuFor]);

  const shown = showAll ? courses ?? [] : (courses ?? []).slice(0, FIRST_SHOWN);
  const photos = coursePhotos(courses ?? []);
  const small = `${styles.secondary} ${styles.small}`;

  return (
    <section id="courses" className={styles.section}>
      <div className={styles.head}>
        <h2>Your courses</h2>
        {isSignedIn ? (
          <div className={styles.actions}>
            <button type="button" className={small} onClick={() => { setJoinError(""); setJoinOpen(true); }}>Join a course</button>
            {canCreate ? <button type="button" className={small} onClick={() => { setFormError(""); setFormPhoto(null); setCreateOpen(true); }}>Create course</button> : null}
          </div>
        ) : null}
      </div>

      {pending.map((c) => (
        <p key={c.id} role="status" className={styles.note}>
          {c.status === "pending" ? (
            <>You asked to join {c.code} {c.title}. It appears here when your lecturer accepts you.</>
          ) : (
            <>
              Your request to join {c.code} {c.title} was not accepted.
              {c.reason ? <strong>{c.reason}</strong> : null}{" "}
              {c.join_code ? <Link href={`/join?code=${c.join_code}`} className="font-medium text-primary underline">Ask again</Link> : null}
            </>
          )}
        </p>
      ))}

      {!isLoaded ? (
        <p className={styles.soft}>Loading your courses…</p>
      ) : !isSignedIn ? (
        <div className={styles.empty}>
          <p>Does your lecturer use Studio? Sign in, then open the link or enter the code they gave you.</p>
          <SignInButton mode="modal"><button type="button" className={small}>Sign in</button></SignInButton>
        </div>
      ) : error ? (
        <div className={styles.empty}><p role="alert">{error}</p><button type="button" className={small} onClick={() => void load()}>Try again</button></div>
      ) : courses === null ? (
        <p className={styles.soft}>Loading your courses…</p>
      ) : courses.length === 0 ? (
        <div className={styles.empty}>
          <p>{canCreate ? "You have no courses yet. Create one to get a link and QR code for your students." : "You are not in a course yet. Join with the link or code from your lecturer."}</p>
        </div>
      ) : (
        <>
          <ul className={styles.courses}>
            {shown.map((course) => {
              const next = due.find((d) => d.courseId === course.id);
              return (
                <li key={course.id} className={`${styles.course} ${course.is_teacher ? styles.taught : ""}`} style={courseColours(course)}>
                  <div className={styles.about}>
                    <h3><Link href={`/course/${course.id}`}>{course.title}</Link></h3>
                    <p>{course.code}, {course.member_count} member{course.member_count === 1 ? "" : "s"}{course.is_teacher ? ". You teach this course." : ""}</p>
                    {course.timing.name || course.timing.closesAt || course.timing.state !== "open" ? <p>{course.timing.name ? `${course.timing.name}. ` : ""}<CycleState timing={course.timing} /></p> : null}
                    {course.waiting_count ? <p className={styles.next}>{course.waiting_count} waiting to join</p> : null}
                    {course.group_waiting ? <p className={styles.next}>{course.group_waiting} waiting for a group</p> : null}
                    {next ? <p className={styles.next}>{next.title}{next.dueAt ? `, ${next.state === "late" ? "was due" : "due"} ${formatDue(next.dueAt)}` : ""}{next.timeLimitMinutes != null ? `, ${next.timeLimitMinutes} minute test` : next.total ? `, ${next.solved} of ${next.total} done` : ""}</p> : null}
                  </div>
                  <CourseScene photo={photos.get(course.id)!} ownPhoto={course.photo} dueAt={due.flatMap((d) => (d.courseId === course.id && d.dueAt ? [d.dueAt] : []))} />
                  {course.is_teacher ? (
                    <div className={styles.more} data-course-menu>
                      <button type="button" aria-label={`Options for ${course.code}`} aria-expanded={menuFor === course.id} onClick={() => setMenuFor(menuFor === course.id ? null : course.id)}>
                        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="currentColor"><circle cx="4" cy="10" r="1.8" /><circle cx="10" cy="10" r="1.8" /><circle cx="16" cy="10" r="1.8" /></svg>
                      </button>
                      {menuFor === course.id ? (
                        <div className={styles.menu}>
                          <button type="button" onClick={() => { setMenuFor(null); openEdit(course); }}>Edit details</button>
                          <Link href={`/course/${course.id}#cycle`}>Dates and new cycle</Link>
                          <button type="button" onClick={() => { setMenuFor(null); askToDelete(course); }}>Delete course</button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {due.some((d) => d.dueAt) ? <p className={styles.key}>The road is the next five weeks. Each dot is work to hand in.</p> : null}
          {courses.length > FIRST_SHOWN ? (
            <button type="button" className={`${small} ${styles.showAll}`} onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${courses.length} courses`}</button>
          ) : null}
        </>
      )}

      {isSignedIn && canCreate ? <Bin kind="course" changed={binChanged} onRestored={() => void load()} /> : null}

      <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete {deleting?.course.code} {deleting?.course.title}?</DialogTitle>
            <DialogDescription>{deleting ? whatGoes(deleting.contents) : ""}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">You can put it all back for 30 days, from Deleted courses. After that it is gone for good.</p>
          {deleting?.contents?.marks ? <p className="text-sm">To keep the marks yourself, download them from the course first.</p> : null}
          {deleteError ? <p role="alert" className="text-sm text-destructive">{deleteError}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="destructive" disabled={deleteBusy} onClick={() => deleting && void deleteCourse(deleting.course)}>{deleteBusy ? "Deleting…" : "Delete course"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create course dialog */}
      <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open) setFormError(""); }}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Create a course</DialogTitle>
            <DialogDescription>Next you get a QR code and a link for your students.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-code">Course code</Label>
              <Input id="course-code" value={formCode} onChange={(e) => { setFormCode(e.target.value); setFormError(""); }} placeholder="e.g. CSC111" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-title">Course title</Label>
              <Input id="course-title" value={formTitle} onChange={(e) => { setFormTitle(e.target.value); setFormError(""); }} placeholder="e.g. Introduction to Computer Science" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-institution">Institution (optional)</Label>
              <Input id="course-institution" value={formInstitution} onChange={(e) => setFormInstitution(e.target.value)} placeholder="e.g. UNESWA" />
            </div>
            <CoursePhotoField id="course-photo" change={formPhoto} onChange={setFormPhoto} />
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Who can join</legend>
              {JOIN_POLICIES.map(([value, label]) => (
                <label key={value} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm">
                  <input type="radio" name="new-course-policy" checked={formPolicy === value} onChange={() => setFormPolicy(value)} />
                  {label}
                </label>
              ))}
            </fieldset>
            <PeriodFields id="new-course" draft={formPeriod} onChange={(d) => { setFormPeriod(d); setFormError(""); }} />
            <div className="flex gap-3">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="course-groups">Practical groups (optional)</Label>
                <Input id="course-groups" type="number" min={0} max={26} value={formGroups} onChange={(e) => setFormGroups(e.target.value)} placeholder="How many" />
              </div>
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="course-group-size">Students in each</Label>
                <Input id="course-group-size" type="number" min={1} max={200} value={formGroupSize} onChange={(e) => setFormGroupSize(e.target.value)} disabled={!Number(formGroups)} />
              </div>
            </div>
            {formError ? <p className="text-xs font-semibold text-destructive">{formError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={createCourse} disabled={formBusy}>
              {formBusy ? "Creating…" : "Create course"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit course dialog */}
      <Dialog open={editingCourse !== null} onOpenChange={(open) => { if (!open) { setEditingCourse(null); setEditError(""); } }}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Edit course</DialogTitle>
            <DialogDescription>Update the code, title, institution and photo for this course.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-course-code">Course code</Label>
              <Input id="edit-course-code" value={editCode} onChange={(e) => { setEditCode(e.target.value); setEditError(""); }} placeholder="e.g. CSC111" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-course-title">Course title</Label>
              <Input id="edit-course-title" value={editTitle} onChange={(e) => { setEditTitle(e.target.value); setEditError(""); }} placeholder="e.g. Introduction to Computer Science" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-course-institution">Institution (optional)</Label>
              <Input id="edit-course-institution" value={editInstitution} onChange={(e) => setEditInstitution(e.target.value)} placeholder="e.g. UNESWA" />
            </div>
            {editingCourse ? <CoursePhotoField id="edit-course-photo" current={editingCourse.photo} change={editPhoto} onChange={setEditPhoto} /> : null}
            {editError ? <p className="text-xs font-semibold text-destructive">{editError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditingCourse(null); setEditError(""); }}>Cancel</Button>
            <Button onClick={updateCourse} disabled={editBusy}>
              {editBusy ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Join dialog */}
      <Dialog open={joinOpen} onOpenChange={(open) => { setJoinOpen(open); if (!open) setJoinError(""); }}>
        <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Join a course</DialogTitle>
            <DialogDescription>Paste the join code or link your teacher shared with you.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="join-code">Join code or link</Label>
              <Input id="join-code" value={joinCodeInput} onChange={(e) => { setJoinCodeInput(e.target.value); setJoinError(""); }} placeholder="e.g. AB3K9X" autoFocus />
            </div>
            {joinError ? <p className="text-xs font-semibold text-destructive">{joinError}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setJoinOpen(false)}>Cancel</Button>
            <Button onClick={joinCourse} disabled={joinBusy}>
              {joinBusy ? "Joining…" : "Join course"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
