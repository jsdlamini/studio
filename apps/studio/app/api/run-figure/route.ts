import { auth } from "@clerk/nextjs/server";
import { callSandbox } from "@/lib/sandbox-client";
import { createRateLimiter } from "@wiserfiles/shared/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const checkRateLimit = createRateLimiter(60_000, 15);

function jsonError(msg: string, status: number) {
  return Response.json({ error: msg }, { status });
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return jsonError("Sign in required.", 401);

  if (!checkRateLimit(`run-figure:${userId}`)) return jsonError("Too many figures. Wait a minute and try again.", 429);

  const body = await request.json().catch(() => null) as { code?: string } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (!code.trim()) return jsonError("Provide Python code.", 400);

  // Wrap the user's code so matplotlib renders headless and we capture every figure.
  const wrapper = `import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

# --- user code ---
${code}

# --- capture figures ---
figs = [plt.figure(n) for n in plt.get_fignums()]
if not figs:
    fig = plt.figure()
    fig.text(0.5, 0.5, "No figure was created", ha="center", va="center")
    fig.savefig("figure_0.png", dpi=150, bbox_inches="tight")
else:
    for i, fig in enumerate(figs):
        fig.savefig(f"figure_{i}.png", dpi=150, bbox_inches="tight")
`;

  const data = await callSandbox<{ png?: string }>("/figure", { code: wrapper });
  if (!("png" in data) || !data.png) {
    return jsonError(`Figure generation failed: ${data.error || "no image was produced"}`, 502);
  }
  return new Response(new Uint8Array(Buffer.from(data.png, "base64")), {
    status: 200,
    headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
  });
}
