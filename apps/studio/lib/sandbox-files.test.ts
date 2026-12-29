import { describe, expect, it } from "vitest";
import { mergeProgramFiles, toSandboxFiles } from "./sandbox-files";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const file = (path: string, content: string) => ({ path, kind: "file" as const, content });

describe("toSandboxFiles", () => {
  it("marks pictures as base64 and leaves out pictures with no data", () => {
    expect(toSandboxFiles([file("a.py", "x"), file("p.png", "data:image/png;base64,QUJD"), file("gone.png", ""), { path: "data", kind: "folder", content: "" }])).toEqual([
      { path: "a.py", content: "x" },
      { path: "p.png", content: "QUJD", encoding: "base64" },
    ]);
  });
});

describe("mergeProgramFiles", () => {
  const entries = [file("main.py", "code"), file("data.csv", "old")];
  const sent = new Map(entries.map((e) => [e.path, e.content]));

  it("adds new files and updates ones the program changed", () => {
    const r = mergeProgramFiles(entries, sent, [{ path: "out.csv", b64: b64("é,1") }, { path: "data.csv", b64: b64("new") }, { path: "plots/a.png", b64: "iVBO" }]);
    expect(r.saved).toEqual(["out.csv", "data.csv", "plots/a.png"]);
    expect(r.entries.map((e) => [e.path, e.content])).toEqual([["main.py", "code"], ["data.csv", "new"], ["out.csv", "é,1"], ["plots/a.png", "iVBO"]]);
  });

  it("never replaces what was typed while the program ran", () => {
    const typed = [file("main.py", "code"), file("data.csv", "my edit")];
    const r = mergeProgramFiles(typed, sent, [{ path: "data.csv", b64: b64("new") }]);
    expect(r).toMatchObject({ saved: [], kept: ["data.csv"] });
    expect(r.entries).toBe(typed);
  });

  it("reports files that are not text instead of adding rubbish", () => {
    const zip = Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0xff]).toString("base64");
    expect(mergeProgramFiles(entries, sent, [{ path: "book.xlsx", b64: zip }])).toMatchObject({ saved: [], unreadable: ["book.xlsx"] });
  });
});
