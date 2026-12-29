import { describe, expect, it } from "vitest";
import { clearProjectList, mergeProjectList, readProjectList, summarizeFiles, writeProjectList } from "./project-list";

function store() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), data };
}
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const p = (id: string, minute = 0, name = id) => ({ id, name, updatedAt: at(minute) });
const none = new Set<string>();

describe("the remembered project list", () => {
  it("comes back for the same person only", () => {
    const s = store();
    writeProjectList(s, "ann", [p("a")]);
    expect(readProjectList(s, "ann").map((x) => x.id)).toEqual(["a"]);
    expect(readProjectList(s, "ben")).toEqual([]);
    clearProjectList(s);
    expect(readProjectList(s, "ann")).toEqual([]);
  });

  it("never keeps cover pictures or files", () => {
    const s = store();
    writeProjectList(s, "ann", [{ ...p("a"), coverDataUrl: "data:big", entries: ["secret"] } as never]);
    expect([...s.data.values()].join()).not.toMatch(/data:big|secret/);
  });

  it("survives damaged or blocked storage", () => {
    const s = store();
    s.setItem("wiserfiles-project-list", "{oops");
    expect(readProjectList(s, "ann")).toEqual([]);
    s.setItem("wiserfiles-project-list", JSON.stringify({ user: "ann", projects: [null, { id: 1 }, p("a")] }));
    expect(readProjectList(s, "ann").map((x) => x.id)).toEqual(["a"]);
    const blocked = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } };
    expect(() => { writeProjectList(blocked, "ann", [p("a")]); clearProjectList(blocked); }).not.toThrow();
  });
});

describe("mergeProjectList", () => {
  it("drops remembered projects that are gone from the account", () => {
    expect(mergeProjectList([p("a")], [p("a"), p("gone")], none, none).map((x) => x.id)).toEqual(["a"]);
  });
  it("keeps a project made while the list was loading", () => {
    expect(mergeProjectList([p("a")], [p("new", 9), p("a")], new Set(["new"]), none).map((x) => x.id)).toEqual(["new", "a"]);
  });
  it("does not bring back a project deleted while the list was loading", () => {
    expect(mergeProjectList([p("a"), p("b")], [p("a")], none, new Set(["b"])).map((x) => x.id)).toEqual(["a"]);
  });
  it("keeps the newer name, here or on the account", () => {
    expect(mergeProjectList([p("a", 1, "old")], [p("a", 5, "renamed here")], none, none)[0].name).toBe("renamed here");
    expect(mergeProjectList([p("a", 5, "renamed there")], [p("a", 1, "old")], none, none)[0].name).toBe("renamed there");
  });
});

it("summarizes the main file, or the first one", () => {
  const file = (path: string, content: string) => ({ path, kind: "file", content });
  expect(summarizeFiles([{ path: "x/", kind: "folder", content: "" }, file("refs.bib", "b"), file("main.py", "1\n2\n3\n4\n5\n6")])).toEqual({ fileCount: 2, snippet: "1\n2\n3\n4\n5" });
  expect(summarizeFiles([file("a.tex", "x")]).snippet).toBe("x");
  expect(summarizeFiles([])).toEqual({ fileCount: 0, snippet: "" });
});
