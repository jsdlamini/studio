import { auth } from "@clerk/nextjs/server";
import { onProjectChange } from "@/lib/collab-bus";
import { allows, getProjectAccess } from "@/lib/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Server-Sent Events: a collaborator hears at once when someone else saves a
// change. Holds no database connection (see lib/collab-bus.ts).
export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return Response.json({ error: "Sign in required." }, { status: 401 });
  }

  const url = new URL(request.url);
  const projectId = url.searchParams.get("projectId");
  if (!projectId || !/^[a-zA-Z0-9_-]{1,100}$/.test(projectId)) {
    return Response.json({ error: "Missing or invalid projectId" }, { status: 400 });
  }

  if (!allows(await getProjectAccess(userId, projectId), "read")) {
    return Response.json({ error: "You don't have access to this project." }, { status: 403 });
  }

  const encoder = new TextEncoder();
  let stop = () => { /* set once it has started */ };

  const stream = new ReadableStream({
    start(controller) {
      const write = (text: string) => {
        try { controller.enqueue(encoder.encode(text)); } catch { stop(); }
      };
      const heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      const leave = onProjectChange(projectId, (change) => write(`data: ${JSON.stringify(change)}\n\n`));
      stop = () => {
        stop = () => { /* only once */ };
        clearInterval(heartbeat);
        leave();
        try { controller.close(); } catch { /* already closed */ }
      };
      if (request.signal.aborted) stop();
      else request.signal.addEventListener("abort", () => stop());
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
