// Client for the sandbox runner (scripts/sandbox-runner.mjs), the only place
// user code executes. Auth and rate limiting stay in the routes; this forwards
// over the private network and normalises the JSON so errors ride in the body.
const SANDBOX_URL = process.env.SANDBOX_URL || "http://sandbox:3100";

export async function callSandbox<T extends object>(
  path: string,
  body: unknown,
  signal?: AbortSignal
): Promise<(T & { error?: string }) | { error: string }> {
  try {
    const res = await fetch(`${SANDBOX_URL}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.SANDBOX_TOKEN ? { "X-Sandbox-Token": process.env.SANDBOX_TOKEN } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    return data ?? { error: "The sandbox is unavailable." };
  } catch {
    return { error: "The sandbox is unavailable right now. Try again shortly." };
  }
}

export async function proxyTerminal(path: string, body: unknown): Promise<Record<string, unknown>> {
  return (await callSandbox<Record<string, unknown>>(path, body)) as Record<string, unknown>;
}
