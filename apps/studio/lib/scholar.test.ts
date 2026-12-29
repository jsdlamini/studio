import { afterEach, describe, expect, it, vi } from "vitest";
import { addToLibrary, confirmReference, markForReview, papersToReview, removeReference, tidyRecord } from "./bib";
import { checkedBibtex, choosePapers, suggestPapers } from "./scholar";

const work = (o: object) => ({ DOI: "10.1/a", type: "journal-article", title: ["Rainfall and maize yields"], author: [{ family: "Dube" }], issued: { "date-parts": [[2020]] }, "container-title": ["J"], ...o });
const words = ["seasonal", "rainfall", "maize", "yields"];
afterEach(() => vi.unstubAllGlobals());

describe("choosePapers", () => {
  it("keeps a complete, relevant paper", () => expect(choosePapers([work({})], words)).toHaveLength(1));
  it.each([
    ["no author", { author: [] }],
    ["no year", { issued: { "date-parts": [[null]] } }],
    ["no DOI", { DOI: undefined }],
    ["a retraction notice", { title: ["Retraction: Rainfall and maize yields"] }],
    ["a retracted title", { title: ["RETRACTED: Rainfall and maize yields"] }],
    ["a paper marked retracted", { "updated-by": [{ type: "retraction" }] }],
    ["another subject", { title: ["Maize in medieval poems"] }],
    ["a data component", { type: "component" }],
  ])("drops %s", (_n, o) => expect(choosePapers([work(o)], words)).toEqual([]));
  it("marks preprints and shows each title once", () => {
    expect(choosePapers([work({ type: "posted-content" }), work({ DOI: "10.1/b" })], words)).toMatchObject([{ preprint: true }]);
  });
});

describe("checkedBibtex", () => {
  const bib = "@article{D, title={Rainfall and maize yields}, DOI={10.1000/a}, journal={Soil & Water}}";
  const answer = (record: string, notices: object[] | null) => vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url.includes("x-bibtex") ? new Response(record) : notices ? Response.json({ message: { items: notices } }) : new Response("", { status: 500 })));
  it("passes a paper that matches and stands", async () => {
    answer(bib, []);
    expect(await checkedBibtex("10.1000/a", "Rainfall and maize yields")).toContain("Soil \\& Water");
  });
  it("refuses another paper, a retracted one, and one it can't check", async () => {
    answer(bib, []);
    await expect(checkedBibtex("10.1000/a", "Quantum gravity in tubes")).rejects.toThrow(/did not match/);
    answer(bib, [{ "update-to": [{ DOI: "10.1000/A", type: "retraction" }] }]);
    await expect(checkedBibtex("10.1000/a", "Rainfall and maize yields")).rejects.toThrow(/retracted/);
    answer(bib, null);
    await expect(checkedBibtex("10.1000/a", "Rainfall and maize yields")).rejects.toThrow();
  });
});

it("asks Crossref once for the same words", async () => {
  const mock = vi.fn(async () => Response.json({ message: { items: [work({})] } }));
  vi.stubGlobal("fetch", mock);
  await Promise.all([suggestPapers("seasonal rainfall maize"), suggestPapers("other subject words")]);
  await suggestPapers("maize rainfall seasonal");
  expect(mock).toHaveBeenCalledTimes(2);
});

describe("papers waiting for review", () => {
  const record = "@article{D, title={Rain {in} Africa}, author={Dube, T. and Nkosi, A.}, year={2020}, DOI={10.1000/a} }";
  it("stay marked in the library until confirmed or removed", () => {
    const { bib } = addToLibrary("@book{b, title={B}}\n", markForReview(record))!;
    expect(papersToReview(bib)).toEqual([{ key: "D", title: "Rain in Africa", authors: "Dube, Nkosi", year: "2020", doi: "10.1000/a" }]);
    const confirmed = confirmReference(bib, "D");
    expect(papersToReview(confirmed)).toEqual([]);
    expect(confirmed).toContain("DOI={10.1000/a}\n}");
    expect(removeReference(bib, "D")).toBe("@book{b, title={B}}\n");
  });
  it("tidies web markup but not links", () =>
    expect(tidyRecord("@a{k, title={<i>A</i> &amp; B 5%}, url={http://x/?a=1&b=2}, note={C \\& D}}")).toBe("@a{k, title={A \\& B 5\\%}, url={http://x/?a=1&b=2}, note={C \\& D}}"));
});
