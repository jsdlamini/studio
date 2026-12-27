import { requireDashboardAccess } from "@/lib/dashboard-access";
import fs from "fs";
import path from "path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SNIPPET_FILES: Record<string, string> = {
  reddit: "reddit-posts.md",
  tiktok: "tiktok-scripts.md",
  producthunt: "producthunt-launch.md",
  twitter: "marketing-assets.md",
};

const ROTATING_TWEETS = [
  "Write LaTeX, Python, or C++ with a live PDF beside your code. Instant incremental compile — your PDF updates in a fraction of a second. https://pdf.idealsoftwaresolutions.com/research-studio",
  "Research students: a full LaTeX + Python + C++ editor with AI peer review, live collaboration, and computed figures. Free. https://pdf.idealsoftwaresolutions.com/research-studio",
  "Write a paper with AI help: summarize, rewrite, expand, improve grammar, even get a simulated peer review before you submit. https://pdf.idealsoftwaresolutions.com/research-studio",
  "Import your whole LaTeX or Overleaf project as a zip — chapters, figures, and appendices restored in one click. https://pdf.idealsoftwaresolutions.com/research-studio",
  "Collaborate on papers in real time: live cursors, live edits, and version history with visual diffs — in a free LaTeX editor. https://pdf.idealsoftwaresolutions.com/research-studio",
  "Generate publication-ready figures straight from Python code, then embed them in your LaTeX paper. Reproducible research, one workspace. https://pdf.idealsoftwaresolutions.com/research-studio",
];

const MARKETING_DIR = path.join(process.cwd(), "public", "marketing");

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

async function checkAccess() {
  const access = await requireDashboardAccess();
  if (access.error) {
    throw new Error(access.status === 401 ? "signin" : "denied");
  }
}

export async function GET(request: Request) {
  try {
    await checkAccess();
  } catch (e) {
    if (e instanceof Error && e.message === "signin") return jsonError("Sign in required.", 401);
    return jsonError("Access denied.", 403);
  }

  const url = new URL(request.url);
  const platform = url.searchParams.get("platform") || "";
  const rotate = url.searchParams.get("rotate") === "1";

  if (platform === "twitter" || platform === "linkedin") {
    const index = rotate ? Math.floor(Math.random() * ROTATING_TWEETS.length) : 0;
    const tweets = rotate
      ? [ROTATING_TWEETS[index], ROTATING_TWEETS[(index + 1) % ROTATING_TWEETS.length]]
      : ROTATING_TWEETS.slice(0, 4);
    return Response.json({
      platform,
      type: "snippets",
      snippets: tweets.map((t, i) => ({ id: i, text: t })),
      regenerated: rotate,
    });
  }

  if (platform === "tiktok") {
    const captions = [
      "Write LaTeX, Python, or C++ with a live PDF beside your code. Instant compile. 🧠📄 #latex #python #phdlife #academia",
    ];
    return Response.json({
      platform: "tiktok",
      type: "snippets",
      snippets: captions.map((c, i) => ({ id: i, text: c })),
      regenerated: false,
    });
  }

  const file = SNIPPET_FILES[platform];
  if (!file) {
    return Response.json({
      platforms: Object.keys(SNIPPET_FILES),
      social: ["twitter", "linkedin", "tiktok"],
      usage: "?platform=twitter&rotate=1",
    });
  }

  const content = fs.readFileSync(path.join(MARKETING_DIR, file), "utf8");
  return Response.json({ platform, type: "markdown", content });
}
