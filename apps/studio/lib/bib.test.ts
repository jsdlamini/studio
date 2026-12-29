import { describe, expect, it } from "vitest";
import { addToLibrary, bibRecords, cleanDoi, libraryPath } from "./bib";

const REC = "@article{Dube_2020, title={Rain {in} the south}, DOI={10.1000/ABC}, year={2020} }";

describe("cleanDoi", () => {
  it.each([
    ["10.1000/abc", "10.1000/abc"],
    ["https://doi.org/10.1000%2Fabc", "10.1000/abc"],
    ["doi: 10.1000/abc.", "10.1000/abc"],
    ["(see 10.1000/abc)", "10.1000/abc"],
    ["10.1016/S0140-6736(20)30183-5", "10.1016/S0140-6736(20)30183-5"],
  ])("%s", (input, want) => expect(cleanDoi(input)).toBe(want));
  it("refuses other text", () => expect(cleanDoi("hello")).toBeNull());
});

describe("addToLibrary", () => {
  it("adds to an empty library", () => expect(addToLibrary("", REC)).toEqual({ bib: `${REC}\n`, key: "Dube_2020", added: true }));
  it("reuses a paper that is already there, whatever its key", () => {
    const bib = "@article{mine, doi = \"https://doi.org/10.1000/abc\"}\n";
    expect(addToLibrary(bib, REC)).toEqual({ bib, key: "mine", added: false });
  });
  it("gives a second paper with the same key its own key", () => {
    const r = addToLibrary("@article{Dube_2020, title={Other}}\n", REC)!;
    expect(r.key).toBe("Dube_2020a");
    expect(bibRecords(r.bib).map((x) => x.key)).toEqual(["Dube_2020", "Dube_2020a"]);
  });
  it("removes accents from keys", () => expect(addToLibrary("", "@article{Mbokazi_Šimić_2021, title={x}}")!.key).toBe("Mbokazi_Simic_2021"));
  it("refuses text that is not BibTeX", () => expect(addToLibrary("", "<html>")).toBeNull());
});

describe("libraryPath", () => {
  const f = (path: string, content = "") => ({ path, kind: "file", content });
  it("follows the paper", () => expect(libraryPath([f("refs.bib"), f("lib/mine.bib"), f("main.tex", "% \\bibliography{refs}\n\\bibliography{lib/mine}")])).toBe("lib/mine.bib"));
  it("falls back to any library, then a new one", () => {
    expect(libraryPath([f("a.bib")])).toBe("a.bib");
    expect(libraryPath([])).toBe("refs.bib");
  });
});
