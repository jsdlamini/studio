import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "u" }) }));
import { GET } from "./route";

const ask = (doi: string) => GET(new Request(`http://x/api/citation-lookup?doi=${encodeURIComponent(doi)}`));
const answers = (...list: [number, string][]) => {
  const mock = vi.fn(async (url: string) => { void url; const [status, body] = list.shift()!; return new Response(body, { status }); });
  vi.stubGlobal("fetch", mock);
  return mock;
};
afterEach(() => vi.unstubAllGlobals());

describe("citation lookup", () => {
  it("returns the Crossref record", async () => {
    const mock = answers([200, " @article{A_2020, title={T}}"]);
    const res = await ask("https://doi.org/10.1000/a(b)");
    expect(await res.json()).toEqual({ bibtex: "@article{A_2020, title={T}}" });
    expect(mock.mock.calls[0][0]).toMatch(/^https:\/\/api\.crossref\.org\/v1\/works\/10\.1000%2Fa/);
  });
  it("tries DataCite when Crossref doesn't have it", async () => {
    answers([404, ""], [200, "@misc{https://doi.org/10.5/x, title={Data}}"]);
    expect((await ask("10.5284/x")).status).toBe(200);
  });
  it("explains each way it can fail", async () => {
    expect((await ask("hello")).status).toBe(400);
    answers([404, ""], [404, ""]);
    expect((await ask("10.1000/none")).status).toBe(404);
    answers([429, ""]);
    expect((await ask("10.1000/busy")).status).toBe(503);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    expect((await ask("10.1000/down")).status).toBe(502);
  });
});
