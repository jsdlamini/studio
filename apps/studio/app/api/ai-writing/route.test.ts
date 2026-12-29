import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "u" }) }));
vi.mock("@/lib/ai-quota", () => ({ checkAndIncrementAiQuota: async () => ({ allowed: true }) }));
import { POST } from "./route";

const ask = (text: string) => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ action: "fix", text }) }));
const answer = (finish_reason: string) =>
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ choices: [{ finish_reason, message: { content: "half" } }] })));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("AI writing never returns part of the text", () => {
  it("refuses text that is too long, and answers that were cut off", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "k");
    answer("stop");
    expect((await ask("x".repeat(15_001))).status).toBe(413);
    expect(await (await ask("x")).json()).toMatchObject({ result: "half" });
    answer("length");
    expect((await ask("x")).status).toBe(413);
  });
});
