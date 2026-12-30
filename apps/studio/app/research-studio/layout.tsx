import type { Metadata } from "next";
import { HOLD_HOME } from "@/lib/home-order";

export const metadata: Metadata = {
  title: { absolute: "Studio — LaTeX and code editor" },
  description:
    "Write, compile, and collaborate on LaTeX, Python, and C++ projects with live PDF preview, version history, and AI assistance.",
  alternates: { canonical: "/" },
  keywords: [
    "LaTeX editor",
    "online LaTeX",
    "LaTeX compiler",
    "PDF preview",
    "Overleaf alternative",
    "GitHub LaTeX",
    "collaborative LaTeX",
    "research writing",
    "Studio",
  ],
  openGraph: {
    type: "website",
    url: "/",
    title: "Studio — LaTeX Editor with Live PDF Preview",
    description:
      "Write, compile, and collaborate on LaTeX, Python, and C++ with live PDF preview, GitHub sync, version history, and AI assistance.",
    images: ["/opengraph-image"],
  },
  twitter: {
    card: "summary_large_image",
    title: "Studio — LaTeX Editor with Live PDF Preview",
    description:
      "Write, compile, and collaborate on LaTeX, Python, and C++ with live PDF preview, GitHub sync, and AI assistance.",
    images: ["/opengraph-image"],
  },
};

export default function ResearchStudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: HOLD_HOME }} />
      {children}
    </>
  );
}
