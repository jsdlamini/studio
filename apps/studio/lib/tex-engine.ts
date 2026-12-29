// Chooses the LaTeX program a paper was written for, so that a project from
// another editor compiles without any setting.

export type TexProgram = "pdflatex" | "xelatex" | "lualatex";
type TextFile = { path: string; content: string };

const withoutComments = (text: string) => text.replace(/(^|[^\\])%.*$/gm, "$1");

export function texProgramFor(files: TextFile[], rootFile: string): TexProgram {
  const root = files.find((f) => f.path === rootFile)?.content ?? "";
  // The usual first-line note: % !TeX program = xelatex
  const note = /^\s*%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*(pdf|xe|lua)\w*tex/im.exec(root.slice(0, 2000))?.[1];
  if (note) return `${note.toLowerCase()}latex` as TexProgram;

  const settings = files.find((f) => /(^|\/)\.?latexmkrc$/.test(f.path))?.content.replace(/#.*$/gm, "") ?? "";
  const mode = /\$pdf_mode\s*=\s*(\d)/.exec(settings)?.[1];
  if (mode === "5") return "xelatex";
  if (mode === "4") return "lualatex";

  let program: TexProgram = "pdflatex";
  for (const file of files) {
    if (!/\.(tex|sty|cls)$/i.test(file.path)) continue;
    const text = withoutComments(file.content);
    // A file that asks which program is running works with the usual one.
    if (/\\if(?:xetex|luatex|pdftex|xetexorluatex|tutex)\b/i.test(text)) continue;
    if (/\\(?:directlua|RequireLuaTeX)\b|\{(?:[^}]*,\s*)?(?:luacode|luatexja[\w-]*)\s*[,}]/.test(text)) return "lualatex";
    if (/\\(?:setmainfont|setsansfont|setmonofont|newfontfamily|RequireXeTeX|RequireTUTeX)\b|\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{(?:[^}]*,\s*)?(?:fontspec|unicode-math|polyglossia|xeCJK|mathspec)\s*[,}]/.test(text)) program = "xelatex";
  }
  return program;
}
