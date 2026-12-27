"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ChevronRightIcon,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
import CourseInvite from "@/components/course-invite";
import { CoursePattern, courseLook } from "@/components/course-panel";
import homeStyles from "@/components/studio-home.module.css";
import type { JoinPolicy } from "@/lib/class-list";

type CourseDashboardProps = {
  course: {
    id: number;
    code: string;
    title: string;
    institution: string;
  };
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

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-6 py-8 md:px-10">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
        <Link
          href="/?view=projects"
          className="font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          Home
        </Link>
        <ChevronRightIcon className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <span className="font-semibold text-foreground">{course.code}</span>
      </nav>

      <header className={homeStyles.courseHead} style={{ "--band": courseLook(course).band } as CSSProperties}>
        <CoursePattern course={course} />
        <div>
          <p>{course.code}{course.institution ? `, ${course.institution}` : ""}</p>
          <h1>{course.title}</h1>
          <p>{memberCount} member{memberCount === 1 ? "" : "s"}. {roleLabel}</p>
        </div>
      </header>

      {isTeacher ? (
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
              <p className="text-base font-semibold">{myGroup ? `You are in ${myGroup}` : waiting ? `You asked for ${myRequest?.groupName}` : "Choose your practical group"}</p>
              {waiting ? (
                <p className="mt-0.5 text-sm text-muted-foreground">{myGroup ? `You asked to move to ${myRequest?.groupName}. ` : ""}Your lecturer has not answered yet.</p>
              ) : myRequest ? (
                <p role="status" className="mt-0.5 text-sm">Your lecturer did not accept you in {myRequest.groupName}. <strong className="font-semibold">{myRequest.reason}</strong></p>
              ) : null}
            </div>
            <CourseGroupsPanel courseId={course.id} courseCode={course.code} institution={course.institution} label={myGroup || waiting ? "See groups" : "Choose a group"} />
          </CardContent>
        </Card>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_290px]">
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
                <CourseAssignmentsPanel courseId={course.id} isTeacher={isTeacher} />
              </CardContent>
            </Card>
          </section>

          <section id="questions" className="scroll-mt-6">
            <Card className="overflow-hidden">
              <CardContent className="p-4 md:p-5">
                <CourseQuestions teaching={teaching} staff={staff} about={askAbout} onAskedAbout={() => setAskAbout(null)} />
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

        <aside className="hidden space-y-5 lg:sticky lg:top-24 lg:block">
          <Card className="overflow-hidden">
            <CardHeader className="border-b border-input px-4 py-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                On this page
              </CardTitle>
            </CardHeader>
            <CardContent className="p-2">
              <nav className="flex flex-col">
                {([
                  ["live", "Online classes"],
                  ["notices", "Notices"],
                  ["materials", "Course notes"],
                  ["assignments", "Assignments"],
                  ["questions", "Questions"],
                  ["starters", "Starter projects"],
                  isTeacher ? ["class", "Class list"] : null,
                  showGroups ? [isTeacher || role !== "student" ? "groups" : "my-group", "Practical groups"] : null,
                ].filter(Boolean) as [string, string][]).map(([id, label]) => (
                  <a key={id} href={`#${id}`} className="flex min-h-9 items-center rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">{label}</a>
                ))}
              </nav>
            </CardContent>
          </Card>

        </aside>
      </div>
    </main>
  );
}
