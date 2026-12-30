import { expect, it } from "vitest";
import { changesOnly, diffLines } from "./diff-lines";

const show = (a: string, b: string) => diffLines(a, b).map((l) => ({ same: " ", add: "+", remove: "-" })[l.type] + l.text);

it("finds added, removed and moved lines", () => {
  expect(show("a\nb\nc", "a\nx\nc")).toEqual([" a", "-b", "+x", " c"]);
  expect(show("a\nb", "a\nb\nc")).toEqual([" a", " b", "+c"]);
  expect(show("a\na", "a")).toEqual([" a", "-a"]);
  expect(show("same", "same")).toEqual([" same"]);
  expect(show("1\nk\n2\nm\n3", "9\nk\nm\n8")).toEqual(["-1", "+9", " k", "-2", " m", "-3", "+8"]);
});
it("rebuilds both texts, also for long files with little in common", () => {
  const a = Array.from({ length: 5000 }, (_, i) => `a${i}`).join("\n");
  const b = Array.from({ length: 5000 }, (_, i) => `b${i}`).join("\n");
  const d = diffLines(a, b);
  expect(d.filter((l) => l.type !== "add").map((l) => l.text).join("\n")).toBe(a);
  expect(d.filter((l) => l.type !== "remove").map((l) => l.text).join("\n")).toBe(b);
});
it("leaves out unchanged stretches", () => {
  const lines = Array.from({ length: 20 }, (_, i) => String(i));
  const out = changesOnly(diffLines(lines.join("\n"), [...lines.slice(0, 10), "new", ...lines.slice(10)].join("\n")), 1);
  expect(out.map((l) => [l.text, l.skipped])).toEqual([["9", 9], ["new", 0], ["10", 0]]);
});
