import type { Metadata } from "next";
import { auth } from "@clerk/nextjs/server";
import { notFound, redirect } from "next/navigation";
import AssignmentClass from "@/components/assignment-class";
import AssignmentWork from "@/components/assignment-work";
import TimedTest from "@/components/timed-test";
import { getAssignment } from "@/lib/assignment-store";
import { isCourseMember, isCourseTeacher } from "@/lib/user-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Assignment", robots: { index: false } };

type Props = { params: Promise<{ courseId: string; id: string }>; searchParams: Promise<{ view?: string }> };

export default async function AssignmentPage({ params, searchParams }: Props) {
  const { courseId, id } = await params;
  const { userId } = await auth();
  if (!userId) redirect("/research-studio");
  const assignment = await getAssignment(Number(id) || 0);
  if (!assignment || assignment.courseId !== Number(courseId)) notFound();
  const isTeacher = await isCourseTeacher(userId, assignment.courseId);
  if (!isTeacher && !(await isCourseMember(userId, assignment.courseId))) notFound();
  if (isTeacher && (await searchParams).view !== "try") return <AssignmentClass courseId={assignment.courseId} id={assignment.id} />;
  if (assignment.timeLimitMinutes !== null) return <TimedTest courseId={assignment.courseId} id={assignment.id} />;
  return <AssignmentWork courseId={assignment.courseId} id={assignment.id} />;
}
