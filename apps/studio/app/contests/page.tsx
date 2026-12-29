import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import ContestsHome from "@/components/contests-home";
import { loadContestsPage } from "@/lib/contests";
import { isLecturerOrAdmin } from "@/lib/user-roles";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Contests",
  description: "Coding contests in Python and C++, and problems to practise on.",
  alternates: { canonical: "/contests" },
};

export default async function ContestsPage() {
  const { userId } = await auth();
  const [data, canHost] = await Promise.all([loadContestsPage(userId), userId ? isLecturerOrAdmin(userId) : false]);
  return <ContestsHome {...data} userId={userId} canHost={canHost} />;
}
