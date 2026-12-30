"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Card,
  CardContent,
} from "@wiserfiles/ui/card";
import CourseMaterialsPanel from "@/components/course-materials-panel";
import CourseStarterProjectsPanel from "@/components/course-starter-projects-panel";
import CourseAssignmentsPanel from "@/components/course-assignments-panel";
import CourseMembersPanel from "@/components/course-members-panel";
import CourseGroupsPanel from "@/components/course-groups-panel";
import CourseGroupRequests from "@/components/course-group-requests";
import type { MyGroupRequest } from "@/lib/groups-store";
import CourseLive from "@/components/course-live";
import CourseNotices from "@/components/course-notices";
import CourseQuestions, { type AskAbout } from "@/components/course-questions";
import { useTeaching } from "@/components/use-teaching";
import CourseCycle, { CycleState } from "@/components/course-cycle";
import type { CourseTiming } from "@/lib/course-period";
import type { Cycle } from "@/lib/course-period-store";
import CourseInvite from "@/components/course-invite";
import CourseReminders from "@/components/course-reminders";
import CourseEarlySigns from "@/components/course-early-signs";
import CoursePath, { type PathStop } from "@/components/course-path";
import GroupWire from "@/components/group-wire";
import { CourseArt } from "@/components/drawings";
import { courseColours } from "@/components/course-panel";
import { courseLook } from "@/lib/course-look";
import styles from "@/components/course-page.module.css";
import type { JoinPolicy } from "@/lib/class-list";

type CourseDashboardProps = {
  course: {
    id: number;
    code: string;
    title: string;
    institution: string;
  };
  timing: CourseTiming;
  /** For lecturers. */
  cycles: { earlier: Cycle | null; later: Cycle[] } | null;
  memberCount: number;
  joinCode: string | null;
  joinPolicy: JoinPolicy;
  groupCount: number;
  myGroup: string | null;
  myRequest: MyGroupRequest | null;
  isTeacher: boolean;
  role: string | null;
};

export default function CourseDashboard({
  course,
  timing,
  cycles,
  memberCount,
  joinCode: initialJoinCode,
  joinPolicy,
  groupCount,
  myGroup,
  myRequest,
  isTeacher,
  role,
}: CourseDashboardProps) {
  const [joinCode, setJoinCode] = useState<string | null>(initialJoinCode);
  const [policy, setPolicy] = useState(joinPolicy);
  // Open for a new class. Later it is one tap away.
  const [inviting, setInviting] = useState(memberCount <= 1);
  const teaching = useTeaching(course.id);
  const [askAbout, setAskAbout] = useState<AskAbout>(null);
  const staff = isTeacher || role === "assistant";
  const closed = timing.state === "closed";
  const waiting = myRequest?.status === "pending";
  const router = useRouter();
  // The answer appears by itself while the student is on the page.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) router.refresh(); }, 15_000);
    return () => clearInterval(timer);
  }, [waiting, router]);
  const showGroups = isTeacher || groupCount > 0;

  const roleLabel =
    role === "assistant" ? "You are an assistant here." : isTeacher ? "You teach this course." : "You are in this course.";

  const look = courseLook(course);
  const stops = ([
    ["live", "Online classes", "camera"],
    ["notices", "Notices", "notice"],
    ["materials", "Course notes", "notes"],
    ["assignments", "Assignments", "task"],
    ["questions", "Questions", "say"],
    ["starters", "Starter projects", "folder"],
    isTeacher ? ["class", "Class list", "rows"] : null,
    showGroups ? [isTeacher || role !== "student" ? "groups" : "my-group", "Practical groups", "people"] : null,
  ].filter(Boolean) as PathStop[]);

  return (
    <div className={styles.page} style={courseColours(course)}>
      <header className={styles.head}>
        <div>
          <p>{course.code}{timing.name ? `, ${timing.name}` : ""}{course.institution ? `, ${course.institution}` : ""}</p>
          <h1>{course.title}</h1>
          <p>{memberCount} member{memberCount === 1 ? "" : "s"}. {roleLabel}</p>
        </div>
        <CourseArt look={look} className={styles.art} />
      </header>
      <div className={styles.body}>
      <CoursePath stops={stops} look={look} />
      <main className="flex min-w-0 flex-col gap-5">

      {closed && !isTeacher ? (
        <Card className="overflow-hidden">
          <CardContent className="p-4 md:p-5">
            <p role="status" className="text-base font-semibold"><CycleState timing={timing} /></p>
            <p className="mt-0.5 text-sm">{staff ? "Students can still read the notes and see their marks, but they can't hand in work." : "You can still read the notes and see your marks, but you can't hand in work or ask questions."}</p>
          </CardContent>
        </Card>
      ) : null}
      {cycles ? (
        <Card id="cycle" className="scroll-mt-6 overflow-hidden">
          <CardContent className="p-4 md:p-5">
            <CourseCycle course={course} timing={timing} earlier={cycles.earlier} later={cycles.later} />
          </CardContent>
        </Card>
      ) : null}

      {isTeacher && groupCount && !closed ? <CourseEarlySigns courseId={course.id} /> : null}

      {isTeacher && !closed ? (
        <Card id="invite" className="scroll-mt-6 overflow-hidden">
          <CardContent className="p-4 md:p-5">
            <button
              type="button"
              aria-expanded={inviting}
              onClick={() => setInviting((v) => !v)}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span className="text-base font-semibold">Invite students</span>
              <span className="text-sm text-muted-foreground">{inviting ? "Hide" : "QR code and link"}</span>
            </button>
            {inviting ? (
              <div className="mt-4">
                <CourseInvite course={course} joinCode={joinCode} policy={policy} onJoinCode={setJoinCode} onPolicy={setPolicy} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {showGroups && !isTeacher && role === "student" ? (
        <Card id="my-group" className="overflow-hidden">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 md:p-5">
            <div className="min-w-0 flex-1 basis-60">
              <p className="text-base font-semibold">{myGroup ? `You are in ${myGroup}` : waiting ? `You asked for ${myRequest?.groupName}` : closed ? "You were not in a practical group" : "Choose your practical group"}</p>
              {waiting ? (
                <p className="mt-0.5 text-sm text-muted-foreground">{myGroup ? `You asked to move to ${myRequest?.groupName}. ` : ""}Your lecturer has not answered yet.</p>
              ) : myRequest ? (
                <p role="status" className="mt-0.5 text-sm">Your lecturer did not accept you in {myRequest.groupName}. <strong className="font-semibold">{myRequest.reason}</strong></p>
              ) : null}
            </div>
            <CourseGroupsPanel courseId={course.id} courseCode={course.code} institution={course.institution} label={myGroup || waiting || closed ? "See groups" : "Choose a group"} />
            {myGroup ? <GroupWire courseId={course.id} /> : null}
          </CardContent>
        </Card>
      ) : null}

      {closed ? null : <CourseReminders courseId={course.id} isTeacher={isTeacher} isStudent={!isTeacher && role === "student"} onChanged={() => void teaching.reload()} />}

        <div className="space-y-5">
          <section id="live" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseLive teaching={teaching} isTeacher={isTeacher} />
              </CardContent>
            </Card>
          </section>

          <section id="notices" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseNotices teaching={teaching} isTeacher={isTeacher} />
              </CardContent>
            </Card>
          </section>

          <section id="materials" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseMaterialsPanel courseId={course.id} isTeacher={isTeacher} staff={staff} onAsk={setAskAbout} />
              </CardContent>
            </Card>
          </section>

          <section id="assignments" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseAssignmentsPanel courseId={course.id} isTeacher={isTeacher} isAssistant={role === "assistant"} />
              </CardContent>
            </Card>
          </section>

          <section id="questions" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseQuestions readOnly={closed && !staff} teaching={teaching} staff={staff} about={askAbout} onAskedAbout={() => setAskAbout(null)} />
              </CardContent>
            </Card>
          </section>

          <section id="starters" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseStarterProjectsPanel courseId={course.id} isTeacher={isTeacher} />
              </CardContent>
            </Card>
          </section>

          {isTeacher ? (
            <section id="class" className="scroll-mt-6">
              <Card className="overflow-hidden">
                <CardContent className="p-4 md:p-5">
                  <CourseMembersPanel courseId={course.id} />
                </CardContent>
              </Card>
            </section>
          ) : null}

          {showGroups && (isTeacher || role !== "student") ? (
            <section id="groups" className="scroll-mt-6">
              <Card className="overflow-hidden">
                <CardContent className="p-4 md:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-base font-semibold">
                      Practical groups{groupCount ? ` (${groupCount})` : ""}
                    </h2>
                    <CourseGroupsPanel courseId={course.id} courseCode={course.code} institution={course.institution} label={groupCount ? "Manage groups" : "Set up groups"} />
                  </div>
                  {isTeacher && groupCount ? <CourseGroupRequests courseId={course.id} /> : null}
                </CardContent>
              </Card>
            </section>
          ) : null}
        </div>
      </main>
      </div>
    </div>
  );
}
