import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Dashboard",
  description:
    "What needs attention, how the Studio is used, accounts and settings.",
  alternates: { canonical: "/dashboard" },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
