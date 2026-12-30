// Tells everyone who has a project open that somebody saved a change.
//
// One database connection listens for the whole server and passes the news on.
// Each open project used to hold a connection of its own, and there are only
// ten, so about ten people writing at once made everybody else wait.
import { Client } from "pg";
import { currentConnectionString, db } from "@/lib/db";

export type CollabChange = { filePath?: string; revision?: number; /** The comments changed, not the text. */ comments?: true };
type Listener = (change: CollabChange) => void;

const CHANNEL = "studio_collab";
const RETRY_MS = 3_000;
const listeners = new Map<string, Set<Listener>>();
let client: Client | null = null;
let connecting: Promise<void> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;

function tell(projectId: string, change: CollabChange) {
  for (const listener of [...(listeners.get(projectId) ?? [])]) listener(change);
}

function lost(which: Client) {
  if (client === which) client = null;
  void which.end().catch(() => undefined);
  if (retry || !listeners.size) return;
  retry = setTimeout(() => {
    retry = null;
    if (!listeners.size) return;
    // News may have been missed meanwhile, so everyone looks again.
    void connect().then(() => { for (const id of listeners.keys()) tell(id, {}); }, () => undefined);
  }, RETRY_MS);
  retry.unref?.();
}

function connect(): Promise<void> {
  if (client) return Promise.resolve();
  connecting ??= (async () => {
    const next = new Client({ connectionString: currentConnectionString(), connectionTimeoutMillis: 8_000, keepAlive: true });
    next.on("error", () => lost(next));
    next.on("end", () => { if (client === next) lost(next); });
    next.on("notification", (message) => {
      try {
        const { projectId, ...change } = JSON.parse(message.payload || "{}") as CollabChange & { projectId?: string };
        if (projectId) tell(projectId, change);
      } catch { /* not one of ours */ }
    });
    try {
      await next.connect();
      await next.query(`LISTEN ${CHANNEL}`);
      client = next;
    } catch (error) {
      console.error("[collab] cannot listen for changes:", error instanceof Error ? error.message : error);
      lost(next);
      throw error;
    }
  })().finally(() => { connecting = null; });
  return connecting;
}

/** Calls `listener` on every change to the project. Returns how to stop. */
export function onProjectChange(projectId: string, listener: Listener): () => void {
  const set = listeners.get(projectId) ?? new Set<Listener>();
  listeners.set(projectId, set.add(listener));
  // If this fails it is tried again; the editor also asks now and then.
  void connect().catch(() => undefined);
  return () => {
    set.delete(listener);
    if (!set.size && listeners.get(projectId) === set) listeners.delete(projectId);
  };
}

export const announceChange = (projectId: string, change: CollabChange) =>
  db.query(`SELECT pg_notify($1, $2)`, [CHANNEL, JSON.stringify({ projectId, ...change })]);
