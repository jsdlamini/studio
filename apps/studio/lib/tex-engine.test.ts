import { describe, expect, it } from "vitest";
import { texProgramFor } from "./tex-engine";
import { readImportedText, rootDocument, wrapperFolder } from "./zip-project";

const file = (path: string, content: string) => ({ path, kind: "file", content });
const pick = (tex: string, ...more: { path: string; content: string }[]) => texProgramFor([{ path: "main.tex", content: tex }, ...more], "main.tex");

describe("texProgramFor", () => {
  it("uses pdflatex for ordinary papers", () => {
    expect(pick("\\documentclass{article}\\usepackage{graphicx}")).toBe("pdflatex");
    expect(pick("% \\usepackage{fontspec}\n\\documentclass{article}")).toBe("pdflatex");
    expect(pick("\\documentclass{cv}", { path: "cv.cls", content: "\\ifXeTeX\\RequirePackage{fontspec}\\fi" })).toBe("pdflatex");
  });
  it("sees fonts and scripts that need another program", () => {
    expect(pick("\\usepackage[no-math]{fontspec}")).toBe("xelatex");
    expect(pick("\\usepackage{amsmath, polyglossia}")).toBe("xelatex");
    expect(pick("\\documentclass{cv}", { path: "cv.cls", content: "\\RequirePackage{fontspec}" })).toBe("xelatex");
    expect(pick("\\usepackage{fontspec}\\directlua{x}")).toBe("lualatex");
  });
  it("obeys the paper's own note and settings first", () => {
    expect(pick("% !TeX program = lualatex\n\\usepackage{fontspec}")).toBe("lualatex");
    expect(pick("%!TEX TS-program = xelatex\n\\documentclass{a}")).toBe("xelatex");
    expect(pick("\\documentclass{a}", { path: ".latexmkrc", content: "# $pdf_mode = 4;\n$pdf_mode = 5;" })).toBe("xelatex");
  });
});

describe("opening a project from a ZIP", () => {
  it("opens up a folder that holds everything", () => {
    expect(wrapperFolder(["paper/main.tex", "paper/fonts/a.ttf"])).toBe("paper/");
    expect(wrapperFolder(["main.tex", "paper/a.tex"])).toBe("");
    expect(wrapperFolder([])).toBe("");
  });
  it("compiles the whole paper from any chapter", () => {
    const doc = "\\documentclass{report}";
    const files = [file("chapters/one.tex", "Hello"), file("thesis.tex", doc), file("poster.tex", doc)];
    expect(rootDocument(files, "chapters/one.tex")).toBe("poster.tex");
    expect(rootDocument(files, "thesis.tex")).toBe("thesis.tex");
    expect(rootDocument([...files, file("main.tex", doc)], "thesis.tex")).toBe("main.tex");
    expect(rootDocument([file("notes.tex", "x")], "notes.tex")).toBe("notes.tex");
  });
  it("reads old text files", () => {
    expect(readImportedText(new TextEncoder().encode("Sefalana é"))).toBe("Sefalana é");
    expect(readImportedText(Uint8Array.from([..."\\usepackage[latin1]{inputenc} caf"].map((c) => c.charCodeAt(0)).concat(0xe9)))).toBe("\\usepackage[utf8]{inputenc} café");
  });
});
