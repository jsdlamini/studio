import { describe, expect, it } from "vitest";
import { anchorAt, findAnchor, wordDiff } from "./comment-anchor";

const doc = "Maize is the staple crop. Most of it depends on rain.\nThe rain came late. The rain came early in two regions.\n";
const on = (text: string, words: string, nth = 0) => {
  let from = text.indexOf(words);
  for (let i = 0; i < nth; i++) from = text.indexOf(words, from + 1);
  return anchorAt(text, { from, to: from + words.length });
};
const found = (text: string, a: Parameters<typeof findAnchor>[1]) => { const s = findAnchor(text, a); return s && text.slice(s.from, s.to); };

describe("a comment stays on its words", () => {
  it("follows them when text is added above", () => {
    const next = `A new first line.\n${doc}`;
    const a = on(doc, "The rain", 1);
    expect(findAnchor(next, a)).toEqual({ from: next.indexOf("The rain came early"), to: next.indexOf("The rain came early") + 8 });
  });
  it("picks the right one of several equal words", () => {
    expect(findAnchor(doc, on(doc, "rain", 2))!.from).toBe(doc.lastIndexOf("rain"));
  });
  it("finds words that were edited, by their neighbours", () => {
    expect(found(doc.replace("staple crop", "main food crop"), on(doc, "staple crop"))).toBe("main food crop");
  });
  it("gives up when the sentence is gone, and never lands on another common word", () => {
    expect(findAnchor("Something else about the weather.", on(doc, "the"))).toBeNull();
    expect(findAnchor(doc.replace("Most of it depends on rain.", ""), on(doc, "Most of it depends on rain."))).toBeNull();
  });
  it("works at both ends of the file", () => {
    expect(findAnchor(doc, on(doc, "Maize"))).toEqual({ from: 0, to: 5 });
    expect(findAnchor("ab", anchorAt("ab", { from: 0, to: 2 }))).toEqual({ from: 0, to: 2 });
  });
});

describe("what a suggestion changes", () => {
  const back = (parts: ReturnType<typeof wordDiff>, drop: string) => parts.filter((p) => p.kind !== drop).map((p) => p.text).join("");
  it("shows only the words that differ", () => {
    expect(wordDiff("the results was good", "the results were good")).toEqual([
      { kind: "same", text: "the results " }, { kind: "out", text: "was" }, { kind: "in", text: "were" }, { kind: "same", text: " good" },
    ]);
  });
  it("always gives back both texts exactly", () => {
    for (const [a, b] of [["", "new"], ["old", ""], ["a b c d", "x b y d z"], ["one two", "one  two\nthree"], ["It is \\textbf{big}.", "It was \\emph{very big}, then."]]) {
      expect(back(wordDiff(a, b), "in")).toBe(a);
      expect(back(wordDiff(a, b), "out")).toBe(b);
    }
  });
});
