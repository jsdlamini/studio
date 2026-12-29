import { describe, expect, it } from "vitest";
import { citeCommand, citeEdit, citeSpot, removeCitation, withReferenceList } from "./cite-context";

// "|" marks the cursor.
const spot = (text: string) => citeSpot(text.replace("|", ""), text.indexOf("|"));
const apply = (text: string, key = "Dube_2020") => {
  const doc = text.replace("|", "");
  const e = citeEdit(doc, spot(text)!, key, "cite")!;
  return doc.slice(0, e.from) + e.insert + doc.slice(e.to);
};
const S = "Seasonal rainfall strongly controls maize yields in southern Africa";

describe("citeSpot", () => {
  it("reads the sentence being typed, and the one just finished", () => {
    expect(spot(`\\begin{document}\nIntro words here. ${S}|`)).toMatchObject({ kind: "sentence", text: S });
    expect(spot(`\\begin{document}\n${S}. |`)).toMatchObject({ text: `${S}.` });
    expect(spot(`${S.slice(0, 20)}|${S.slice(20)}. Next one.`)).toMatchObject({ text: `${S}.` });
  });
  it("is not fooled by short forms with a full stop", () => {
    expect(spot(`As in Fig. 2 and Dube et al. seasonal rainfall controls maize yields|`)).toMatchObject({ text: "As in Fig. 2 and Dube et al. seasonal rainfall controls maize yields" });
  });
  it("sends key words only", () => expect(spot(`${S} with $x^2$ in \\ref{fig:a}|`)!.words).toEqual(["seasonal", "rainfall", "strongly", "controls", "maize", "yields", "southern", "africa"]));
  it.each([
    ["a sentence that has a citation", `${S}~\\cite{a}.|`],
    ["comments", `% ${S}|`],
    ["the preamble", `\\title{x}\n${S}|\n\\begin{document}`],
    ["equations", `\\begin{equation}\n${S}|\n\\end{equation}`],
    ["headings", `\\section{${S}|}`],
    ["a few words", "The rainfall|"],
  ])("stays quiet for %s", (_name, text) => expect(spot(text)).toBeNull());
});

describe("citeEdit", () => {
  it("cites before the full stop", () => expect(apply(`${S}. |`)).toBe(`${S}~\\cite{Dube_2020}. `));
  it("fills an open citation and keeps the others", () => {
    expect(apply("See \\cite{a, rainfall maize|}.")).toBe("See \\cite{a, Dube_2020}.");
    expect(apply("See \\cite{rainfall maize|")).toBe("See \\cite{Dube_2020}");
  });
  it("finds the sentence after text was added above, and gives up when it is gone", () => {
    const s = spot(`${S}.|`)!;
    expect(citeEdit(`New line.\n${S}.`, s, "k", "citep")!.insert).toBe("~\\citep{k}");
    expect(citeEdit("Gone.", s, "k", "cite")).toBeNull();
  });
});

it("follows the citation command in use", () => {
  expect(citeCommand("\\citep{a} \\citep{b} \\cite{c}")).toBe("citep");
  expect(citeCommand("")).toBe("cite");
});

it("removes a citation without touching the others", () => {
  expect(removeCitation("A~\\cite{x}. B \\citep[p.~2]{x, y}. C \\cite{xy}.", "x")).toBe("A. B \\citep[p.~2]{y}. C \\cite{xy}.");
  expect(removeCitation("as \\cite{x} found, by \\cite{x}, in", "x")).toBe("as found, by, in");
});

describe("withReferenceList", () => {
  it("adds the list once", () => {
    expect(withReferenceList("a\n%\\bibliography{refs}\n\\end{document}", "refs.bib")!.insert).toContain("\\bibliography{refs}");
    expect(withReferenceList("\\bibliography{refs}\\end{document}", "refs.bib")).toBeNull();
    expect(withReferenceList("a chapter", "refs.bib")).toBeNull();
  });
});
