"use client";

import { SignInButton, SignUpButton, useAuth, useUser } from "@clerk/nextjs";
import StudioAccount from "@/components/studio-account";
import { showToast } from "@wiserfiles/ui/toast";
import CommandPalette from "@/components/command-palette";
import { trackEvent } from "@/components/analytics";
import JSZip from "jszip";
import "katex/dist/katex.min.css";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { getTemplateBySlug, RESEARCH_TEMPLATES, type ResearchTemplate } from "@/lib/research-templates";
import { textChange, resolveEditorTheme, type EditorLanguage, type EditorThemeChoice, LatexEditor, EDITOR_THEMES, type EditorThemeId, type EditorFindRange } from "@/components/latex-editor";
import { explainError } from "@/lib/error-help";
import { latexProblems, runProblems, type Problem } from "@/lib/problems";
import { applyDraft, readDraft, writeDraft } from "@/lib/editor-draft";
import { mergeText } from "@/lib/text-merge";
import { clearProjectList, LIST_LIMIT, mergeProjectList, readProjectList, summarizeFiles, writeProjectList, type ProjectSummary } from "@/lib/project-list";
import { describeImport, readImportedText, rootDocument, wrapperFolder } from "@/lib/zip-project";
import { mergeProgramFiles, toSandboxFiles, type ChangedFile } from "@/lib/sandbox-files";
import { addToLibrary, confirmReference, libraryPath, markForReview, papersToReview, removeReference } from "@/lib/bib";
import { citeCommand, citeEdit, citeSpot, hasReferenceList, removeCitation, withReferenceList, type CiteSpot } from "@/lib/cite-context";
import type { Paper } from "@/lib/scholar";
import { ReferencePanel } from "@/components/reference-panel";
import { citeStars, refreshStars } from "@/components/cite-stars";
import { applyResults, figurePathFor, planLiveResults, resultNames, RESULTS_FILE, writeResultsInto, type LiveAnswer } from "@/lib/live-results";
import { readsInput, runCommandFor } from "@/lib/run-command";
import { buildLatexTable, ensurePackages, inLatexMath, type LatexSymbol } from "@/lib/latex-commands";
import { TouchKeys } from "@/components/touch-keys";
import { startCompletion } from "@codemirror/autocomplete";
import { Transaction } from "@codemirror/state";
import { ProblemsPanel, SymbolPalette, TableMaker } from "@/components/editor-tools";
import { copyLineDown, indentLess, indentMore, redo as editorRedo, toggleComment, undo as editorUndo } from "@codemirror/commands";
import { LearnStudio } from "@/components/learn-studio";
import StudioHome from "@/components/studio-home";
import homeStyles from "@/components/studio-home.module.css";
import { EditorView } from "@codemirror/view";
import type { EditorMode } from "@/lib/highlighters";
import { vscodeFileIcon, vscodeFolderIcon } from "@wiserfiles/shared/file-icons";
import { loadJson, persistJson, removeJson } from "@/lib/json-storage";
import { mergeAssetContents, unrecoverableAssetPaths, isBinaryAssetPath } from "@/lib/project-assets";
import { renderPdfFirstPagePreview } from "@wiserfiles/shared/transforms/rasterize";
import { CLASS_ASSESS_GROUP, VALID_PROGRAMMES } from "@/lib/groups";
import MarkEntry, { type MarkSheetData } from "@/components/mark-entry";
import { formatCa } from "@/lib/assessment-ca";
import { classifyUpload, joinUploadPath } from "@/lib/project-upload";
import { Button } from "@wiserfiles/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@wiserfiles/ui/dialog";
import { Input } from "@wiserfiles/ui/input";
import { Label } from "@wiserfiles/ui/label";
import "@xterm/xterm/css/xterm.css";
import type { PdfHighlight } from "@/components/pdf-preview";

// Lazy-load the PDF preview so pdfjs-dist (large) only downloads after the
// first successful compile, not on initial studio load.
const PdfPreview = dynamic(() => import("@/components/pdf-preview"), { ssr: false });

// Lazy-load other heavy, on-demand dependencies so they stay out of the
// initial studio bundle (dialogs, equations, markdown, QR codes, confetti).
const ReactMarkdown = dynamic(() => import("react-markdown"), { ssr: false });
const QRCodeSVG = dynamic(() => import("qrcode.react").then((m) => m.QRCodeSVG), { ssr: false });

let swalModulePromise: Promise<any> | null = null;
function getSwalModule(): Promise<any> {
  if (!swalModulePromise) swalModulePromise = import("sweetalert2").then((m) => m.default);
  return swalModulePromise;
}
async function fireSwal(config: Record<string, unknown>) {
  const Swal = await getSwalModule();
  return Swal.fire(config);
}
async function fireConfetti(opts: Record<string, unknown>) {
  const confetti = (await import("canvas-confetti")).default;
  return confetti(opts);
}

type StudioEditorAdapter = {
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange: (anchor: number, head?: number) => void;
  scrollTop: number;
  scrollLeft: number;
  focus: () => void;
  getBoundingClientRect: () => DOMRect;
};

function createEditorAdapter(getView: () => EditorView | null): StudioEditorAdapter {
  return {
    get selectionStart() { const s = getView()?.state.selection.main; return s ? Math.min(s.anchor, s.head) : 0; },
    get selectionEnd() { const s = getView()?.state.selection.main; return s ? Math.max(s.anchor, s.head) : 0; },
    setSelectionRange(anchor, head = anchor) {
      const view = getView();
      if (!view) return;
      // Positions past the end of the text would make the editor throw.
      const clip = (pos: number) => Math.min(Math.max(0, pos), view.state.doc.length);
      view.dispatch({
        selection: { anchor: clip(anchor), head: clip(head) },
        effects: EditorView.scrollIntoView(clip(anchor), { y: "center" }),
      });
    },
    get scrollTop() { return getView()?.scrollDOM.scrollTop ?? 0; },
    set scrollTop(v) { const view = getView(); if (view) view.scrollDOM.scrollTop = v; },
    get scrollLeft() { return getView()?.scrollDOM.scrollLeft ?? 0; },
    set scrollLeft(v) { const view = getView(); if (view) view.scrollDOM.scrollLeft = v; },
    focus() { getView()?.focus(); },
    getBoundingClientRect() { return getView()?.contentDOM.getBoundingClientRect() ?? new DOMRect(); },
  };
}

type ProjectEntry = {
  path: string;
  kind: "file" | "folder";
  content: string;
};

type SavedProjectMeta = ProjectSummary & { coverDataUrl?: string };

type SavedProjectData = {
  id: string;
  name: string;
  entries: ProjectEntry[];
  selectedPath: string;
  lastCompileAt: string;
  updatedAt: string;
  editorMode?: EditorMode;
  revisions?: StoredRevision[];
  coverDataUrl?: string;
  githubRepo?: string;
  githubPushed?: Record<string, string>;
  courseId?: number | null;
};

type StoredRevision = {
  entries: ProjectEntry[];
  selectedPath: string;
  updatedAt: string;
};

type InitialResearchStudioState = {
  savedProjects: SavedProjectMeta[];
  activeProjectId: string;
  projectName: string;
  projectEntries: ProjectEntry[];
  selectedPath: string;
  lastCompileAt: string;
  workspaceScreen: "projects" | "editor" | "learn";
};

type AiFixSuggestion = {
  title: string;
  why: string;
  steps: string[];
  patch?: string;
  files?: string[];
};

type CitationItem = {
  key: string;
  author: string;
  year: string;
  title: string;
};

type LabelItem = {
  name: string;
  file: string;
};

type SynctexRecord = {
  page: number;
  x: number;
  y: number;
  file: string;
  line: number;
};

function normalizeAiPatchSnippet(raw: string) {
  return raw
    .trim()
    .replace(/^```(?:latex|tex)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
}

function isValidAiPatchSnippet(raw: string) {
  const snippet = normalizeAiPatchSnippet(raw);
  if (!snippet) return false;
  if (snippet.length < 3) return false;
  return /\\[a-zA-Z]+|\\begin\{|\\end\{|\$\$|\$[^$]/.test(snippet) || snippet.length > 24;
}

const GUEST_PROJECT_LIMIT = 2;

const JOURNAL_PRESETS: { slug: string; name: string; abstractWords: number; totalWords: number; refs: number }[] = [
  { slug: "", name: "No target", abstractWords: 0, totalWords: 0, refs: 0 },
  { slug: "nature", name: "Nature", abstractWords: 150, totalWords: 3000, refs: 50 },
  { slug: "science", name: "Science", abstractWords: 125, totalWords: 4500, refs: 40 },
  { slug: "ieee", name: "IEEE Trans.", abstractWords: 250, totalWords: 8000, refs: 40 },
  { slug: "acm", name: "ACM", abstractWords: 250, totalWords: 12000, refs: 50 },
  { slug: "neurips", name: "NeurIPS", abstractWords: 0, totalWords: 9000, refs: 0 },
  { slug: "lncs", name: "Springer LNCS", abstractWords: 150, totalWords: 14000, refs: 0 },
  { slug: "plos", name: "PLOS ONE", abstractWords: 300, totalWords: 0, refs: 0 },
];

const DEFAULT_LATEX = String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\usepackage{graphicx}
\usepackage{booktabs}
\usepackage{amsmath,amssymb}
\usepackage{siunitx}
\usepackage{hyperref}
\title{Studio Research Draft}
\author{Research Team}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
Replace this abstract with your hypothesis, method, and key findings.
\end{abstract}

\input{sections/introduction}
\input{sections/methods}
\input{sections/results}
\input{sections/discussion}

\bibliographystyle{plain}
\bibliography{refs}
\end{document}
`;

const DEFAULT_INTRO = String.raw`\section{Introduction}
Write context and motivation.
`;

const DEFAULT_METHODS = String.raw`\section{Methods}
Describe experiment design and protocol.
`;

const DEFAULT_RESULTS = String.raw`\section{Results}
Summarize findings and include figures/tables.
`;

const DEFAULT_DISCUSSION = String.raw`\section{Discussion}
Interpret implications and limitations.
`;

const DEFAULT_BIB = String.raw`@article{studio2026,
  title={Studio Research Patterns},
  author={Doe, Alex},
  journal={Journal of Practical Workflows},
  year={2026}
}
`;

function getTodayString(): string {
  return new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

function createFreshProjectEntries(projectName: string, type: EditorMode = "latex"): ProjectEntry[] {
  if (type === "python") {
    const pyTemplate = getTemplateBySlug("python-script");
    const pyContent = (pyTemplate?.entries.find((e) => e.path === "main.py")?.content || "")
      .replace("{today}", getTodayString());
    return [
      { path: "main.py", kind: "file" as const, content: pyContent },
      { path: "data/", kind: "folder" as const, content: "" },
      { path: "output/", kind: "folder" as const, content: "" },
    ];
  }
  if (type === "cpp") {
    const cppTemplate = getTemplateBySlug("cpp-program");
    const cppContent = (cppTemplate?.entries.find((e) => e.path === "main.cpp")?.content || "")
      .replace("{today}", getTodayString());
    return [
      { path: "main.cpp", kind: "file" as const, content: cppContent },
      { path: "data/", kind: "folder" as const, content: "" },
      { path: "output/", kind: "folder" as const, content: "" },
    ];
  }
  return [
    {
      path: "main.tex",
      kind: "file" as const,
      content: String.raw`\documentclass[11pt]{article}
\usepackage[margin=1in]{geometry}
\title{${projectName || "Untitled Document"}}
\author{Author}
\date{\today}

\begin{document}
\maketitle

\section{Introduction}
Start writing your document here.

\end{document}
`,
    },
    { path: "sections/", kind: "folder" as const, content: "" },
    { path: "figures/", kind: "folder" as const, content: "" },
    { path: "refs.bib", kind: "file" as const, content: "" },
  ];
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

// File-type colour for the tab underlines (VS Code-style). The tree icons
// themselves carry their own colour via the vscode-icons SVGs.
function fileTypeColor(name: string, isFolder: boolean): string {
  if (isFolder) return "#fbbf24"; // amber folders
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (ext === "tex") return "#60a5fa";
  if (ext === "bib") return "#a78bfa";
  if (ext === "cls" || ext === "sty") return "#fbbf24";
  if (/^(png|jpe?g|gif|webp|svg|bmp|ico|pdf)$/.test(ext)) return "#2dd4bf";
  if (/^(py|js|ts|tsx|jsx|cpp|c|cc|cxx|h|hpp|cs|go|rs|java|json)$/.test(ext)) return "#fb7185";
  return "currentColor";
}

// Template accent colour by category (Journal/Conference/Report/Code).
function templateAccent(slug: string): { color: string; tint: string; label: string } {
  if (slug.startsWith("python-") || slug.startsWith("cpp-")) {
    return { color: "#fb7185", tint: "rgba(251,113,133,0.14)", label: "Code" };
  }
  if (slug === "elsevier") return { color: "#60a5fa", tint: "rgba(96,165,250,0.14)", label: "Journal" };
  if (slug === "minimal") return { color: "#2dd4bf", tint: "rgba(45,212,191,0.14)", label: "Report" };
  return { color: "#a78bfa", tint: "rgba(167,139,250,0.14)", label: "Conference" };
}

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash / 4294967295;
}

// cyrb53 string hash — used to diff project files against the last-pushed state
// so a GitHub push only sends changed files.
function contentHash(content: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < content.length; i += 1) {
    const ch = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type DiffLine = { type: "same" | "add" | "remove"; text: string };

function diffLines(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.split("\n");
  const newLines = newText.split("\n");
  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = oldLines[i] === newLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const result: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      result.push({ type: "same", text: oldLines[i] });
      i += 1; j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: "remove", text: oldLines[i] });
      i += 1;
    } else {
      result.push({ type: "add", text: newLines[j] });
      j += 1;
    }
  }
  while (i < m) { result.push({ type: "remove", text: oldLines[i] }); i += 1; }
  while (j < n) { result.push({ type: "add", text: newLines[j] }); j += 1; }
  return result;
}

function scanCitationKeys(entries: ProjectEntry[]): CitationItem[] {
  const bibFiles = entries.filter((e) => e.kind === "file" && e.path.endsWith(".bib"));
  const keys = new Map<string, CitationItem>();
  for (const bib of bibFiles) {
    const content = bib.content;
    const entryRegex = /@\w+\{\s*([^,]+),/g;
    let match = entryRegex.exec(content);
    while (match) {
      const key = match[1].trim();
      if (!keys.has(key)) {
        const next = content.indexOf("\n@", match.index + 1);
        const own = content.slice(match.index, next === -1 ? undefined : next);
        const field = (name: string) => {
          const m = own.match(new RegExp(`\\b${name}\\s*=\\s*(?:\\{((?:[^{}]|\\{[^{}]*\\})*)\\}|"([^"]*)"|(\\d+))`, "i"));
          return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
        };
        keys.set(key, {
          key,
          author: field("author"),
          year: field("year"),
          title: field("title"),
        });
      }
      match = entryRegex.exec(content);
    }
  }
  return Array.from(keys.values());
}

function scanLabels(entries: ProjectEntry[]): LabelItem[] {
  const texFiles = entries.filter((e) => e.kind === "file" && e.path.endsWith(".tex"));
  const labels: LabelItem[] = [];
  const seen = new Set<string>();
  for (const tex of texFiles) {
    const content = tex.content;
    const labelRegex = /\\label\{([^}]+)\}/g;
    let match = labelRegex.exec(content);
    while (match) {
      const name = match[1].trim();
      if (!seen.has(name)) {
        seen.add(name);
        labels.push({ name, file: tex.path });
      }
      match = labelRegex.exec(content);
    }
  }
  return labels;
}

// Image files that can be passed to \includegraphics (paths relative to the
// project root, without a leading ./).
function scanFigureFiles(entries: ProjectEntry[]): string[] {
  const imageExt = /\.(png|jpe?g|gif|webp|svg|eps|pdf|tiff?)$/i;
  const paths: string[] = [];
  for (const e of entries) {
    if (e.kind !== "file") continue;
    const p = e.path.replace(/^\.\//, "");
    if (imageExt.test(p)) paths.push(p);
  }
  return paths.sort();
}

function parseAbstractContent(source: string): string {
  const absStart = source.indexOf("\\begin{abstract}");
  const absEnd = source.indexOf("\\end{abstract}");
  if (absStart < 0 || absEnd <= absStart) return "";
  return source.slice(absStart + "\\begin{abstract}".length, absEnd).trim();
}

function countWords(text: string): number {
  const cleaned = text.replace(/\\[a-zA-Z]+(?:\[[^\]]*\])?(?:\{[^}]*\})?/g, " ");
  const words = cleaned.match(/\b[\w'-]+\b/g);
  return words ? words.length : 0;
}

function parseEquationAtLine(line: string): string | null {
  const trimmed = line.trim();
  const displayMatch = trimmed.match(/^\$\$([\s\S]*?)\$\$/);
  if (displayMatch) return displayMatch[1].trim();
  const beginMatch = trimmed.match(/\\begin\{equation\*?\}([\s\S]*?)\\end\{equation\*?\}/);
  if (beginMatch) return beginMatch[1].replace(/\\label\{[^}]*\}/g, "").trim();
  return null;
}

function findEquationAtPosition(source: string, cursorPos: number): string | null {
  const lines = source.split("\n");
  let offset = 0;
  for (const line of lines) {
    const lineEnd = offset + line.length;
    if (cursorPos >= offset && cursorPos <= lineEnd) {
      return parseEquationAtLine(line);
    }
    offset = lineEnd + 1;
  }
  return null;
}

// SyncTeX input paths are absolute temp-dir paths with a `./` marker before the
// project-relative path (e.g. /tmp/..././main.tex). Return just the relative
// path so it matches projectEntries.
function normalizeSynctexFile(path: string): string {
  const dotSlash = path.lastIndexOf("/./");
  if (dotSlash >= 0) return path.slice(dotSlash + 3);
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(slash + 1) : path;
}

async function parseSynctexGzBuffer(buffer: ArrayBuffer): Promise<SynctexRecord[]> {
  try {
    const bytes = new Uint8Array(buffer);
    let text: string;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try {
        const ds = new DecompressionStream("gzip");
        const readable = new Blob([buffer]).stream().pipeThrough(ds);
        const decompressed = await new Response(readable).arrayBuffer();
        text = new TextDecoder("utf-8").decode(decompressed);
      } catch {
        return [];
      }
    } else {
      text = new TextDecoder("utf-8").decode(bytes);
    }

    if (!text.includes("SyncTeX")) return [];

    // SyncTeX v1 format: `Input:<tag>:<path>` registers files, `{<page>` opens a
    // page block, and `h`/`v` records carry (x, y) in scaled points plus the
    // source line: `h<tag>,<line>:<x>,<y>:...`. The first input is the project's
    // main .tex file.
    const records: SynctexRecord[] = [];
    let defaultFile = "";
    let currentPage = 0;

    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim();
      if (line.startsWith("Input:")) {
        const firstColon = line.indexOf(":");
        const secondColon = line.indexOf(":", firstColon + 1);
        const path = secondColon >= 0 ? line.slice(secondColon + 1).trim() : "";
        if (path && !defaultFile) defaultFile = normalizeSynctexFile(path);
      } else if (line.startsWith("{")) {
        currentPage = parseInt(line.slice(1), 10) || 0;
      } else if (line === "}") {
        currentPage = 0;
      } else if (/^[hv]\d+,\d+:/.test(line)) {
        const m = /^[hv](\d+),(\d+):(\d+),(\d+)/.exec(line);
        if (!m) continue;
        const lineNum = parseInt(m[2], 10);
        const x = parseInt(m[3], 10);
        const y = parseInt(m[4], 10);
        if (currentPage > 0 && defaultFile && lineNum > 0) {
          records.push({ page: currentPage, x, y, file: defaultFile, line: lineNum });
        }
      }
    }
    return records;
  } catch {
    return [];
  }
}

function buildPreview(source: string) {
  const lines = source.split(/\r?\n/);
  const titleLine = lines.find((line) => line.trim().startsWith("\\title{"));
  const title = titleLine ? titleLine.trim().replace(/^\\title\{/, "").replace(/\}$/, "") : "Untitled Draft";

  const sectionHeads = lines
    .map((line, index) => ({ line: line.trim(), index }))
    .filter((entry) => /^\\section\*?\{/.test(entry.line))
    .map((entry) => ({
      title: entry.line.replace(/^\\section\*?\{/, "").replace(/\}$/, ""),
      index: entry.index,
    }));

  const sections = sectionHeads.map((section, index) => {
    const next = sectionHeads[index + 1];
    const endIndex = next ? next.index : lines.length;
    const body = lines
      .slice(section.index + 1, endIndex)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(" ");

    return {
      title: section.title,
      body: body || "No paragraph content detected under this section.",
    };
  });

  const abstractStart = lines.findIndex((line) => line.trim() === "\\begin{abstract}");
  const abstractEnd = lines.findIndex((line) => line.trim() === "\\end{abstract}");
  const abstract =
    abstractStart >= 0 && abstractEnd > abstractStart
      ? lines.slice(abstractStart + 1, abstractEnd).join(" ").trim()
      : "No abstract found in this file.";

  return { title, sections, abstract };
}

function downloadBlob(blob: Blob, fileName: string) {
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(href);
}

function safeProjectZipName(name: string): string {
  const cleaned = (name || "")
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 100);
  return cleaned || "research-project";
}

function getFileNameFromDisposition(header: string | null) {
  if (!header) return null;
  const quotedMatch = header.match(/filename="([^"]+)"/i);
  if (quotedMatch?.[1]) return quotedMatch[1];
  const plainMatch = header.match(/filename=([^;]+)/i);
  return plainMatch?.[1]?.trim() ?? null;
}

function nextTemplateFor(path: string, mode?: EditorMode) {
  const lower = path.toLowerCase();
  if (lower.endsWith(".tex")) {
    return "\\section{New Section}\nWrite your content here.\n";
  }
  if (lower.endsWith(".bib")) {
    return "@article{newref,\n  title={Title},\n  author={Author},\n  year={2026}\n}\n";
  }
  if (lower.endsWith(".py")) {
    const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    return `#!/usr/bin/env python3
"""
New Module

Author: Your Name
Date: ${today}
"""


def main():
    print("Hello, World!")


if __name__ == "__main__":
    main()
`;
  }
  if (lower.endsWith(".cpp") || lower.endsWith(".cc") || lower.endsWith(".cxx")) {
    const today = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
    return `#include <iostream>
#include <string>
#include <vector>

/**
 * New Program
 *
 * Author: Your Name
 * Date: ${today}
 */

int main() {
    std::cout << "Hello, World!" << std::endl;
    return 0;
}
`;
  }
  return "";
}

async function confirmModal(title: string, text: string, confirmButtonText: string, danger = false) {
  const result = await fireSwal({
    title,
    text,
    icon: danger ? "warning" : "question",
    showCancelButton: true,
    confirmButtonText,
    cancelButtonText: "Cancel",
    reverseButtons: true,
    focusCancel: true,
    confirmButtonColor: danger ? "#dc2626" : "#0f766e",
    cancelButtonColor: "#e2e8f0",
    background: "#ffffff",
    position: "top",
  });

  return result.isConfirmed;
}

async function promptModal(title: string, inputLabel: string, inputValue: string, confirmButtonText: string) {
  const result = await fireSwal({
    title,
    input: "text",
    inputLabel,
    inputValue,
    showCancelButton: true,
    confirmButtonText,
    cancelButtonText: "Cancel",
    reverseButtons: true,
    focusCancel: true,
    confirmButtonColor: "#4ade80",
    cancelButtonColor: "#334155",
    background: "#1a1d2b",
    color: "#e2e8f0",
    position: "top",
    customClass: {
      popup: "swal-prompt-popup",
      title: "swal-prompt-title",
      input: "swal-prompt-input",
      inputLabel: "swal-prompt-label",
    },
    inputValidator: (value: string) => {
      if (!value || !value.trim()) {
        return "Enter a value.";
      }
      return undefined;
    },
  });

  if (!result.isConfirmed) return null;
  return String(result.value || "").trim();
}

async function projectEntryActionSheet(entry: ProjectEntry) {
  const result = await fireSwal({
    title: entry.path,
    text: "Choose an action",
    icon: "question",
    showConfirmButton: true,
    showDenyButton: true,
    showCancelButton: true,
    confirmButtonText: "Open",
    denyButtonText: "Rename",
    cancelButtonText: "Delete",
    reverseButtons: true,
    focusCancel: false,
    confirmButtonColor: "#0f766e",
    denyButtonColor: "#2563eb",
    cancelButtonColor: "#dc2626",
    background: "#ffffff",
    position: "top",
  });

  return result;
}

type EditorSnippet = {
  before?: string;
  after?: string;
  placeholder?: string;
  block?: string;
  cursorOffset?: number;
};

/** The language to edit a file in, by its name. */
function editorLanguageFor(path: string, mode: EditorMode): EditorLanguage {
  if (/\.py$/i.test(path)) return "python";
  if (/\.(cpp|cc|cxx|c|h|hpp)$/i.test(path)) return "cpp";
  if (/\.(tex|bib|sty|cls)$/i.test(path)) return "latex";
  return mode;
}

/** Packages that a piece of LaTeX needs to work. */
function packagesFor(latex: string): string[] {
  return ([
    [/\\(?:top|mid|bottom)rule/, "booktabs"],
    [/\\includegraphics/, "graphicx"],
    [/\\begin\{(?:align|cases|[pb]matrix)|\\eqref|\\text\{/, "amsmath"],
    [/\\mathbb/, "amssymb"],
  ] as [RegExp, string][]).filter(([use]) => use.test(latex)).map(([, name]) => name);
}

type ProjectTreeNode = {
  name: string;
  path: string;
  kind: "file" | "folder";
  implicit?: boolean;
  children?: ProjectTreeNode[];
};

type TreeContextMenuState = {
  x: number;
  y: number;
  nodePath: string;
  nodeKind: "file" | "folder";
  implicitFolder: boolean;
};

type TreeContextAction = "open" | "new-file" | "new-folder" | "upload-file" | "rename" | "delete" | "insert-image" | "insert-input" | "insert-bibresource" | "download-image" | "duplicate";

type TreeContextActionItem = {
  action: TreeContextAction;
  label: string;
  tone?: "default" | "danger";
};

function buildProjectTree(entries: ProjectEntry[]): ProjectTreeNode[] {
  const root: ProjectTreeNode = { name: "", path: "", kind: "folder", children: [] };
  const folderMap = new Map<string, ProjectTreeNode>();
  folderMap.set("", root);

  const ensureFolder = (folderPathRaw: string, implicit = true): ProjectTreeNode => {
    const folderPath = folderPathRaw ? (folderPathRaw.endsWith("/") ? folderPathRaw : `${folderPathRaw}/`) : "";
    const existing = folderMap.get(folderPath);
    if (existing) {
      if (!implicit) existing.implicit = false;
      return existing;
    }

    const trimmed = folderPath.replace(/\/$/, "");
    const parentPath = trimmed.includes("/") ? `${trimmed.slice(0, trimmed.lastIndexOf("/") + 1)}` : "";
    const parent = ensureFolder(parentPath, true);
    const name = trimmed.slice(parentPath.length);
    const node: ProjectTreeNode = {
      name,
      path: folderPath,
      kind: "folder",
      implicit,
      children: [],
    };
    parent.children?.push(node);
    folderMap.set(folderPath, node);
    return node;
  };

  for (const entry of entries) {
    if (entry.kind === "folder") {
      ensureFolder(entry.path, false);
      continue;
    }

    const slashIndex = entry.path.lastIndexOf("/");
    const parentPath = slashIndex === -1 ? "" : `${entry.path.slice(0, slashIndex + 1)}`;
    const fileName = slashIndex === -1 ? entry.path : entry.path.slice(slashIndex + 1);
    const parent = ensureFolder(parentPath, true);
    parent.children?.push({
      name: fileName,
      path: entry.path,
      kind: "file",
    });
  }

  const sortTree = (nodes: ProjectTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children) sortTree(node.children);
    }
  };

  sortTree(root.children || []);
  return root.children || [];
}

function collectFolderPaths(entries: ProjectEntry[]) {
  const folders = new Set<string>();

  for (const entry of entries) {
    if (entry.kind === "folder") {
      folders.add(entry.path.endsWith("/") ? entry.path : `${entry.path}/`);
      continue;
    }

    const parts = entry.path.split("/").filter(Boolean);
    let cursor = "";
    for (let index = 0; index < parts.length - 1; index += 1) {
      cursor += `${parts[index]}/`;
      folders.add(cursor);
    }
  }

  return folders;
}

function buildActiveAncestorExpansion(selectedFilePath: string, entries: ProjectEntry[]) {
  const expansion: Record<string, boolean> = {};
  const allFolders = collectFolderPaths(entries);
  for (const folderPath of allFolders) {
    expansion[folderPath] = false;
  }

  const parts = selectedFilePath.split("/").filter(Boolean);
  let cursor = "";
  for (let index = 0; index < parts.length - 1; index += 1) {
    cursor += `${parts[index]}/`;
    expansion[cursor] = true;
  }

  return expansion;
}

function getTreeContextMenuItems(menu: TreeContextMenuState): TreeContextActionItem[] {
  const isImage = /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(menu.nodePath);
  const isTex = /\.tex$/i.test(menu.nodePath);
  const isBib = /\.bib$/i.test(menu.nodePath);
  const items: TreeContextActionItem[] = [
    {
      action: "open",
      label: menu.nodeKind === "file" ? (isImage ? "Preview image" : "Open file") : "Toggle folder",
    },
  ];

  if (menu.nodeKind === "file" && isImage) {
    items.push({ action: "insert-image", label: "Insert into document" });
    items.push({ action: "download-image", label: "Download" });
  }

  if (menu.nodeKind === "file" && isTex) {
    items.push({ action: "insert-input", label: "Insert \\input{}" });
  }

  if (menu.nodeKind === "file" && isBib) {
    items.push({ action: "insert-bibresource", label: "Insert \\addbibresource{}" });
  }

  if (menu.nodeKind === "file" && !isImage) {
    items.push({ action: "duplicate", label: "Duplicate" });
  }

  if (menu.nodeKind === "folder") {
    items.push({ action: "new-file", label: "New file" });
    items.push({ action: "new-folder", label: "New subfolder" });
    items.push({ action: "upload-file", label: "Upload file" });
    items.push({ action: "duplicate", label: "Duplicate folder" });
  }

  if (!menu.implicitFolder) {
    items.push({ action: "rename", label: "Rename" });
    items.push({ action: "delete", label: "Delete", tone: "danger" });
  }

  return items;
}

function renderTreeContextIcon(action: TreeContextAction) {
  if (action === "open") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M6 4l9 6-9 6V4z" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "new-file") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M10 4v12M4 10h12" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "new-folder") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 6h5l1.2 1.5H17v7.5H3V6z" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "upload-file") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M12 14v-8m0 0l-3 3m3-3l3 3M4 14v1.5A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5V14" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "rename") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 14.5V16h1.5L15 6.5 13.5 5 4 14.5z" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "insert-image") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="4" width="14" height="12" rx="1.5" />
        <circle cx="8" cy="8" r="1.2" />
        <path d="M4.5 14l4.5-4 2.6 2 1.9-1.7L15.5 14" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "download-image") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "insert-input" || action === "insert-bibresource") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M8 5H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 17h9a1.5 1.5 0 0 0 1.5-1.5V6.5L8 5z" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M8 5v4h4.5M10 12v3M8.5 13.5h3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  if (action === "duplicate") {
    return (
      <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="6.5" y="6.5" width="9" height="9" rx="1.2" />
        <path d="M13.5 6.5V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M5 6h10M8 6V4h4v2m-5 0l.5 10h5L13 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function loadInitialResearchStudioState(): InitialResearchStudioState {
  // Start with no projects — users create their own
  return {
    savedProjects: [],
    activeProjectId: "",
    projectName: "",
    projectEntries: [],
    selectedPath: "main.tex",
    lastCompileAt: "Not compiled yet",
    workspaceScreen: "projects",
  };
}

function makeProjectId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `project-${Math.random().toString(36).slice(2, 10)}`;
}

const DIFFICULTY_RANK: Record<string, number> = { easy: 0, medium: 1, hard: 2 };

function difficultyBadgeClass(difficulty: string): string {
  if (difficulty === "easy") return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400";
  if (difficulty === "medium") return "bg-amber-500/15 text-amber-600 dark:text-amber-400";
  return "bg-rose-500/15 text-rose-600 dark:text-rose-400";
}

/** Why a test failed: the program's own error if it crashed, otherwise the
 *  difference between the expected and actual output. */
function ChallengeFailure({ result, language }: { result: { hidden?: boolean; expected: string; actual: string; error?: string }; language: string }) {
  if (result.hidden) return <div>Fix the first failing test, then check this one again.</div>;
  if (!result.error) return <DiffText expected={result.expected} actual={result.actual || "(empty)"} />;
  const help = explainError(result.error, language === "cpp" ? "cpp" : "python");
  return (
    <>
      <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)" }}>{help.message}</pre>
      {help.tip ? <div style={{ marginTop: 4, fontWeight: 600 }}>{help.line ? `Line ${help.line}: ` : ""}{help.tip}</div> : null}
    </>
  );
}

function DiffText({ expected, actual }: { expected: string; actual: string }) {
  const parts = diffLines(expected, actual);
  return (
    <pre className="whitespace-pre-wrap break-words font-mono text-[11px]">
      {parts.map((p, i) => (
        <span
          key={i}
          className={p.type === "add" ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : p.type === "remove" ? "bg-rose-500/15 text-rose-600 dark:text-rose-400" : undefined}
        >
          {p.type === "add" ? `+ ${p.text}` : p.type === "remove" ? `- ${p.text}` : `  ${p.text}`}
        </span>
      ))}
    </pre>
  );
}

export default function ResearchStudioPage() {
  const initialState = useMemo(() => loadInitialResearchStudioState(), []);
  const { isLoaded: authLoaded, userId, getToken } = useAuth();
  const { user: clerkUser } = useUser();
  const wasSignedInRef = useRef(false);

  // A fresh Clerk session token per terminal request, so long-running code is
  // not cut off when the short-lived session cookie lapses. getToken() returns
  // a freshly-refreshed JWT the SDK keeps alive while the user is active.
  async function terminalHeaders(): Promise<Record<string, string>> {
    const token = await getToken();
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  function trackStudioEvent(event: string, detail?: string, durationMs?: number) {
    try {
      trackEvent(event, {
        userId: userId || "guest",
        detail: detail || "",
        ...(durationMs != null ? { durationMs } : {}),
      });
    } catch {}
  }

  // Restore workspace state from localStorage on mount
  const [learnResume, setLearnResume] = useState(false);
  const [workspaceScreen, setWorkspaceScreen] = useState<"projects" | "editor" | "learn">(() => {
    if (typeof window === "undefined") return initialState.workspaceScreen;
    try {
      const urlView = new URLSearchParams(window.location.search).get("view");
      if (urlView === "learn" || urlView === "projects") return urlView;
      if (urlView === "editor") return "editor";
      // "contests" opens the Challenges dialog on the projects screen rather
      // than forcing the editor open.
      if (urlView === "contests") return "projects";
      const saved = localStorage.getItem("wiserfiles-workspace");
      return saved ? (JSON.parse(saved) as "projects" | "editor" | "learn") : initialState.workspaceScreen;
    } catch { return initialState.workspaceScreen; }
  });
  const [savedProjects, setSavedProjects] = useState<SavedProjectMeta[]>(() => {
    if (typeof window === "undefined") return initialState.savedProjects;
    try {
      const raw = localStorage.getItem("wiserfiles-guest-projects");
      if (!raw) return initialState.savedProjects;
      const data = JSON.parse(raw) as SavedProjectData[];
      return data
        .filter((p) => p.id && p.name.trim() && p.entries.length)
        .slice(0, GUEST_PROJECT_LIMIT)
        .map((p) => ({
          id: p.id,
          name: p.name,
          updatedAt: p.updatedAt,
          type: p.editorMode || (p.entries.some((e) => e.path.endsWith(".py")) ? "python" : p.entries.some((e) => e.path.endsWith(".cpp")) ? "cpp" : "latex"),
          coverDataUrl: p.coverDataUrl,
        }));
    } catch { return initialState.savedProjects; }
  });
  const [savedProjectSnapshots, setSavedProjectSnapshots] = useState<SavedProjectData[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = localStorage.getItem("wiserfiles-guest-projects");
      if (!raw) return [];
      const data = JSON.parse(raw) as SavedProjectData[];
      return data.filter((p) => p.id && p.name.trim() && p.entries.length).slice(0, GUEST_PROJECT_LIMIT);
    } catch { return []; }
  });
  const [activeProjectId, setActiveProjectId] = useState(() => {
    if (typeof window === "undefined") return initialState.activeProjectId;
    try {
      const urlProject = new URLSearchParams(window.location.search).get("project");
      if (urlProject) return urlProject;
      return localStorage.getItem("wiserfiles-active-project") || initialState.activeProjectId;
    } catch { return initialState.activeProjectId; }
  });

  // Load guest projects from IndexedDB (large payloads) — localStorage is only
  // a small fallback and can't hold projects that carry base64 images.
  useEffect(() => {
    if (typeof window === "undefined" || userId) return;
    void (async () => {
      const raw = await loadJson("wiserfiles-guest-projects");
      if (!raw) return;
      try {
        const data = JSON.parse(raw) as SavedProjectData[];
        const valid = data
          .filter((p) => p.id && p.name.trim() && p.entries.length)
          .slice(0, GUEST_PROJECT_LIMIT);
        if (!valid.length) return;
        setSavedProjectSnapshots(valid);
        setSavedProjects(valid.map((p) => ({
          id: p.id,
          name: p.name,
          updatedAt: p.updatedAt,
          type: p.editorMode || (p.entries.some((e) => e.path.endsWith(".py")) ? "python" : p.entries.some((e) => e.path.endsWith(".cpp")) ? "cpp" : "latex"),
        })));
        // IndexedDB is now the source of truth; drop the stale localStorage copy.
        try { localStorage.removeItem("wiserfiles-guest-projects"); } catch {}
      } catch {
        // ignore malformed storage
      }
    })();
  }, [userId]);

  const [projectName, setProjectName] = useState(initialState.projectName);
  const [projectEntries, setProjectEntries] = useState<ProjectEntry[]>(initialState.projectEntries);
  const searchParams = useSearchParams();
  const shareId = searchParams.get("share");
  const githubResult = searchParams.get("github");
  const challengeParam = searchParams.get("challenge");
  const projectParam = searchParams.get("project");
  const newProjectParam = searchParams.get("newProject");
  const newProjectCourseParam = searchParams.get("courseId");
  const [sharedProject, setSharedProject] = useState<any>(null);
  const [shareLoading, setShareLoading] = useState(!!shareId);

  // GitHub App callback result (redirected back with ?github=connected|error).
  useEffect(() => {
    if (githubResult === "connected") {
      showToast("GitHub App connected", "success");
    } else if (githubResult === "error") {
      setCompileNotice("Could not connect the GitHub App.");
    }
  }, [githubResult]);

  // Deep link: open a specific challenge in the editor (?challenge=<slug>).
  useEffect(() => {
    if (!challengeParam) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/challenges");
        const data = (await res.json().catch(() => null)) as { challenges?: typeof challenges } | null;
        const list = data?.challenges || [];
        const ch = list.find((c) => c.slug === challengeParam);
        if (cancelled) return;
        if (ch) {
          setWorkspaceScreen("editor");
          setChallenges(list);
          void solveChallenge(ch);
        } else {
          setCompileNotice(`Challenge "${challengeParam}" not found.`);
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challengeParam]);

  // Load shared project on mount
  useEffect(() => {
    if (!shareId) { setShareLoading(false); return; }
    fetch(`/api/share-project?id=${shareId}`)
      .then((r) => r.json())
      .then((d) => {
        if (d.project) setSharedProject(d.project);
        setShareLoading(false);
      })
      .catch(() => setShareLoading(false));
  }, [shareId]);

  // Auto-import a shared/invited project so the recipient lands directly in the editor.
  const autoImportedShareRef = useRef(false);
  useEffect(() => {
    if (!sharedProject || autoImportedShareRef.current) return;
    autoImportedShareRef.current = true;

    // Keep the original project id so live collaboration syncs to the same document.
    const projectId = (sharedProject.id as string) || makeProjectId();
    const now = new Date().toISOString();
    const snapshot: SavedProjectData = {
      id: projectId,
      name: sharedProject.name || "Shared Project",
      entries: sharedProject.entries || [],
      selectedPath: sharedProject.selectedPath || "main.tex",
      lastCompileAt: sharedProject.lastCompileAt || "Not compiled yet",
      updatedAt: now,
      editorMode: sharedProject.editorMode || "latex",
    };

    persistProjectSnapshot(snapshot);
    queueServerProjectSync(snapshot);
    setActiveProjectId(projectId);
    setProjectName(snapshot.name);
    setProjectEntries(openEntries({ ...snapshot, updatedAt: "" }));
    setSelectedPath(snapshot.selectedPath || "main.tex");
    setEditorMode(snapshot.editorMode || "latex");
    const access = sharedProject.accessLevel === "write" || sharedProject.accessLevel === "admin"
      ? (sharedProject.accessLevel as "write" | "admin")
      : "read";
    setCurrentAccessLevel(access);
    setCompileNotice(access === "read"
      ? `Opened shared project (read-only): ${snapshot.name}`
      : `Opened shared project: ${snapshot.name}`);
    setWorkspaceScreen("editor");
    setSharedProject(null);
  }, [sharedProject, userId]);

  const [editorMode, setEditorMode] = useState<EditorMode>(() => {
    if (typeof window === "undefined") return "latex";
    try {
      return (localStorage.getItem("wiserfiles-editor-mode") as EditorMode) || "latex";
    } catch { return "latex"; }
  });


  const [editorTheme, setEditorTheme] = useState<EditorThemeChoice>(() => {
    if (typeof window === "undefined") return "auto";
    try {
      const chosen = localStorage.getItem("wiserfiles-editor-look") as EditorThemeChoice | null;
      if (chosen) return chosen !== "auto" && EDITOR_THEMES[chosen] ? chosen : "auto";
      // "one-dark" used to be stored for everyone, chosen or not.
      const old = localStorage.getItem("wiserfiles-editor-theme") as EditorThemeId | null;
      return old && old !== "one-dark" && EDITOR_THEMES[old] ? old : "auto";
    } catch { return "auto"; }
  });
  useEffect(() => {
    try { localStorage.setItem("wiserfiles-editor-look", editorTheme); } catch {}
  }, [editorTheme]);

  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    if (typeof window === "undefined") return 13;
    try {
      const saved = Number(localStorage.getItem("wiserfiles-editor-font-size"));
      return saved >= 9 && saved <= 32 ? saved : 13;
    } catch { return 13; }
  });
  useEffect(() => {
    try { localStorage.setItem("wiserfiles-editor-font-size", String(editorFontSize)); } catch {}
  }, [editorFontSize]);
  const changeEditorFontSize = (delta: number) => {
    setEditorFontSize((current) => Math.max(9, Math.min(32, current + delta)));
  };

  // UI theme (dark/light) follows document.documentElement[data-theme], which the
  // home ThemeToggle and this studio selector both set, so they stay in sync.
  const [uiTheme, setUiTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const apply = () =>
      setUiTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const [importBusy, setImportBusy] = useState(false);
  const [importProgress, setImportProgress] = useState({ current: 0, total: 0 });
  // Persist workspace + active project to localStorage
  useEffect(() => {
    try { localStorage.setItem("wiserfiles-workspace", JSON.stringify(workspaceScreen)); } catch {}
  }, [workspaceScreen]);

  // Open the contests panel when the page is opened with ?view=contests.
  useEffect(() => {
    if (searchParams.get("view") === "contests") {
      void openChallengesPanel("cohorts");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Land straight on the practical-group choices when shared via
  // ?groups=open (e.g. /research-studio?view=projects&groups=open).
  useEffect(() => {
    if (searchParams.get("groups") === "open") {
      setWorkspaceScreen("projects");
      // Groups live inside each course now, so old links go there.
      void fetch("/api/courses", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { courses?: { id: number }[] } | null) => {
          if (json?.courses?.length === 1) window.location.replace(`/course/${json.courses[0].id}`);
          else document.getElementById("courses")?.scrollIntoView();
        })
        .catch(() => { /* the course list on this page still works */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Open a specific project straight into the editor (?project=<id>), used by
  // the course starter-project "copy" and "open" actions.
  useEffect(() => {
    if (projectParam) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setWorkspaceScreen("editor");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hide the global site footer while the editor is open to maximise space.
  useEffect(() => {
    if (workspaceScreen === "editor") {
      document.body.setAttribute("data-studio-editor", "true");
    } else {
      document.body.removeAttribute("data-studio-editor");
    }
    return () => document.body.removeAttribute("data-studio-editor");
  }, [workspaceScreen]);

  useEffect(() => {
    try { localStorage.setItem("wiserfiles-active-project", activeProjectId); } catch {}
  }, [activeProjectId]);

  useEffect(() => {
    try { localStorage.setItem("wiserfiles-editor-mode", editorMode); } catch {}
  }, [editorMode]);

  // Restore project data when returning to editor on refresh
  useEffect(() => {
    if (workspaceScreen === "editor" && activeProjectId && !projectName) {
      const snapshot = savedProjectSnapshots.find((p) => p.id === activeProjectId);
      if (snapshot) {
        setProjectName(snapshot.name);
        setProjectEntries(openEntries(snapshot));
        setSelectedPath(snapshot.selectedPath || "main.tex");
        setLastCompileAt(snapshot.lastCompileAt || "Not compiled yet");
        setEditorMode(snapshot.editorMode || (
          snapshot.entries?.some((e) => e.path.endsWith(".py")) ? "python"
          : snapshot.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
          : "latex"
        ));
      }
    }
  }, [workspaceScreen, activeProjectId, projectName, savedProjectSnapshots]);
  const [selectedPath, setSelectedPath] = useState(initialState.selectedPath);
  const [newPath, setNewPath] = useState("");
  const [addFileError, setAddFileError] = useState("");
  const [compileNotice, setCompileNotice] = useState("Ready.");
  const [compileBusy, setCompileBusy] = useState(false);
  const compileAbortRef = useRef<AbortController | null>(null);
  const cleanBuildNextRef = useRef(false);
  // The code and data as they were at the last run, and at the last run that
  // failed, for this visit.
  const liveInputsRef = useRef({ projectId: "", done: "", failed: "" });
  const lastCompiledEntriesRef = useRef<ProjectEntry[] | null>(null);
  const [autoPreview, setAutoPreview] = useState(() => {
    if (typeof window === "undefined") return false;
    try { return localStorage.getItem("wiserfiles-auto-preview") === "on"; } catch { return false; }
  });
  const [latexTool, setLatexTool] = useState<"symbols" | "table" | null>(null);
  const [compiledPdfBlob, setCompiledPdfBlob] = useState<Blob | null>(null);
  const [compiledPdfUrl, setCompiledPdfUrl] = useState("");
  const [coverDataUrl, setCoverDataUrl] = useState("");
  const [githubRepo, setGithubRepo] = useState("");
  const [githubPushed, setGithubPushed] = useState<Record<string, string>>({});
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalBusy, setTerminalBusy] = useState(false);
  const [termSessionId, setTermSessionId] = useState<string | null>(null);
  const [termRunning, setTermRunning] = useState(false);
  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<{ term: any; fit: any; onResize: () => void } | null>(null);
  const termSessionRef = useRef<string | null>(null);
  const termSessionPromiseRef = useRef<Promise<string | null> | null>(null);
  const termPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const termSeenRef = useRef(0);
  const [termHeight, setTermHeight] = useState(260);
  const termWantsFocusRef = useRef(false);
  const [termAsks, setTermAsks] = useState(false);
  // The last things the terminal printed, and what the current run printed.
  const termTailRef = useRef("");
  const termInputRef = useRef("");
  const [checkMemory, setCheckMemory] = useState(() => typeof window === "undefined" || localStorage.getItem("studio-check-memory") !== "off");
  const [suggestReferences, setSuggestReferences] = useState(() => typeof window === "undefined" || localStorage.getItem("studio-suggest-references") !== "off");
  const [suggested, setSuggested] = useState<{ documentKey: string; spot: CiteSpot; papers: Paper[] } | null>(null);
  const [referenceView, setReferenceView] = useState<"suggest" | "review" | null>(null);
  const [citingDoi, setCitingDoi] = useState("");
  const lastPaperSearchRef = useRef("");
  const paperSearchRef = useRef(0);
  const sentFilesRef = useRef<ReadonlyMap<string, string>>(new Map());
  const termSendingRef = useRef(false);
  const runOutputRef = useRef<{ language: "python" | "cpp"; text: string; report?: string } | null>(null);
  const runCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [problemsHidden, setProblemsHidden] = useState(false);

  // Drag-to-resize for the terminal panel. Dragging the handle up grows it.
  function startTermDrag(e: { clientY: number; preventDefault: () => void }) {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = termHeight;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(
        90,
        Math.min(Math.round(window.innerHeight * 0.85), startHeight + (startY - ev.clientY))
      );
      setTermHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // One request at a time, in order. Separate requests could overtake each
  // other and jumble what a fast typist wrote.
  async function sendTerminalInput() {
    if (termSendingRef.current) return;
    termSendingRef.current = true;
    try {
      while (termInputRef.current) {
        const sessionId = termSessionRef.current;
        const data = termInputRef.current;
        termInputRef.current = "";
        if (!sessionId) break;
        await fetch("/api/terminal/stdin", {
          method: "POST",
          headers: await terminalHeaders(),
          body: JSON.stringify({ sessionId, data }),
        }).catch(() => { /* the poll reports a lost session */ });
      }
    } finally {
      termSendingRef.current = false;
    }
  }

  // Copy terminal text to the clipboard. On touch devices there is no
  // Ctrl+C / right-click, so this button is the reliable copy path. Copies the
  // current selection when one exists, otherwise the whole transcript.
  async function copyTerminalOutput() {
    const x = xtermRef.current;
    if (!x?.term) return;
    let text = x.term.getSelection();
    if (!text) {
      x.term.selectAll();
      text = x.term.getSelection();
      x.term.clearSelection();
    }
    if (!text) {
      setCompileNotice("Terminal is empty — nothing to copy.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCompileNotice("Terminal output copied to clipboard.");
    } catch {
      setCompileNotice("Couldn't access the clipboard — long-press to select and copy.");
    }
  }

  // Re-fit the terminal to the panel whenever it is resized by dragging.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (xtermRef.current) {
        try { xtermRef.current.onResize(); } catch { /* ignore */ }
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [termHeight]);

  // Initialise the xterm.js terminal (and start the shell session) when the
  // panel opens. xterm renders the prompt, echoes input, and keeps the cursor
  // inline exactly like a real terminal.
  useEffect(() => {
    if (!terminalOpen) return;
    let disposed = false;
    (async () => {
      void ensureTerminalSession();
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      // The terminal measures its letters once, so the font has to be there.
      await document.fonts?.load('13px "JetBrains Mono"').catch(() => []);
      if (disposed || !termContainerRef.current || xtermRef.current) return;
      const term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        lineHeight: 1.25,
        fontFamily: '"JetBrains Mono", ui-monospace, Menlo, monospace',
        scrollback: 5000,
        theme: {
          background: "#0f1830", foreground: "#e9edf7", cursor: "#f0a391", selectionBackground: "#33497f",
          red: "#ff8f85", green: "#7fdcae", yellow: "#f3c98b", blue: "#8cc8ff", magenta: "#d3b5ff", cyan: "#7fdde8",
          brightRed: "#ff8f85", brightGreen: "#7fdcae", brightYellow: "#ffd584", brightBlue: "#8cc8ff", brightMagenta: "#d3b5ff", brightCyan: "#7fdde8", brightBlack: "#94a2c4",
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(termContainerRef.current);
      fit.fit();
      term.onData((data: string) => {
        termInputRef.current += data;
        void sendTerminalInput();
      });
      const onResize = () => { try { fit.fit(); } catch { /* ignore */ } };
      window.addEventListener("resize", onResize);
      xtermRef.current = { term, fit, onResize };
      if (termWantsFocusRef.current) term.focus();
    })();
    return () => {
      disposed = true;
      const x = xtermRef.current;
      if (x) {
        window.removeEventListener("resize", x.onResize);
        try { x.term.dispose(); } catch { /* ignore */ }
        xtermRef.current = null;
      }
    };
  }, [terminalOpen]);

  // Kill any live terminal session if the studio unmounts.
  useEffect(() => {
    return () => {
      const id = termSessionRef.current;
      if (id) {
        void terminalHeaders().then((headers) => fetch("/api/terminal/kill", {
          method: "POST",
          headers,
          body: JSON.stringify({ sessionId: id }),
        })).catch(() => {});
      }
    };
  }, []);
  const [compiledPdfFileName, setCompiledPdfFileName] = useState("compiled-main.pdf");
  const [compileMainLog, setCompileMainLog] = useState("");
  const [compileMainLogFileName, setCompileMainLogFileName] = useState("main.log");
  const [accountSyncUnavailable, setAccountSyncUnavailable] = useState(false);
  const [aiFixBusy, setAiFixBusy] = useState(false);
  const [aiFixError, setAiFixError] = useState("");
  const [aiFixSummary, setAiFixSummary] = useState("");
  const [aiFixSuggestions, setAiFixSuggestions] = useState<AiFixSuggestion[]>([]);
  const [lastCompileAt, setLastCompileAt] = useState<string>(initialState.lastCompileAt);
  const [leftPaneWidth, setLeftPaneWidth] = useState(220);
  const [rightPaneWidth, setRightPaneWidth] = useState(() =>
    typeof window !== "undefined" && window.innerWidth >= 1200 ? Math.round(window.innerWidth * 0.34) : 300
  );
  const [leftPaneCollapsed, setLeftPaneCollapsed] = useState(false);
  const [rightPaneCollapsed, setRightPaneCollapsed] = useState(false);
  const [projectSwitcherOpen, setProjectSwitcherOpen] = useState(false);
  const projectSwitcherRef = useRef<HTMLDivElement | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  // A phone, held upright or sideways. Tablets keep the larger layout.
  const [isPhone, setIsPhone] = useState(false);
  const [isTouch, setIsTouch] = useState(false);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const [phoneOutput, setPhoneOutput] = useState(false);
  const [typing, setTyping] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<"updated" | "name">("updated");
  const [openTabs, setOpenTabs] = useState<string[]>([]);

  // Study-group memberships (students add themselves; groups are static config).
  const [groups, setGroups] = useState<{ id: string; name: string; schedule: string; capacity: number; sessionCount: number; testCount: number; examCount: number; members: number; joined: boolean }[]>([]);
  const [groupsIsAdmin, setGroupsIsAdmin] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [groupsIsAssistant, setGroupsIsAssistant] = useState(false);
  const [assessGroupOpen, setAssessGroupOpen] = useState<string | null>(null);
  const [assessData, setAssessData] = useState<MarkSheetData | null>(null);
  const [assessNotice, setAssessNotice] = useState("");
  const [scoresGroupOpen, setScoresGroupOpen] = useState<string | null>(null);
  const [scoresData, setScoresData] = useState<{
    practicals: { id: number; title: string; maxMarks: number; score: number | null }[];
    tests: { id: number; title: string; maxMarks: number; score: number | null }[];
    test3Capped: number | null;
    exams: { id: number; title: string; maxMarks: number; score: number | null }[];
    ca: number | null;
  } | null>(null);
  const [scoresNotice, setScoresNotice] = useState("");
  const [buttonVisibility, setButtonVisibility] = useState<Record<string, boolean> | null>(null);
  const [groupsBusy, setGroupsBusy] = useState<string | null>(null);
  const [groupsError, setGroupsError] = useState("");
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [joinGroupOpen, setJoinGroupOpen] = useState<string | null>(null);
  const [switchFromGroup, setSwitchFromGroup] = useState<string | null>(null);
  const [switchBusy, setSwitchBusy] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState("");
  const [joinName, setJoinName] = useState("");
  const [joinSurname, setJoinSurname] = useState("");
  const [joinProgramme, setJoinProgramme] = useState("");
  const [joinStudentId, setJoinStudentId] = useState("");
  const [joinError, setJoinError] = useState("");
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [editGroupOpen, setEditGroupOpen] = useState<string | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editSchedule, setEditSchedule] = useState("");
  const [editCapacity, setEditCapacity] = useState("50");
  const [editSessionCount, setEditSessionCount] = useState("4");
  const [editTestCount, setEditTestCount] = useState("1");
  const [editExamCount, setEditExamCount] = useState("1");
  const [editError, setEditError] = useState("");
  const [editStudent, setEditStudent] = useState<{ groupId: string; userId: string } | null>(null);
  const [editStudentName, setEditStudentName] = useState("");
  const [editStudentSurname, setEditStudentSurname] = useState("");
  const [editStudentId, setEditStudentId] = useState("");
  const [editStudentProgramme, setEditStudentProgramme] = useState("");
  const [editStudentError, setEditStudentError] = useState("");
  const [editStudentBusy, setEditStudentBusy] = useState(false);
  const [deleteStudent, setDeleteStudent] = useState<{ groupId: string; userId: string; name: string; surname: string; studentId: string } | null>(null);
  const [deleteStudentBusy, setDeleteStudentBusy] = useState(false);
  const [deleteStudentError, setDeleteStudentError] = useState("");

  // Auto-collapse the file tree and preview on narrow screens so the editor is
  // the single full-width focus. The CSS breakpoint (max-width: 1024px) turns
  // both panes into slide-in overlays, so this keeps them tucked away by
  // default on phones and tablets.
  useEffect(() => {
    const check = () => {
      setIsMobile(window.innerWidth < 1024);
      setIsTouch(window.matchMedia("(pointer: coarse)").matches);
      setIsPhone(window.innerWidth <= 640 || (window.innerWidth <= 950 && window.matchMedia("(pointer: coarse) and (max-height: 500px)").matches));
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    if (isMobile) {
      setLeftPaneCollapsed(true);
      setRightPaneCollapsed(true);
    }
  }, [isMobile]);

  // Close the project switcher when clicking outside it.
  useEffect(() => {
    if (!projectSwitcherOpen) return;
    const onDown = (e: MouseEvent) => {
      if (projectSwitcherRef.current && !projectSwitcherRef.current.contains(e.target as Node)) {
        setProjectSwitcherOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [projectSwitcherOpen]);
  const [activeResizer, setActiveResizer] = useState<"left" | "right" | null>(null);
  const [collapsedOutlineSections, setCollapsedOutlineSections] = useState<Record<string, boolean>>({});
  const [findPanelOpen, setFindPanelOpen] = useState(false);
  const [replacePanelOpen, setReplacePanelOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findUseRegex, setFindUseRegex] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [previewErrorLogs, setPreviewErrorLogs] = useState<string[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [treeContextMenu, setTreeContextMenu] = useState<TreeContextMenuState | null>(null);
  const [imagePreview, setImagePreview] = useState<{ name: string; dataUrl: string } | null>(null);
  const [treeContextActiveIndex, setTreeContextActiveIndex] = useState(0);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"saved" | "unsaved" | "saving">("saved");
  const [codeRunBusy, setCodeRunBusy] = useState(false);
  const [autoSaveTimestamp, setAutoSaveTimestamp] = useState<string | null>(null);

  // ── AI writing / citation / history state ─────
  const [aiWritingBusy, setAiWritingBusy] = useState(false);
  const [citationBusy, setCitationBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [diffRevision, setDiffRevision] = useState<StoredRevision | null>(null);
  const [aiReviewBusy, setAiReviewBusy] = useState(false);
  const [aiReviewResult, setAiReviewResult] = useState<{
    summary: string;
    strengths: string[];
    weaknesses: string[];
    suggestions: string[];
    score: number;
  } | null>(null);
  const [figureBusy, setFigureBusy] = useState(false);
  const [figureUrl, setFigureUrl] = useState("");
  const [figureName, setFigureName] = useState("");
  const [figureBase64, setFigureBase64] = useState("");
  const [currentAccessLevel, setCurrentAccessLevel] = useState<"read" | "write" | "admin">("write");

  // ── Collaboration presence ─────
  const [collabCursors, setCollabCursors] = useState<
    { userId: string; name: string; color: string; cursorPos: number; filePath: string }[]
  >([]);

  // ── Command palette / outline / journal target ─────
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [targetJournal, setTargetJournal] = useState("");

  // (terminal removed)

  // Typing that has not been saved yet, and the project as it was opened.
  const unsavedRef = useRef<{ projectId: string; files: Record<string, string> }>({ projectId: "", files: {} });
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedRef = useRef<{ projectId: string; updatedAt: string; files: Record<string, string> }>({ projectId: "", updatedAt: "", files: {} });
  const menuHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [equationTooltip, setEquationTooltip] = useState<{ top: number; left: number; latex: string } | null>(null);
  const [equationHtml, setEquationHtml] = useState<string>("");
  const [wordCount, setWordCount] = useState<{ words: number; chars: number; abstractWords: number }>({ words: 0, chars: 0, abstractWords: 0 });
  // The account's list of projects. The files of a project come when it opens.
  const [projectList, setProjectList] = useState<"loading" | "ready" | "failed">("loading");
  const [listAttempt, setListAttempt] = useState(0);
  const deletedProjectsRef = useRef(new Set<string>());
  const [openingProjectId, setOpeningProjectId] = useState("");
  const openingRef = useRef<{ id: string; done: Promise<SavedProjectData | null> } | null>(null);
  const [synctexRecords, setSynctexRecords] = useState<SynctexRecord[]>([]);
  const [synctexNotice, setSynctexNotice] = useState("");
  const [pdfHighlight, setPdfHighlight] = useState<PdfHighlight>(null);
  const [pdfAnchor, setPdfAnchor] = useState<{ page: number; x: number; y: number } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [spellcheckEnabled, setSpellcheckEnabled] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState<number | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [compileFailedPrompt, setCompileFailedPrompt] = useState(false);
  const [openMenu, setOpenMenu] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const menubarRef = useRef<HTMLDivElement | null>(null);

  // Open a menubar dropdown. On mobile the dropdown is a full-width fixed
  // sheet, so measure the menubar's bottom edge for its top offset.
  function openMenuWithSheet(key: string) {
    const next = openMenu === key ? "" : key;
    if (next && menubarRef.current) {
      const bottom = Math.round(menubarRef.current.getBoundingClientRect().bottom);
      document.documentElement.style.setProperty("--studio-menu-sheet-top", `${bottom}px`);
    }
    setOpenMenu(next);
  }

  async function submitFeedback(kind: "general" | "compile-failed", opts?: { rating?: number | null; reason?: string; message?: string }) {
    setFeedbackSending(true);
    try {
      await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          rating: opts?.rating ?? null,
          reason: opts?.reason,
          message: opts?.message,
          path: activeProjectId ? "/research-studio" : undefined,
        }),
      });
      setFeedbackSent(true);
      setFeedbackOpen(false);
      setCompileFailedPrompt(false);
      setFeedbackRating(null);
      setFeedbackMessage("");
    } catch {
      /* best-effort */
    } finally {
      setFeedbackSending(false);
    }
  }

  // Close menu dropdown on outside click
  useEffect(() => {
    if (!openMenu) return;
    const handler = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".studio-menu-group")) setOpenMenu("");
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [openMenu]);

  // Close the mobile menu on outside tap.
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest(".studio-menubar") && !t.closest(".studio-mobile-menu-btn")) setMobileMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [mobileMenuOpen]);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const equationHoverRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wordCountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const folderUploadRef = useRef<HTMLInputElement | null>(null);
  const folderUploadTargetRef = useRef<string>("");
  const loadProjectEpochRef = useRef(0);
  const panesRef = useRef<HTMLElement | null>(null);
  const editorRef = useRef<StudioEditorAdapter | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const treeContextMenuRef = useRef<HTMLDivElement | null>(null);

  const isSignedIn = authLoaded && Boolean(userId);
  const usesAccountStorage = isSignedIn && !accountSyncUnavailable;
  const fetchingList = !authLoaded || (isSignedIn && projectList === "loading");

  const editableFiles = useMemo(
    () => projectEntries.filter((entry) => entry.kind === "file"),
    [projectEntries]
  );

  const activeEntry = useMemo(
    () => editableFiles.find((entry) => entry.path === selectedPath) ?? editableFiles[0] ?? null,
    [editableFiles, selectedPath]
  );

  const isCodeMode = editorMode === "python" || editorMode === "cpp";
  const activeSource = activeEntry?.content ?? "";
  const [cursorPos, setCursorPos] = useState(0);
  const pendingLineRef = useRef<{ path: string; line: number } | null>(null);
  const [lineJump, setLineJump] = useState(0);
  const beforeCursor = activeSource.slice(0, cursorPos);
  const cursorLine = beforeCursor.split("\n").length;
  const cursorColumn = beforeCursor.length - beforeCursor.lastIndexOf("\n");

  // Close the terminal when leaving code mode — LaTeX only renders a PDF.
  useEffect(() => {
    if (!isCodeMode && terminalOpen) {
      stopTerminalSession();
      setTerminalOpen(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCodeMode]);


  const preview = useMemo(() => buildPreview(activeSource), [activeSource]);
  const projectTree = useMemo(() => buildProjectTree(projectEntries), [projectEntries]);
  const citationKeys = useMemo(() => scanCitationKeys(projectEntries), [projectEntries]);
  const labelItems = useMemo(() => scanLabels(projectEntries), [projectEntries]);
  const figurePaths = useMemo(() => scanFigureFiles(projectEntries), [projectEntries]);
  const completionContext = useMemo(
    () => ({
      bibKeys: citationKeys.map((c) => c.key),
      bibDetails: Object.fromEntries(citationKeys.map((c) => [c.key, [c.author, c.year, c.title].filter(Boolean).join(", ")])),
      labels: labelItems.map((l) => l.name),
      figures: figurePaths,
      results: resultNames(projectEntries),
    }),
    [citationKeys, labelItems, figurePaths, projectEntries]
  );
  const autoExpandedFolders = useMemo(
    () => buildActiveAncestorExpansion(activeEntry?.path ?? "", projectEntries),
    [activeEntry?.path, projectEntries]
  );
  const treeContextItems = useMemo(
    () => (treeContextMenu ? getTreeContextMenuItems(treeContextMenu) : []),
    [treeContextMenu]
  );
  const boundedTreeContextActiveIndex = treeContextItems.length
    ? Math.min(treeContextActiveIndex, treeContextItems.length - 1)
    : 0;

  const findRegex = useMemo(() => {
    if (!findQuery) return null;
    const source = findUseRegex ? findQuery : findQuery.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wrapped = findWholeWord ? `\\b(?:${source})\\b` : source;
    const flags = findCaseSensitive ? "g" : "gi";
    try {
      return new RegExp(wrapped, flags);
    } catch {
      return null;
    }
  }, [findQuery, findUseRegex, findWholeWord, findCaseSensitive]);

  const findRegexError = useMemo(() => {
    if (!findUseRegex || !findQuery) return "";
    try {
      const wrapped = findWholeWord ? `\\b(?:${findQuery})\\b` : findQuery;
      // Validate only.
      void new RegExp(wrapped, findCaseSensitive ? "g" : "gi");
      return "";
    } catch {
      return "Invalid regular expression.";
    }
  }, [findUseRegex, findQuery, findWholeWord, findCaseSensitive]);

  const findMatches = useMemo(() => {
    if (!findQuery || !findRegex) return [] as Array<{ filePath: string; start: number; end: number }>;
    const matches: Array<{ filePath: string; start: number; end: number }> = [];
    for (const entry of projectEntries) {
      if (entry.kind !== "file" || isImagePath(entry.path)) continue;
      findRegex.lastIndex = 0;
      let result = findRegex.exec(entry.content);
      while (result) {
        const start = result.index;
        const end = start + result[0].length;
        matches.push({ filePath: entry.path, start, end });
        result = findRegex.exec(entry.content);
      }
    }
    return matches;
  }, [projectEntries, findQuery, findRegex]);

  const matchLines = useMemo(() => {
    if (!findMatches.length) return [] as Array<{ filePath: string; count: number; firstMatchIndex: number }>;
    const byFile = new Map<string, { count: number; firstMatchIndex: number }>();
    findMatches.forEach((match, index) => {
      const current = byFile.get(match.filePath);
      if (!current) {
        byFile.set(match.filePath, { count: 1, firstMatchIndex: index });
      } else {
        current.count += 1;
      }
    });
    return Array.from(byFile.entries()).map(([filePath, detail]) => ({
      filePath,
      count: detail.count,
      firstMatchIndex: detail.firstMatchIndex,
    }));
  }, [findMatches]);

  const currentFileFindRanges = useMemo(() => {
    if (!findQuery || !selectedPath) return [] as EditorFindRange[];
    return findMatches
      .filter((m) => m.filePath === selectedPath)
      .map((m) => ({ from: m.start, to: m.end }));
  }, [findMatches, selectedPath, findQuery]);

  useEffect(() => {
    if (!findPanelOpen) return;
    window.requestAnimationFrame(() => findInputRef.current?.focus());
  }, [findPanelOpen]);

  // Word count debounce
  useEffect(() => {
    if (wordCountTimerRef.current) clearTimeout(wordCountTimerRef.current);
    wordCountTimerRef.current = setTimeout(() => {
      const absContent = parseAbstractContent(activeSource);
      setWordCount({
        words: countWords(activeSource),
        chars: activeSource.length,
        abstractWords: countWords(absContent),
      });
    }, 300);
    return () => {
      if (wordCountTimerRef.current) clearTimeout(wordCountTimerRef.current);
    };
  }, [activeSource]);

  // Readability metrics (Flesch reading ease, grade level, passive voice)
  const readability = useMemo(() => {
    const text = activeSource;
    if (!text.trim()) return { readingEase: 0, gradeLevel: "—", passiveCount: 0, sentenceCount: 0, avgSentenceWords: 0 };
    const sentences = text.split(/[.!?]+\s+/).map((s) => s.trim()).filter((s) => s.length > 0);
    const wordCountTotal = countWords(text);
    const syllableCount = text.split(/\s+/).reduce((sum, word) => {
      const w = word.replace(/[^a-zA-Z]/g, "").toLowerCase();
      if (!w) return sum;
      const groups = w.match(/[aeiouy]+/g);
      let count = groups ? groups.length : 0;
      if (w.endsWith("e")) count -= 1;
      if (count < 1) count = 1;
      return sum + count;
    }, 0);
    const readingEase = wordCountTotal && sentences.length
      ? 206.835 - 1.015 * (wordCountTotal / sentences.length) - 84.6 * (syllableCount / wordCountTotal)
      : 0;
    const gradeLevel = readingEase > 90 ? "5th" : readingEase > 80 ? "6th" : readingEase > 70 ? "7th" : readingEase > 60 ? "8-9th" : readingEase > 50 ? "10-12th" : readingEase > 30 ? "College" : "Graduate";
    const passiveCount = (text.match(/\b(?:is|are|was|were|be|been|being)\s+(\w+ed)\b/g) || []).length;
    return {
      readingEase: Math.max(0, Math.round(readingEase)),
      gradeLevel,
      passiveCount,
      sentenceCount: sentences.length,
      avgSentenceWords: sentences.length ? Math.round(wordCountTotal / sentences.length) : 0,
    };
  }, [activeSource]);

  // Collaboration presence: broadcast my cursor and fetch collaborators' cursors.
  useEffect(() => {
    if (!activeProjectId || !userId) return;

    const color = userId
      ? `hsl(${(hashString(userId) * 137) % 360}, 70%, 60%)`
      : "hsl(0, 0%, 70%)";
    const name = userId
      ? clerkUser?.fullName || clerkUser?.firstName || "Collaborator"
      : "anonymous";
    let cancelled = false;

    async function pulse() {
      if (cancelled) return;
      const pos = editorRef.current?.selectionStart ?? 0;
      try {
        const res = await fetch("/api/collab-presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: activeProjectId, name, color, cursorPos: pos, filePath: activePathRef.current }),
        });
        if (!res.ok) return;
        const getRes = await fetch(`/api/collab-presence?projectId=${encodeURIComponent(activeProjectId)}`);
        if (getRes.ok) {
          const data = (await getRes.json()) as { cursors?: { userId: string; name: string; color: string; cursorPos: number; filePath: string }[] };
          setCollabCursors(data.cursors || []);
        }
      } catch {
        // presence is best-effort
      }
    }

    void pulse();
    const interval = setInterval(pulse, 1500);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [userId, activeProjectId, clerkUser?.fullName, clerkUser?.firstName]);

  // Collaborative document sync (polling-based optimistic concurrency).
  // For each file: the last version both sides agreed on, so edits made by two
  // people at the same time are combined instead of one replacing the other.
  const activePathRef = useRef("");
  const syncedDocsRef = useRef<Record<string, { revision: number; text: string }>>({});
  const collabPostTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [collabKick, setCollabKick] = useState(0);
  const activePath = activeEntry?.path ?? "";
  activePathRef.current = activePath;

  const applyRemoteDoc = useEffectEvent((path: string, remote: { content: string; revision: number; updatedAt?: string }) => {
    const key = `${activeProjectId}:${path}`;
    const local = projectEntries.find((e) => e.path === path && e.kind === "file")?.content;
    if (local === undefined) return;
    const synced = syncedDocsRef.current[key];
    const opened = openedRef.current.projectId === activeProjectId ? openedRef.current : null;
    const base = synced?.text ?? opened?.files[path] ?? local;
    // The project was saved after the shared copy, so the shared copy is old.
    const outdated = !synced && opened && remote.updatedAt && Date.parse(remote.updatedAt) <= Date.parse(opened.updatedAt);
    syncedDocsRef.current[key] = { revision: remote.revision, text: remote.content };
    const view = editorViewRef.current;
    if (view && path === activePath) {
      // Straight into the editor, outside my undo history: undo must never
      // take away what somebody else wrote.
      const now = view.state.doc.toString();
      const next = outdated ? now : mergeText(base, now, remote.content);
      if (next !== now) view.dispatch({ changes: textChange(now, next), annotations: Transaction.addToHistory.of(false) });
      else if (next !== remote.content) setCollabKick((n) => n + 1);
      return;
    }
    const merged = outdated ? local : mergeText(base, local, remote.content);
    if (merged !== local) setFileContent(path, (now) => (now === local ? merged : mergeText(base, now, remote.content)));
    else if (merged !== remote.content) setCollabKick((n) => n + 1);
  });

  useEffect(() => {
    if (!activeProjectId || !userId || !activePath || currentAccessLevel === "read") return;
    if (isBinaryAssetPath(activePath)) return;
    const synced = syncedDocsRef.current[`${activeProjectId}:${activePath}`];
    if (synced?.text === activeSource) return;
    if (collabPostTimerRef.current) clearTimeout(collabPostTimerRef.current);
    collabPostTimerRef.current = setTimeout(async () => {
      collabPostTimerRef.current = null;
      try {
        const res = await fetch("/api/collab-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: activeProjectId, filePath: activePath, content: activeSource, baseRevision: synced?.revision ?? 0 }),
        });
        const data = (await res.json()) as { content?: string; revision?: number; conflict?: boolean; updatedAt?: string };
        if (!data.revision || typeof data.content !== "string") return;
        if (data.conflict) applyRemoteDoc(activePath, { content: data.content, revision: data.revision, updatedAt: data.updatedAt });
        else syncedDocsRef.current[`${activeProjectId}:${activePath}`] = { revision: data.revision, text: data.content };
      } catch {
        // sync is best-effort
      }
    }, 1500);
    return () => {
      if (collabPostTimerRef.current) clearTimeout(collabPostTimerRef.current);
      collabPostTimerRef.current = null;
    };
  }, [activeSource, userId, activeProjectId, activePath, currentAccessLevel, collabKick]);

  useEffect(() => {
    if (!activeProjectId || !userId || !activePath) return;

    const pullRemote = async () => {
      if (collabPostTimerRef.current) return;
      try {
        const res = await fetch(`/api/collab-sync?projectId=${encodeURIComponent(activeProjectId)}&filePath=${encodeURIComponent(activePath)}`);
        const data = (await res.json()) as { content?: string | null; revision?: number; updatedAt?: string };
        const localRev = syncedDocsRef.current[`${activeProjectId}:${activePath}`]?.revision ?? 0;
        if (data.revision && data.revision > localRev && typeof data.content === "string") {
          applyRemoteDoc(activePath, { content: data.content, revision: data.revision, updatedAt: data.updatedAt });
        }
      } catch {
        // sync is best-effort
      }
    };

    // Real-time push via Server-Sent Events (instant updates)
    let es: EventSource | null = null;
    try {
      es = new EventSource(`/api/collab-stream?projectId=${encodeURIComponent(activeProjectId)}`);
      es.onmessage = () => {
        void pullRemote();
      };
    } catch {
      es = null;
    }

    // Polling fallback (resilience if SSE is blocked)
    const interval = setInterval(() => {
      void pullRemote();
    }, 5000);

    // Sync the newly-selected file's revision right away so a stale base
    // revision can never trigger a conflict that overwrites local edits.
    void pullRemote();

    return () => {
      clearInterval(interval);
      es?.close();
    };
  }, [userId, activeProjectId, activePath]);

  // Document outline: extract LaTeX section headings for the structure sidebar.
  const documentOutline = useMemo(() => {
    if (isCodeMode) return [];
    const lines = activeSource.split("\n");
    const outline: { level: number; title: string; line: number }[] = [];
    const regex = /\\(section|subsection|subsubsection)\*?\{([^}]*)\}/;
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(regex);
      if (m) {
        outline.push({
          level: m[1] === "section" ? 1 : m[1] === "subsection" ? 2 : 3,
          title: m[2].trim() || "(untitled)",
          line: i,
        });
      }
    }
    return outline;
  }, [activeSource, isCodeMode]);

  // On phones and tablets the page has to fit above the on-screen keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!(isPhone || isTouch) || workspaceScreen !== "editor" || !viewport) return;
    let width = viewport.width;
    let tallest = viewport.height;
    const fit = () => {
      if (viewport.scale > 1.05) return; // Zoomed in by hand: leave it alone.
      if (viewport.width !== width) {
        width = viewport.width;
        tallest = viewport.height;
      }
      tallest = Math.max(tallest, viewport.height);
      setKeyboardUp(viewport.height < tallest * 0.8);
      document.documentElement.style.setProperty("--app-height", `${Math.round(viewport.height)}px`);
      window.scrollTo(0, 0);
      requestAnimationFrame(() => xtermRef.current?.onResize());
    };
    fit();
    viewport.addEventListener("resize", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      document.documentElement.style.removeProperty("--app-height");
    };
  }, [isPhone, isTouch, workspaceScreen, phoneOutput]);
  // A tablet with a real keyboard doesn't need the extra keys.
  const showTouchKeys = typing && (isPhone || (isTouch && keyboardUp));

  const phoneTab = mobileMenuOpen ? "menu" : !leftPaneCollapsed ? "files" : (isCodeMode ? phoneOutput : !rightPaneCollapsed) ? "output" : "code";
  function showOnPhone(tab: "files" | "code" | "output" | "menu") {
    (document.activeElement as HTMLElement | null)?.blur();
    setMobileMenuOpen(tab === "menu");
    setLeftPaneCollapsed(tab !== "files");
    if (isCodeMode) {
      setPhoneOutput(tab === "output");
      if (tab === "output") setTerminalOpen(true);
    } else {
      setRightPaneCollapsed(tab !== "output");
    }
  }

  const activeProblems = useMemo(
    () => problems.filter((p) => p.path === activePath || (!p.path && p.line)),
    [problems, activePath]
  );
  useEffect(() => {
    setProblems([]);
    runOutputRef.current = null;
  }, [activeProjectId]);

  // Go to a line, opening its file first when needed (1 is the first line).
  function goToLine(path: string, line: number) {
    if (path !== activePath) {
      setSelectedPath(path);
      setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    }
    pendingLineRef.current = { path, line };
    setLineJump((n) => n + 1);
  }
  useEffect(() => {
    const target = pendingLineRef.current;
    const view = editorViewRef.current;
    if (!target || !view || target.path !== activePath) return;
    pendingLineRef.current = null;
    const line = view.state.doc.line(Math.min(Math.max(1, target.line), view.state.doc.lines));
    const at = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
    view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    view.focus();
  }, [lineJump, activePath]);

  function switchUiTheme() {
    const next = uiTheme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.documentElement.style.colorScheme = next;
    try { localStorage.setItem("wiserfiles-theme", next); } catch {}
    setUiTheme(next);
  }

  function openProblem(problem: Problem) {
    const path = problem.path && projectEntries.some((e) => e.path === problem.path) ? problem.path : activePath;
    if (isPhone) showOnPhone("code");
    if (problem.line) goToLine(path, problem.line);
  }

  function jumpToLine(lineNumber: number) {
    goToLine(activePath, lineNumber + 1);
  }

  // Global Ctrl+K to open the command palette
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
        setPaletteQuery("");
        setPaletteIndex(0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Global Ctrl/Cmd+Shift+E to toggle the file tree
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        setLeftPaneCollapsed((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Auto-save debounce
  const triggerAutoSave = useCallback(() => {
    // Never auto-save when there is no active project yet
    if (!activeProjectId || !projectName.trim()) return;
    setAutoSaveStatus("unsaved");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void (async () => {
        try {
          const snapshot = buildCurrentProjectSnapshot();
          persistProjectSnapshot(snapshot);
          if (userId && !accountSyncUnavailable) {
            await upsertProjectSnapshotToServer(snapshot);
          }
          clearSavedDrafts(snapshot);
          setAutoSaveTimestamp(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
          setAutoSaveStatus("saved");
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not sync this project.";
          if (isAccountSyncUnavailableMessage(message)) {
            setAccountSyncUnavailable(true);
          } else {
            setCompileNotice(`Save failed: ${message}`);
          }
          setAutoSaveStatus("unsaved");
        }
      })();
    }, 2000);
  }, [projectEntries, activeProjectId, projectName, selectedPath, lastCompileAt, coverDataUrl, userId, accountSyncUnavailable]);

  useEffect(() => {
    triggerAutoSave();
  }, [triggerAutoSave]);

  // Leaving the page before the next save must not lose the latest typing.
  const keepDraft = useEffectEvent(() => {
    if (draftTimerRef.current) flushDraft();
  });
  useEffect(() => {
    const onHide = () => keepDraft();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  useEffect(() => {
    if (!findPanelOpen && !replacePanelOpen) return;

    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setFindPanelOpen(false);
      setReplacePanelOpen(false);
    };

    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [findPanelOpen, replacePanelOpen]);

  const boundedActiveMatchIndex = findMatches.length
    ? Math.min(activeMatchIndex, findMatches.length - 1)
    : 0;

  const showMatchGutter = findPanelOpen && Boolean(findQuery.trim());

  useEffect(() => {
    if (!treeContextMenu) return;
    window.requestAnimationFrame(() => treeContextMenuRef.current?.focus());

    const close = () => setTreeContextMenu(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };

    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [treeContextMenu]);

  function appendPreviewError(message: string) {
    const stamped = `[${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}] ${message}`;
    setPreviewErrorLogs((current) => [stamped, ...current].slice(0, 8));
  }

  function isAccountSyncUnavailableMessage(message: string) {
    const normalized = message.toLowerCase();
    return (
      normalized.includes("database_url is not configured") ||
      normalized.includes("account sync storage is not available")
    );
  }

  function handleEditorChange(nextText: string) {
    updateActiveFile(nextText);
  }

  function handleEditorCursorChange(cursor: number) {
    setCursorPos(cursor);
  }

  function navigateToSynctexRecord(record: SynctexRecord) {
    const targetFile = record.file.replace(/^\.\//, "");
    const fileEntry = projectEntries.find(
      (e) => e.kind === "file" && (e.path === targetFile || e.path.endsWith("/" + targetFile.split("/").pop() || ""))
    );
    if (!fileEntry) {
      setSynctexNotice(`File ${targetFile} not found in project.`);
      return;
    }
    setSynctexNotice(`Navigated to ${targetFile} line ${record.line}`);
    goToLine(fileEntry.path, record.line);
  }

  // Forward sync: double-click in the PDF -> nearest source line.
  function handlePdfDoubleClick(page: number, xPt: number, yPt: number) {
    if (!synctexRecords.length) {
      setSynctexNotice("No SyncTeX data available. Recompile with synctex enabled.");
      return;
    }
    const h = xPt * 65536;
    const v = yPt * 65536;
    let best: SynctexRecord | null = null;
    let bestDist = Infinity;
    for (const r of synctexRecords) {
      if (r.page !== page) continue;
      const dx = r.x - h;
      const dy = r.y - v;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = r;
      }
    }
    if (best) navigateToSynctexRecord(best);
    else setSynctexNotice(`No source mapping for page ${page}.`);
  }

  // Inverse sync: current editor line -> PDF position.
  function syncToPdf() {
    if (!synctexRecords.length) {
      setSynctexNotice("No SyncTeX data available. Recompile with synctex enabled.");
      return;
    }
    const cursorPos = editorRef.current?.selectionStart ?? 0;
    const lines = activeSource.split("\n");
    let line = 1;
    let acc = 0;
    for (let i = 0; i < lines.length; i++) {
      if (cursorPos <= acc + lines[i].length) {
        line = i + 1;
        break;
      }
      acc += lines[i].length + 1;
    }
    const norm = selectedPath.replace(/^\.\//, "");
    const candidates = synctexRecords.filter((r) => {
      const rf = r.file.replace(/^\.\//, "");
      return rf === norm || norm.endsWith("/" + rf.split("/").pop() || "");
    });
    let best: SynctexRecord | null = null;
    let bestDiff = Infinity;
    for (const r of candidates) {
      const diff = Math.abs(r.line - line);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = r;
      }
    }
    if (best) {
      setPdfHighlight({ page: best.page, x: best.x / 65536, y: best.y / 65536 });
      setSynctexNotice(`Synced to page ${best.page}.`);
    } else {
      setSynctexNotice("No PDF position for this line.");
    }
  }

  // <- button: jump the editor to the PDF anchor (last-clicked point).
  function handlePdfClick(page: number, xPt: number, yPt: number) {
    setPdfAnchor({ page, x: xPt, y: yPt });
  }

  function jumpToPdfAnchor() {
    if (!pdfAnchor) {
      setSynctexNotice("Click a spot in the PDF first, then press the left arrow.");
      return;
    }
    if (!synctexRecords.length) {
      setSynctexNotice("No SyncTeX data available. Recompile with synctex enabled.");
      return;
    }
    const h = pdfAnchor.x * 65536;
    const v = pdfAnchor.y * 65536;
    let best: SynctexRecord | null = null;
    let bestDist = Infinity;
    for (const r of synctexRecords) {
      if (r.page !== pdfAnchor.page) continue;
      const dx = r.x - h;
      const dy = r.y - v;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = r;
      }
    }
    if (best) navigateToSynctexRecord(best);
    else setSynctexNotice(`No source mapping for page ${pdfAnchor.page}.`);
  }

  function onEditorMouseMove(event: MouseEvent) {
    if (equationHoverRef.current) {
      clearTimeout(equationHoverRef.current);
      equationHoverRef.current = null;
    }
    if (equationTooltip) {
      setEquationTooltip(null);
    }
    const cursorPos = editorRef.current?.selectionStart ?? 0;
    equationHoverRef.current = setTimeout(() => {
      const eq = findEquationAtPosition(activeSource, cursorPos);
      if (eq) {
        try {
          setEquationTooltip({
            top: event.clientY + 12,
            left: event.clientX + 12,
            latex: eq,
          });
        } catch {
          // KaTeX render failed, don't show tooltip
        }
      }
    }, 500);
  }

  // Render the hovered equation to HTML lazily (katex loads on first use).
  useEffect(() => {
    if (!equationTooltip) {
      setEquationHtml("");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const katex = (await import("katex")).default;
        const html = katex.renderToString(equationTooltip.latex, { displayMode: true, throwOnError: true });
        if (!cancelled) setEquationHtml(html);
      } catch {
        if (!cancelled) setEquationHtml('<span style="font-size:12px;color:#ef4444">Could not render equation</span>');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [equationTooltip]);

  function onEditorDragOver(event: DragEvent) {
    if (!event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function computeDropCursor(event: DragEvent): number {
    const view = editorViewRef.current;
    if (!view) return activeSource.length;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    return pos ?? activeSource.length;
  }

  function onEditorDrop(event: DragEvent) {
    if (!event.dataTransfer) return;

    const dropsImage = event.dataTransfer.types.includes("application/x-wiserfiles-image")
      || Array.from(event.dataTransfer.files).some((file) => file.type.startsWith("image/"));
    // Let the editor move ordinary text by itself.
    if (!dropsImage && !event.dataTransfer.files.length) return;
    event.preventDefault();
    if (isCodeMode) return;

    // Internal drop: image dragged from the file tree
    const internalPath = event.dataTransfer.getData("application/x-wiserfiles-image");
    if (internalPath) {
      const cursor = computeDropCursor(event);
      const safeName = (internalPath.split("/").pop() || "image").replace(/[^a-zA-Z0-9._-]/g, "_");
      const snippet = `\\begin{figure}[htbp]
  \\centering
  \\includegraphics[width=0.8\\linewidth]{${internalPath}}
  \\caption{Figure caption}
  \\label{fig:${safeName.replace(/\.[^.]+$/, "")}}
\\end{figure}
`;
      const nextText = activeSource.slice(0, cursor) + snippet + activeSource.slice(cursor);
      applyEditorUpdate(nextText, cursor + snippet.length, cursor + snippet.length);
      setCompileNotice(`Inserted ${internalPath} as a figure at drop point.`);
      return;
    }

    const files = event.dataTransfer.files;
    if (!files || !files.length) return;

    const imageFile = files[0];
    if (!imageFile.type.startsWith("image/")) return;

    // Compute the drop position from mouse coordinates (not the stale cursor).
    const cursor = computeDropCursor(event);

    addFigure(imageFile, cursor);
  }

  // A screenshot or copied picture pasted into LaTeX becomes a figure.
  function onEditorPaste(event: ClipboardEvent) {
    if (isCodeMode || currentAccessLevel === "read" || !event.clipboardData) return;
    if (event.clipboardData.getData("text/plain")) return;
    const image = Array.from(event.clipboardData.files).find((file) => file.type.startsWith("image/"));
    if (!image) return;
    event.preventDefault();
    addFigure(image, editorRef.current?.selectionStart ?? activeSource.length);
  }

  function addFigure(image: File, cursor: number) {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = stripDataUrlPrefix(reader.result as string);
      const clean = image.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const ext = /\.(\w+)$/.exec(clean)?.[1] || image.type.split("/")[1] || "png";
      const stem = !clean || /^image\.\w+$/i.test(clean) ? "figure" : clean.replace(/\.[^.]+$/, "");
      const taken = (path: string) => projectEntries.some((e) => e.path === path);
      let figurePath = `figures/${stem}.${ext}`;
      for (let n = 2; taken(figurePath); n += 1) figurePath = `figures/${stem}-${n}.${ext}`;
      const label = figurePath.slice("figures/".length).replace(/\.[^.]+$/, "");

      const snippet = `\\begin{figure}[htbp]
  \\centering
  \\includegraphics[width=0.8\\linewidth]{${figurePath}}
  \\caption{Figure caption}
  \\label{fig:${label}}
\\end{figure}
`;
      const inserted = activeSource.slice(0, cursor) + snippet + activeSource.slice(cursor);
      const nextText = withPackages(inserted, ["graphicx"]);
      const end = cursor + snippet.length + (nextText.length - inserted.length);
      setProjectEntries((current) => [...current, { path: figurePath, kind: "file", content: base64 }]);
      applyEditorUpdate(nextText, end, end);
      setCompileNotice(`Picture saved as ${figurePath} and added to the text.`);
      if (userId && activeProjectId) {
        void uploadProjectAssets(activeProjectId, [{ path: figurePath, content: base64 }]).catch(() => { /* the next compile uploads it again */ });
      }
    };
    reader.readAsDataURL(image);
  }

  function isImagePath(path: string) {
    return /\.(png|jpg|jpeg|gif|bmp|webp|ico|svg)$/i.test(path);
  }

  /** Pictures open in a preview. Fonts and PDFs have no text to show. */
  function openFile(path: string) {
    if (isImagePath(path)) {
      previewImageEntry(path);
      return false;
    }
    if (isBinaryAssetPath(path)) {
      showToast(`${path.split("/").pop()} can be used in your paper, but not edited here`, "info");
      return false;
    }
    setSelectedPath(path);
    return true;
  }

  function imageMimeType(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase() || "png";
    const mime: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
    };
    return mime[ext] || "image/png";
  }

  function toDataUrl(content: string, path: string): string {
    if (content.startsWith("data:")) return content;
    return `data:${imageMimeType(path)};base64,${content}`;
  }

  function stripDataUrlPrefix(content: string): string {
    const commaIndex = content.indexOf(",");
    return commaIndex !== -1 && content.startsWith("data:") ? content.slice(commaIndex + 1) : content;
  }

  function previewImageEntry(path: string) {
    const entry = projectEntries.find((e) => e.path === path && e.kind === "file");
    if (!entry) return;
    setImagePreview({ name: path.split("/").pop() || path, dataUrl: toDataUrl(entry.content, path) });
  }

  function downloadImageEntry(path: string) {
    const entry = projectEntries.find((e) => e.path === path && e.kind === "file");
    if (!entry) return;
    const name = path.split("/").pop() || "image.png";
    const a = document.createElement("a");
    a.href = toDataUrl(entry.content, path);
    a.download = name;
    a.click();
  }

  function insertImageIntoDocument(path: string) {
    const snippet = `\\includegraphics[width=0.8\\linewidth]{${path}}`;
    const textarea = editorRef.current;
    const cursor = textarea?.selectionStart ?? activeSource.length;
    const nextText = activeSource.slice(0, cursor) + snippet + activeSource.slice(cursor);
    updateActiveFile(nextText);
    setCompileNotice(`Inserted \\includegraphics{${path}} at cursor.`);
  }

  function insertSnippetIntoDocument(snippet: string) {
    const textarea = editorRef.current;
    const cursor = textarea?.selectionStart ?? activeSource.length;
    const nextText = activeSource.slice(0, cursor) + snippet + activeSource.slice(cursor);
    updateActiveFile(nextText);
    setCompileNotice(`Inserted ${snippet} at cursor.`);
  }

  async function duplicateProjectEntry(path: string, kind: "file" | "folder") {
    const entry = projectEntries.find((e) => e.path === path);
    if (!entry) return;
    const isFolder = entry.kind === "folder";
    const source = isFolder ? `${path.replace(/\/+$/, "")}/` : path;
    const dot = isFolder ? -1 : source.lastIndexOf(".");
    const split = dot > source.lastIndexOf("/") + 1 ? dot : source.length - (isFolder ? 1 : 0);
    const taken = new Set(projectEntries.map((e) => e.path));
    let copyPath = "";
    for (let n = 1; !copyPath || taken.has(copyPath); n += 1) {
      copyPath = `${source.slice(0, split)}-copy${n > 1 ? n : ""}${source.slice(split)}`;
    }
    setProjectEntries((current) => [
      ...current,
      ...(isFolder
        ? current.filter((e) => e.path === path || e.path.startsWith(source)).map((e) => ({ ...e, path: e.path === path ? copyPath : copyPath + e.path.slice(source.length) }))
        : [{ ...entry, path: copyPath }]),
    ]);
    setAutoSaveStatus("unsaved");
    setCompileNotice(`Duplicated ${path}.`);
  }

  function openTreeContextMenu(
    event: React.MouseEvent,
    node: ProjectTreeNode,
    explicitFolder: ProjectEntry | undefined
  ) {
    event.preventDefault();
    event.stopPropagation();
    const menuWidth = 196;
    const menuHeight = 220;
    const x = clamp(event.clientX, 8, window.innerWidth - menuWidth);
    const y = clamp(event.clientY, 8, window.innerHeight - menuHeight);
    setTreeContextMenu({
      x,
      y,
      nodePath: node.path,
      nodeKind: node.kind,
      implicitFolder: Boolean(node.kind === "folder" && !explicitFolder),
    });
    setTreeContextActiveIndex(0);
  }

  function openRootContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const menuWidth = 196;
    const menuHeight = 220;
    const x = clamp(event.clientX, 8, window.innerWidth - menuWidth);
    const y = clamp(event.clientY, 8, window.innerHeight - menuHeight);
    // The editor / empty tree background has no node of its own, so its context
    // menu is the project ROOT folder: upload a file or create one at the top.
    setTreeContextMenu({
      x,
      y,
      nodePath: "",
      nodeKind: "folder",
      implicitFolder: true,
    });
    setTreeContextActiveIndex(0);
  }

  async function runTreeContextAction(action: TreeContextAction) {
    if (!treeContextMenu) return;

    const { nodeKind, nodePath } = treeContextMenu;

    // The file picker must be triggered synchronously while the click's user
    // activation is still valid — do NOT close the menu (unmounting the clicked
    // button) before calling .click().
    if (action === "upload-file" && nodeKind === "folder") {
      uploadFilesToFolder(nodePath);
      setTreeContextMenu(null);
      return;
    }

    setTreeContextMenu(null);

    if (action === "open") {
      if (nodeKind === "file") {
        openFile(nodePath);
      } else {
        toggleFolder(nodePath);
      }
      return;
    }

    if (action === "insert-image") {
      insertImageIntoDocument(nodePath);
      return;
    }

    if (action === "download-image") {
      downloadImageEntry(nodePath);
      return;
    }

    if (action === "insert-input") {
      insertSnippetIntoDocument(`\\input{${nodePath.replace(/\.tex$/i, "")}}`);
      return;
    }

    if (action === "insert-bibresource") {
      insertSnippetIntoDocument(`\\addbibresource{${nodePath}}`);
      return;
    }

    if (action === "duplicate") {
      await duplicateProjectEntry(nodePath, nodeKind);
      return;
    }

    if (action === "new-file" && nodeKind === "folder") {
      await addProjectEntryAt(nodePath, "file");
      return;
    }

    if (action === "new-folder" && nodeKind === "folder") {
      await addProjectEntryAt(nodePath, "folder");
      return;
    }

    if (action === "rename") {
      await renameProjectEntry(nodePath);
      return;
    }

    if (action === "delete") {
      await deleteProjectEntry(nodePath);
    }
  }

  function onTreeContextMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!treeContextItems.length) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setTreeContextActiveIndex((current) => (current + 1) % treeContextItems.length);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setTreeContextActiveIndex((current) => (current - 1 + treeContextItems.length) % treeContextItems.length);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      void runTreeContextAction(treeContextItems[boundedTreeContextActiveIndex]?.action || "open");
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      setTreeContextMenu(null);
    }
  }

  function toggleFolder(path: string) {
    setExpandedFolders((current) => ({
      ...current,
      [path]: !(current[path] ?? autoExpandedFolders[path] ?? false),
    }));
  }

  async function addProjectEntryAt(parentFolderPath = "", kind: "file" | "folder") {
    const fileExt = editorMode === "python" ? "py" : editorMode === "cpp" ? "cpp" : "tex";
    const value = await promptModal(
      kind === "folder" ? "New subfolder" : "New file",
      kind === "folder" ? "Folder name" : "File name",
      kind === "folder" ? "" : `new.${fileExt}`,
      "Create"
    );
    if (!value) return;

    const cleaned = value.trim().replace(/^\/+/, "");
    if (!cleaned) return;

    const normalized = `${parentFolderPath}${cleaned}${kind === "folder" ? "/" : ""}`;
    const exists = projectEntries.some((entry) => entry.path === normalized);
    if (exists) {
      setAddFileError("A file or folder with this path already exists.");
      return;
    }

    const folderSeeds = new Set<string>();
    const seedSource = kind === "folder" ? normalized : normalized.slice(0, Math.max(0, normalized.lastIndexOf("/") + 1));
    if (seedSource) {
      const parts = seedSource.split("/").filter(Boolean);
      let cursor = "";
      for (const part of parts) {
        cursor += `${part}/`;
        folderSeeds.add(cursor);
      }
    }

    const nextEntries: ProjectEntry[] = [];
    for (const folderPath of folderSeeds) {
      if (!projectEntries.some((entry) => entry.path === folderPath)) {
        nextEntries.push({ path: folderPath, kind: "folder", content: "" });
      }
    }

    nextEntries.push({
      path: normalized,
      kind,
      content: kind === "file" ? nextTemplateFor(normalized, editorMode) : "",
    });

    setProjectEntries((current) => [...current, ...nextEntries]);
    if (kind === "file") {
      setSelectedPath(normalized);
    }
    setExpandedFolders((current) => ({
      ...current,
      [parentFolderPath]: true,
    }));
    setAddFileError("");
  }

  useEffect(() => {
    if (!activeResizer) return;

    const onPointerMove = (event: PointerEvent) => {
      const container = panesRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();

      if (activeResizer === "left") {
        const nextWidth = clamp(event.clientX - rect.left, 160, Math.max(200, rect.width - 220));
        setLeftPaneWidth(nextWidth);
      } else {
        const nextWidth = clamp(rect.right - event.clientX, 200, Math.max(220, rect.width - 220));
        setRightPaneWidth(nextWidth);
      }
    };

    const onPointerUp = () => {
      setActiveResizer(null);
    };

    // Pointer events work for both mouse and touch.
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [activeResizer]);

  useEffect(() => {
    return () => {
      if (compiledPdfUrl) {
        URL.revokeObjectURL(compiledPdfUrl);
      }
    };
  }, [compiledPdfUrl]);

  function persistProjectSnapshot(snapshot: SavedProjectData) {
    if (!snapshot.id || !snapshot.name.trim() || !snapshot.entries.length) return;
    setSavedProjectSnapshots((current) => {
      const next = [snapshot, ...current.filter((item) => item.id !== snapshot.id)].slice(0, 20);
      // Guests persist projects locally in the browser (up to the guest limit).
      // IndexedDB holds large payloads (base64 images); localStorage is kept as
      // a small fallback and may fail silently for large projects.
      if (!userId) {
        const guestProjects = next.slice(0, GUEST_PROJECT_LIMIT);
        void persistJson("wiserfiles-guest-projects", JSON.stringify(guestProjects)).catch(() => { /* deliberately silent: best-effort */ });
        try {
          localStorage.setItem("wiserfiles-guest-projects", JSON.stringify(guestProjects));
        } catch {}
      }
      return next;
    });
    setSavedProjects((current) => {
      const meta: SavedProjectMeta = {
        id: snapshot.id,
        name: snapshot.name,
        updatedAt: snapshot.updatedAt,
        type: snapshot.editorMode || (
          snapshot.entries?.some((e) => e.path.endsWith(".py")) ? "python"
          : snapshot.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
          : "latex"
        ),
        coverDataUrl: snapshot.coverDataUrl,
      };
      return [meta, ...current.filter((item) => item.id !== snapshot.id)].slice(0, 20);
    });
  }

  async function fetchFromAccount<T>(path: string, timeoutMs: number, init?: RequestInit): Promise<T> {
    const response = await fetch(`/api/research-projects${path}`, { cache: "no-store", ...init, signal: AbortSignal.timeout(timeoutMs) });
    const payload = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!response.ok || !payload) throw new Error(payload?.error || "Could not reach your account.");
    return payload;
  }

  async function upsertProjectSnapshotToServer(snapshot: SavedProjectData) {
    // Strip base64 image contents from the JSON payload so projects with many
    // figures stay under the request-body limit. Images are uploaded separately
    // (on import/compile) so the server-side compiler can resolve them.
    const serverSnapshot: SavedProjectData = {
      ...snapshot,
      entries: snapshot.entries.map((e) =>
        e.kind === "file" && isBinaryAssetPath(e.path) ? { ...e, content: "" } : e
      ),
    };
    const response = await fetch("/api/research-projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(serverSnapshot),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error || "Could not save the project to your account.");
    }
  }

  async function uploadProjectAssets(projectId: string, files: Array<{ path: string; content: string }>) {
    if (!files.length) return;
    const fetchWithTimeout = (url: string, init: RequestInit, timeoutMs = 120_000) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timeout));
    };
    // Each picture replaces the stored one with the same path. The others stay:
    // the caller may be sending only the new ones.
    // Split into batches under ~8MB of base64 each to stay under request limits.
    const batches: Array<Array<{ path: string; content: string }>> = [];
    let current: Array<{ path: string; content: string }> = [];
    let size = 0;
    for (const f of files) {
      if (size + f.content.length > 8_000_000 && current.length) {
        batches.push(current);
        current = [];
        size = 0;
      }
      current.push(f);
      size += f.content.length;
    }
    if (current.length) batches.push(current);

    for (const batch of batches) {
      const res = await fetchWithTimeout("/api/project-assets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, files: batch }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Could not upload project images.");
      }
    }
  }

  /** Removes pictures from the account after they were deleted or renamed. */
  async function removeStoredPictures(projectId: string, paths: string[]) {
    if (!userId || !projectId || !paths.length) return;
    await fetch("/api/project-assets", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, paths }),
    }).catch(() => { /* a picture left behind does no harm */ });
  }

  async function deleteProjectSnapshotFromServer(projectId: string) {
    const response = await fetch(`/api/research-projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error || "Could not delete the project from your account.");
    }
  }

  // Recover image bytes from the asset store so a reloaded project can render
  // previews and re-upload figures for compilation. Images that are not in the
  // store stay empty (they must be re-imported).
  async function rehydrateProjectAssets(projectId: string, entries: ProjectEntry[]): Promise<ProjectEntry[]> {
    if (!projectId) return entries;
    try {
      const response = await fetch(`/api/project-assets?projectId=${encodeURIComponent(projectId)}`, {
        cache: "no-store",
      });
      if (!response.ok) return entries;
      const payload = (await response.json().catch(() => null)) as {
        files?: Array<{ path: string; content: string }>;
      } | null;
      return mergeAssetContents(entries, payload?.files ?? []);
    } catch {
      return entries;
    }
  }

  function warnOnUnrecoverableAssets(entries: ProjectEntry[], prefix: string) {
    const missing = unrecoverableAssetPaths(entries);
    if (!missing.length) return;
    const names = missing.slice(0, 3).join(", ") + (missing.length > 3 ? ` +${missing.length - 3} more` : "");
    appendPreviewError(
      `${prefix} Some figures are unrecoverable and were not uploaded with this project: ${names}. ` +
      "Re-import the project (or re-add the missing images) so they compile."
    );
  }

  function queueServerProjectSync(snapshot: SavedProjectData) {
    if (!userId || accountSyncUnavailable) return;
    void upsertProjectSnapshotToServer(snapshot).catch((error) => {
      const message = error instanceof Error ? error.message : "Could not sync this project.";
      if (isAccountSyncUnavailableMessage(message)) {
        setAccountSyncUnavailable(true);
        setCompileNotice("Account storage unavailable on this deployment.");
        return;
      }
      appendPreviewError(`Account sync failed: ${message}`);
      setCompileNotice("Save failed — could not reach account storage.");
    });
  }

  function queueServerProjectDeletion(projectId: string) {
    if (!userId || accountSyncUnavailable) return;
    void deleteProjectSnapshotFromServer(projectId).catch((error) => {
      const message = error instanceof Error ? error.message : "Could not delete this project from your account.";
      if (isAccountSyncUnavailableMessage(message)) {
        setAccountSyncUnavailable(true);
        return;
      }
      appendPreviewError(`Account delete failed: ${message}`);
    });
  }

  const showAccountProjects = useEffectEvent((account: ProjectSummary[]) => {
    const openedHere = new Set(savedProjectSnapshots.map((p) => p.id));
    setSavedProjects((shown) => mergeProjectList(account, shown, openedHere, deletedProjectsRef.current));
  });

  // Projects made before signing in move to the account. Any that can't be
  // sent stay in this browser for the next visit.
  const moveGuestProjects = useEffectEvent(async () => {
    let raw = await loadJson("wiserfiles-guest-projects");
    try { raw ??= localStorage.getItem("wiserfiles-guest-projects"); } catch { /* storage blocked */ }
    if (!raw) return;
    let left: SavedProjectData[] = [];
    try {
      left = (JSON.parse(raw) as SavedProjectData[]).filter((p) => p.id && p.name.trim() && p.entries.length);
    } catch { /* unreadable, so nothing to move */ }
    for (const project of [...left]) {
      try {
        await upsertProjectSnapshotToServer(project);
        left = left.filter((p) => p !== project);
      } catch { /* kept below */ }
    }
    try { localStorage.removeItem("wiserfiles-guest-projects"); } catch { /* storage blocked */ }
    if (left.length) await persistJson("wiserfiles-guest-projects", JSON.stringify(left));
    else await removeJson("wiserfiles-guest-projects");
  });

  // Show the list from the last visit at once, then check the account.
  useEffect(() => {
    if (!authLoaded) return;
    if (!userId) {
      clearProjectList(localStorage);
      if (wasSignedInRef.current) {
        wasSignedInRef.current = false;
        /* eslint-disable react-hooks/set-state-in-effect */
        setSavedProjects([]);
        setSavedProjectSnapshots([]);
        /* eslint-enable react-hooks/set-state-in-effect */
      }
      return;
    }
    wasSignedInRef.current = true;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retries = 0;
    setProjectList("loading");
    const remembered = readProjectList(localStorage, userId);
    if (remembered.length) {
      setSavedProjects((current) => [...current, ...remembered.filter((p) => !current.some((c) => c.id === p.id))]);
    }

    async function load() {
      try {
        const { projects } = await fetchFromAccount<{ projects?: ProjectSummary[] }>("?view=list", 20_000);
        if (cancelled) return;
        showAccountProjects(projects ?? []);
        setProjectList("ready");
        void moveGuestProjects();
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : "Could not reach your account.";
        if (isAccountSyncUnavailableMessage(message)) {
          setAccountSyncUnavailable(true);
          setProjectList("ready");
          setCompileNotice("Account storage unavailable on this deployment.");
        } else if (retries < 3) {
          // A short database or sign-in fault passes without a reload.
          retries += 1;
          retryTimer = setTimeout(() => void load(), 2000 * retries);
        } else {
          setProjectList("failed");
          appendPreviewError(`Account sync failed: ${message}`);
        }
      }
    }
    void load();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [authLoaded, userId, listAttempt]);

  useEffect(() => {
    if (!userId || projectList !== "ready") return;
    writeProjectList(localStorage, userId, savedProjects.map((p) => {
      const opened = savedProjectSnapshots.find((s) => s.id === p.id);
      return opened ? { ...p, ...summarizeFiles(opened.entries) } : p;
    }));
  }, [userId, projectList, savedProjects, savedProjectSnapshots]);

  // The editor is showing but its project is not here yet: after a refresh, or
  // from a link to one project.
  const reopenProject = useEffectEvent(async () => {
    if (shareId || activeChallenge || savedProjectSnapshots.some((p) => p.id === activeProjectId)) return;
    if (!(await loadSavedProject(activeProjectId))) leaveEmptyEditor();
  });
  const leaveEmptyEditor = useEffectEvent(() => {
    if (workspaceScreen === "editor" && !projectName && !activeChallenge && !openingRef.current) navigateScreen("projects");
  });
  useEffect(() => {
    if (!authLoaded || !userId || workspaceScreen !== "editor" || !activeProjectId || projectName) return;
    void reopenProject();
  }, [authLoaded, userId, workspaceScreen, activeProjectId, projectName]);

  function buildCurrentProjectSnapshot(overrides?: Partial<SavedProjectData>): SavedProjectData {
    const now = new Date().toISOString();
    return {
      id: overrides?.id ?? activeProjectId,
      name: overrides?.name ?? projectName,
      entries: overrides?.entries ?? projectEntries,
      selectedPath: overrides?.selectedPath ?? selectedPath,
      lastCompileAt: overrides?.lastCompileAt ?? lastCompileAt,
      updatedAt: overrides?.updatedAt ?? now,
      editorMode: overrides?.editorMode ?? editorMode,
      coverDataUrl: overrides?.coverDataUrl ?? coverDataUrl,
      githubRepo: overrides?.githubRepo ?? githubRepo,
      githubPushed: overrides?.githubPushed ?? githubPushed,
      courseId: overrides?.courseId ?? projectCourseId,
    };
  }

  function saveCurrentProject() {
    if (!activeProjectId || !projectName.trim() || !projectEntries.length) return; // Nothing is open.
    try {
      const snapshot = buildCurrentProjectSnapshot();
      persistProjectSnapshot(snapshot);
      queueServerProjectSync(snapshot);

      setCompileNotice(
        usesAccountStorage
          ? "Project saved to your account."
          : "Save queued — retrying against account storage."
      );
      showToast("Project saved", "success");
      if (githubRepo) void pushToGithubSilent();
    } catch (saveError) {
      const message = saveError instanceof Error ? saveError.message : "Project save failed.";
      setCompileNotice(message);
      appendPreviewError(`Save failed: ${message}`);
      showToast("Save failed", "error");
    }
  }

  // The answer takes a while. Work on the text as it is now, so nothing typed
  // or opened in the meantime is lost.
  const placeAiText = useEffectEvent((documentKey: string, original: string, start: number, text: string) => {
    const view = editorViewRef.current;
    const now = view?.state.doc.toString() ?? "";
    const from = now.startsWith(original, start) ? start : now.indexOf(original);
    if (!view || documentKey !== `${activeProjectId}:${activePath}` || from === -1 || (from !== start && now.indexOf(original, from + 1) !== -1)) {
      throw new Error("The text changed while the AI was working, so nothing was replaced. Try again.");
    }
    view.dispatch({ changes: { from, to: from + original.length, insert: text } });
  });

  async function runAiWriting(action: "summarize" | "rewrite" | "expand" | "improve" | "explain" | "fix" | "comment") {
    if (!activeEntry || aiWritingBusy) return;
    // During a graded challenge the assistant may explain, never write the code.
    if (activeChallenge && action !== "explain") {
      setCompileNotice("AI editing is off while you solve a challenge. You can still use Explain code or reveal a hint.");
      return;
    }
    const textarea = editorRef.current;
    let start = textarea?.selectionStart ?? 0;
    let end = textarea?.selectionEnd ?? start;
    let selected = activeSource.slice(start, end);

    const isCodeAction = action === "explain" || action === "fix" || action === "comment";
    // Code actions default to the whole file when nothing is selected.
    if (!selected.trim() && isCodeAction) {
      start = 0;
      end = activeSource.length;
      selected = activeSource;
    }

    if (selected.length > 15_000) {
      setCompileNotice("That is too much text to do in one go. Select a smaller part and try again.");
      return;
    }
    if (!selected.trim()) {
      setCompileNotice("Select some text first, then run the AI writing action.");
      return;
    }

    const documentKey = `${activeProjectId}:${activeEntry.path}`;
    setAiWritingBusy(true);
    setCompileNotice(`AI ${action} in progress...`);
    try {
      const response = await fetch("/api/ai-writing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: selected, action }),
      });
      const payload = (await response.json()) as { result?: string; error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `AI ${action} failed.`);
      }
      const result = payload.result || "";

      if (action === "explain") {
        // Insert the explanation as a comment above the highlighted code.
        const token = editorMode === "python" ? "#" : editorMode === "cpp" ? "//" : "%";
        const commentLines = result
          .split("\n")
          .map((line) => `${token} ${line}`.trimEnd())
          .join("\n");
        placeAiText(documentKey, selected, start, `${commentLines}\n${selected}`);
        setCompileNotice("Explanation added above the code.");
      } else {
        placeAiText(documentKey, selected, start, result);
        setCompileNotice(`AI ${action} applied. Press Ctrl+Z to undo it.`);
      }
      trackStudioEvent("ai-write", action);
    } catch (error) {
      const message = error instanceof Error ? error.message : `AI ${action} failed.`;
      setCompileNotice(message);
      appendPreviewError(message);
    } finally {
      setAiWritingBusy(false);
    }
  }

  // ── References while writing ─────
  const isPaper = !isCodeMode && /\.tex$/i.test(activePath);
  const toReview = useMemo(
    () => projectEntries.filter((e) => e.kind === "file" && /\.bib$/i.test(e.path)).flatMap((e) => papersToReview(e.content)),
    [projectEntries]
  );
  const reviewKeys = toReview.map((p) => p.key).join(",");
  const reviewKeysRef = useRef(new Set<string>());
  const starExtension = useMemo(() => [citeStars(() => reviewKeysRef.current, () => setReferenceView("review"))], []);
  useEffect(() => {
    reviewKeysRef.current = new Set(reviewKeys ? reviewKeys.split(",") : []);
    editorViewRef.current?.dispatch({ effects: refreshStars.of(null) });
  }, [reviewKeys, activePath, activeProjectId]);

  const findPapers = useEffectEvent(async (asked: boolean) => {
    const view = editorViewRef.current;
    if (!view || !isPaper) return;
    const documentKey = `${activeProjectId}:${activePath}`;
    const spot = citeSpot(view.state.doc.toString(), view.state.selection.main.head);
    if (!spot || spot.words.length < 2) {
      if (asked) setCompileNotice("Put the cursor in a sentence that has no citation yet, then try again.");
      return;
    }
    const query = spot.words.join(" ");
    if (!asked && query === lastPaperSearchRef.current) return;
    lastPaperSearchRef.current = query;
    const search = ++paperSearchRef.current;
    if (asked) setCompileNotice("Looking for papers...");
    try {
      const res = await fetch(`/api/reference-suggestions?q=${encodeURIComponent(query)}`);
      const data = (await res.json()) as { papers?: Paper[]; error?: string };
      if (search !== paperSearchRef.current) return;
      if (!res.ok || !data.papers) throw new Error(data.error || "The search failed.");
      if (data.papers.length) {
        setSuggested({ documentKey, spot, papers: data.papers });
        if (asked) setReferenceView("suggest");
      }
      if (asked) setCompileNotice(data.papers.length ? "Ready." : "No published paper matched this sentence closely enough.");
    } catch (error) {
      // While typing, a failed search is not worth an interruption.
      if (asked) setCompileNotice(error instanceof Error ? error.message : "The search failed.");
    }
  });

  // Search after a pause in the typing. Opening a file is not typing.
  const typedInRef = useRef({ documentKey: "", text: "" });
  useEffect(() => {
    const documentKey = `${activeProjectId}:${activePath}`;
    const before = typedInRef.current;
    typedInRef.current = { documentKey, text: activeSource };
    if (!suggestReferences || !isPaper || before.documentKey !== documentKey || before.text === activeSource) return;
    const timer = setTimeout(() => void findPapers(false), 1200);
    return () => clearTimeout(timer);
  }, [activeSource, activePath, activeProjectId, suggestReferences, isPaper]);

  async function citePaper(paper: Paper) {
    if (!suggested || citingDoi) return;
    const { documentKey, spot } = suggested;
    setCitingDoi(paper.doi);
    try {
      const res = await fetch(`/api/citation-lookup?doi=${encodeURIComponent(paper.doi)}&suggested=${encodeURIComponent(paper.title)}`);
      const data = (await res.json()) as { bibtex?: string; error?: string };
      if (!res.ok || !data.bibtex) throw new Error(data.error || "This paper could not be checked, so it was not added.");
      placeReference(documentKey, spot, markForReview(data.bibtex));
      trackStudioEvent("citation-suggested", paper.doi);
    } catch (error) {
      setCompileNotice(error instanceof Error ? error.message : "This paper could not be added.");
      showToast(error instanceof Error ? error.message : "This paper could not be added.", "error");
    } finally {
      setCitingDoi("");
    }
  }

  // Files the record, cites it, and makes sure the paper prints its references.
  const placeReference = useEffectEvent((documentKey: string, spot: CiteSpot, record: string) => {
    if (documentKey.split(":")[0] !== activeProjectId) return;
    const bibPath = libraryPath(projectEntries);
    const filed = addToLibrary(projectEntries.find((e) => e.path === bibPath)?.content ?? "", record);
    if (!filed) throw new Error("The reference came back in a form that can't be read.");
    const papers = projectEntries.filter((e) => e.kind === "file" && /\.tex$/i.test(e.path));
    const view = editorViewRef.current;
    let cited = false;
    if (view && documentKey === `${activeProjectId}:${activePath}`) {
      const doc = view.state.doc.toString();
      const edit = citeEdit(doc, spot, filed.key, citeCommand(papers.map((e) => e.content).join("\n")));
      if (edit) {
        const done = edit.from + edit.insert.length;
        const closes = spot.kind === "cite" && doc[edit.to] === "}" ? 1 : 0;
        view.dispatch({ changes: edit, ...(spot.kind === "cite" ? { selection: { anchor: done + closes } } : {}) });
        view.focus();
        cited = true;
      }
    }
    const listed = papers.some((e) => hasReferenceList(e.content));
    const root = papers.find((e) => e.path === "main.tex" && withReferenceList(e.content, bibPath)) ?? papers.find((e) => withReferenceList(e.content, bibPath));
    setProjectEntries((current) => {
      const next = current.map((e) => {
        if (e.path === bibPath) return { ...e, content: addToLibrary(e.content, record)?.bib ?? e.content };
        const list = !listed && e.path === root?.path ? withReferenceList(e.content, bibPath) : null;
        return list ? { ...e, content: e.content.slice(0, list.from) + list.insert + e.content.slice(list.from) } : e;
      });
      return next.some((e) => e.path === bibPath) ? next : [...next, { path: bibPath, kind: "file" as const, content: filed.bib }];
    });
    setSuggested(null);
    setReferenceView(null);
    setCompileNotice(cited ? `Cited, and added to ${bibPath}. The star stays until you have reviewed the paper.` : `Added to ${bibPath}. Cite it with \\cite{${filed.key}}.`);
  });

  function reviewReference(key: string, keep: boolean) {
    setProjectEntries((current) =>
      current.map((e) => {
        if (e.kind !== "file") return e;
        if (/\.bib$/i.test(e.path)) return { ...e, content: (keep ? confirmReference : removeReference)(e.content, key) };
        return !keep && /\.tex$/i.test(e.path) ? { ...e, content: removeCitation(e.content, key) } : e;
      })
    );
    setCompileNotice(keep ? `${key} is confirmed.` : `${key} was taken out of the text and the library.`);
    if (toReview.length <= 1) setReferenceView(null);
  }

  async function importCitationFromDoi() {
    if (citationBusy) return;
    const doi = await promptModal("Import Citation", "Paste a DOI", "", "Import");
    if (!doi) return;

    setCitationBusy(true);
    setCompileNotice("Looking up DOI...");
    try {
      const response = await fetch(`/api/citation-lookup?doi=${encodeURIComponent(doi)}`);
      const payload = (await response.json()) as { bibtex?: string; error?: string };
      if (!response.ok || !payload.bibtex) {
        throw new Error(payload.error || "Citation lookup failed.");
      }

      const bibPath = libraryPath(projectEntries);
      const library = projectEntries.find((e) => e.path === bibPath)?.content ?? "";
      const result = addToLibrary(library, payload.bibtex);
      if (!result) throw new Error("The reference came back in a form that can't be read.");
      if (result.added) {
        const bibtex = payload.bibtex;
        setProjectEntries((current) =>
          current.some((e) => e.path === bibPath)
            ? current.map((e) => (e.path === bibPath ? { ...e, content: addToLibrary(e.content, bibtex)?.bib ?? e.content } : e))
            : [...current, { path: bibPath, kind: "file" as const, content: result.bib }]
        );
      }
      setCompileNotice(`${result.added ? `Added to ${bibPath}` : `Already in ${bibPath}`}. Cite it with \\cite{${result.key}}.`);
      trackStudioEvent("citation-import", doi);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Citation lookup failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    } finally {
      setCitationBusy(false);
    }
  }

  function restoreRevision(revision: StoredRevision) {
    if (!revision.entries.length) return;
    setProjectEntries(revision.entries);
    setSelectedPath(revision.selectedPath || "main.tex");
    setCompileNotice("Revision restored. Save to keep this version.");
    setHistoryOpen(false);
  }

  async function runAiReview() {
    if (aiReviewBusy) return;
    const text = activeSource.trim();
    if (!text) {
      setCompileNotice("Nothing to review in the active file.");
      return;
    }

    setAiReviewBusy(true);
    setAiReviewResult(null);
    setCompileNotice("AI reviewing your paper...");
    try {
      const response = await fetch("/api/ai-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, title: projectName }),
      });
      const payload = (await response.json()) as {
        error?: string;
        summary?: string;
        strengths?: string[];
        weaknesses?: string[];
        suggestions?: string[];
        score?: number;
      };
      if (!response.ok) {
        throw new Error(payload?.error || "AI review failed.");
      }
      setAiReviewResult({
        summary: payload.summary || "",
        strengths: payload.strengths || [],
        weaknesses: payload.weaknesses || [],
        suggestions: payload.suggestions || [],
        score: payload.score ?? 0,
      });
      trackStudioEvent("ai-review");
      setCompileNotice("AI review complete.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI review failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    } finally {
      setAiReviewBusy(false);
    }
  }

  async function generateLatexTableFromCsv() {
    const csvPath = await promptModal(
      "CSV to LaTeX table",
      "CSV file path in project (e.g. data/results.csv)",
      "",
      "Generate"
    );
    if (!csvPath) return;

    const entry = projectEntries.find((e) => e.path === csvPath);
    if (!entry || entry.kind !== "file") {
      setCompileNotice(`CSV file not found: ${csvPath}`);
      appendPreviewError(`CSV file not found: ${csvPath}`);
      return;
    }

    try {
      const lines = entry.content.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) {
        throw new Error("CSV needs a header row and at least one data row.");
      }
      const rows = lines.map((line) => {
        const cells: string[] = [];
        let cur = "";
        let inQuotes = false;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i];
          if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') { cur += '"'; i += 1; }
            else inQuotes = !inQuotes;
          } else if (ch === "," && !inQuotes) {
            cells.push(cur);
            cur = "";
          } else {
            cur += ch;
          }
        }
        cells.push(cur);
        return cells;
      });

      const colCount = Math.max(...rows.map((r) => r.length));
      const align = Array.from({ length: colCount }, () => "l").join("");
      const esc = (s: string) => s.replace(/&/g, "\\&").replace(/%/g, "\\%").replace(/#/g, "\\#").replace(/_/g, "\\_");

      const tableLines = [
        "\\begin{table}[htbp]",
        "  \\centering",
        "  \\caption{Table caption}",
        `  \\begin{tabular}{${align}}`,
        "    \\toprule",
        "    " + rows[0].map(esc).join(" & ") + " \\\\",
        "    \\midrule",
        ...rows.slice(1).map((r) => "    " + r.map(esc).join(" & ") + " \\\\"),
        "    \\bottomrule",
        "  \\end{tabular}",
        "\\end{table}",
      ].join("\n");

      const textarea = editorRef.current;
      const pos = textarea?.selectionStart ?? activeSource.length;
      const nextText = activeSource.slice(0, pos) + "\n" + tableLines + "\n" + activeSource.slice(pos);
      updateActiveFile(nextText);
      setCompileNotice(`LaTeX table generated from ${csvPath}.`);
      trackStudioEvent("csv-to-table", csvPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : "CSV parsing failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    }
  }

  async function runFigure() {
    if (figureBusy) return;
    const code = activeSource.trim();
    if (!code) {
      setCompileNotice("Open a Python file to generate a figure.");
      return;
    }
    setFigureBusy(true);
    setCompileNotice("Generating figure from Python...");
    try {
      const res = await fetch("/api/run-figure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: activeSource, mainPath: activeEntry?.path, files: toSandboxFiles(projectEntries) }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Figure generation failed.");
      }
      const blob = await res.blob();
      if (figureUrl) URL.revokeObjectURL(figureUrl);
      const url = URL.createObjectURL(blob);
      // Named after its code, so the paper can draw it again when that changes.
      const name = figurePathFor(activeEntry?.path ?? "figure.py").split("/").pop()!;
      // Convert blob to base64 for storing in the project (binary files are base64-encoded)
      const arrayBuffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      let binary = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
      }
      const base64 = btoa(binary);
      setFigureUrl(url);
      setFigureName(name);
      setFigureBase64(base64);
      setCompileNotice("Figure generated. Insert it into your paper or download it.");
      trackStudioEvent("figure-generate");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Figure generation failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    } finally {
      setFigureBusy(false);
    }
  }

  function insertFigureIntoPaper() {
    if (!figureBase64 || !figureName) return;
    const figPath = `figures/${figureName}`;

    // Add the figure file to the project (base64 content)
    setProjectEntries((current) => {
      const without = current.filter((e) => e.path !== figPath);
      return [...without, { path: figPath, kind: "file" as const, content: figureBase64 }];
    });

    // Insert \includegraphics into the main LaTeX file at the cursor (or append)
    const texEntry = projectEntries.find((e) => e.path === "main.tex") ?? projectEntries.find((e) => e.path.endsWith(".tex") && e.path !== RESULTS_FILE);
    const inPaper = projectEntries.some((e) => e.path.endsWith(".tex") && (e.content.includes(`{${figPath}}`) || e.content.includes(`{${figPath.replace(/\.png$/, "")}}`)));
    if (texEntry && !inPaper) {
      const snippet = `\n\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{${figPath}}\n  \\caption{Figure caption}\n  \\label{fig:${figureName.replace(/\.[^.]+$/, "")}}\n\\end{figure}\n`;
      const texarea = editorRef.current;
      // At the cursor when the paper is open, otherwise at the end of its text.
      const end = texEntry.content.lastIndexOf("\\end{document}");
      const pos = selectedPath === texEntry.path && texarea ? texarea.selectionStart : end === -1 ? texEntry.content.length : end;
      const nextTex = ensurePackages(texEntry.content.slice(0, pos) + snippet + texEntry.content.slice(pos), ["graphicx"]);
      setProjectEntries((current) =>
        current.map((e) => (e.path === texEntry.path ? { ...e, content: nextTex } : e))
      );
      if (!selectedPath.endsWith(".tex")) {
        setSelectedPath(texEntry.path);
      }
    }

    showToast(!texEntry ? "Figure saved" : inPaper ? "Figure updated in your paper" : "Figure added to your paper", "success");
    setCompileNotice(texEntry ? "The figure is in your paper. It is drawn again when you compile after changing its code." : `The figure is saved as ${figPath}.`);
    URL.revokeObjectURL(figureUrl);
    setFigureUrl("");
    setFigureBase64("");
    setFigureName("");
  }

  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const [githubTokenInput, setGithubTokenInput] = useState("");
  const [githubHasToken, setGithubHasToken] = useState(false);
  const [githubHasInstallation, setGithubHasInstallation] = useState(false);
  const [githubAppAvailable, setGithubAppAvailable] = useState(false);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectType, setNewProjectType] = useState<EditorMode>("python");
  const [newProjectTemplate, setNewProjectTemplate] = useState("");
  const [newProjectSource, setNewProjectSource] = useState<"fresh" | "zip">("fresh");
  const [newProjectZip, setNewProjectZip] = useState<File | null>(null);
  const [newProjectError, setNewProjectError] = useState("");
  const [newProjectCourseId, setNewProjectCourseId] = useState<number | null>(null);
  const [projectCourseId, setProjectCourseId] = useState<number | null>(null);
  const [myCourses, setMyCourses] = useState<Array<{ id: number; code: string; title: string; timing?: { name: string }; institution: string }>>([]);

  // Pre-tag a new project to a course and open the dialog when arriving via
  // ?newProject=1&courseId=<id> (the course panel's "Add starter project").
  useEffect(() => {
    if (newProjectParam !== "1" && newProjectParam !== "open") return;
    /* eslint-disable react-hooks/set-state-in-effect */
    const courseId = newProjectCourseParam ? Number(newProjectCourseParam) : null;
    if (courseId) setNewProjectCourseId(courseId);
    setNewProjectName("");
    setNewProjectType("python");
    setNewProjectTemplate("");
    setNewProjectError("");
    setNewProjectOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load the signed-in user's courses so a new project can be tagged to one.
  useEffect(() => {
    if (!userId || !newProjectOpen) return;
    let cancelled = false;
    fetch("/api/courses", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        setMyCourses(Array.isArray(json.courses) ? json.courses : []);
      })
      .catch(() => { /* best-effort; the select simply stays empty */ });
    return () => { cancelled = true; };
  }, [userId, newProjectOpen]);

  const [collaborateOpen, setCollaborateOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteAccess, setInviteAccess] = useState<"read" | "write" | "admin">("write");
  const [invites, setInvites] = useState<Array<{ id: string; shared_with_email: string; access_level: string }>>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [pushProgress, setPushProgress] = useState<number | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [challengesOpen, setChallengesOpen] = useState(false);
  const [challengeTab, setChallengeTab] = useState<"challenges" | "cohorts" | "leaderboard" | "progress">("challenges");
  const [challenges, setChallenges] = useState<Array<{ id: number; slug: string; language: string; difficulty: string; points: number; statement_md: string; starter_code: string; test_mode: string; sample_input: string; hints: string[]; hint_cost: number }>>([]);
  const [activeChallenge, setActiveChallenge] = useState<{ id: number; slug: string; language: string; statement_md: string; test_mode: string; sample_input: string; hints: string[]; hint_cost: number } | null>(null);
  const [hintText, setHintText] = useState("");
  const [hintBusy, setHintBusy] = useState(false);
  const [challengeResults, setChallengeResults] = useState<{ passed: boolean; firstSolve: boolean; total: number; results: Array<{ ok: boolean; hidden?: boolean; input: string; expected: string; actual: string; error?: string }> } | null>(null);
  const [challengeBusy, setChallengeBusy] = useState(false);
  const [leaderboard, setLeaderboard] = useState<{ cohortId: number; seasonId: number; scoringMode: string; frozen: boolean; entries: Array<{ userId: string; displayName: string; points: number; solved: number; penalty?: number }>; me: { displayName: string; optedIn: boolean } } | null>(null);

  // Live leaderboard: refresh while the Leaderboard tab is open.
  useEffect(() => {
    if (!challengesOpen || challengeTab !== "leaderboard") return;
    const t = setInterval(() => void loadLeaderboard(), 4000);
    return () => clearInterval(t);
  }, [challengesOpen, challengeTab, editorMode]);
  const [optInOpen, setOptInOpen] = useState(false);
  const [optInName, setOptInName] = useState("");
  const [optInStudentId, setOptInStudentId] = useState("");
  const [studentIdLocked, setStudentIdLocked] = useState(false);
  const [optInBusy, setOptInBusy] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [progressData, setProgressData] = useState<{ challenges: Array<{ id: number; slug: string; language: string }>; members: Array<{ userId: string; displayName: string; statuses: string[] }> } | null>(null);
  const [contestsData, setContestsData] = useState<{ contests: Array<{ id: number; name: string; join_code: string; slug: string | null; description: string; starts_at: string | null; ends_at: string | null; freeze_at: string | null; scoring_mode: string; is_public: boolean; team_mode: boolean; prizes: Array<{ place: number; label: string }> | null; member_count: number; challenge_count: number; created_by: string }>; myCohortId: number; enrollments: Array<{ cohort_id: number; role: string; status: string; student_id: string | null }> } | null>(null);

  // Load contest + leaderboard context while a challenge is being worked on.
  useEffect(() => {
    if (!activeChallenge || !userId) return;
    void loadContests();
    void loadLeaderboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChallenge, userId]);

  const myContest = useMemo(
    () => (contestsData ? contestsData.contests.find((c) => c.id === contestsData.myCohortId) ?? null : null),
    [contestsData]
  );
  const myPoints = useMemo(
    () => leaderboard?.entries.find((e) => e.userId === userId)?.points ?? 0,
    [leaderboard, userId]
  );
  const [newContestName, setNewContestName] = useState("");
  const [newContestDesc, setNewContestDesc] = useState("");
  const [newContestStartsAt, setNewContestStartsAt] = useState("");
  const [newContestEndsAt, setNewContestEndsAt] = useState("");
  const [newContestScoring, setNewContestScoring] = useState<"solve" | "icpc">("solve");
  const [newContestPublic, setNewContestPublic] = useState(false);
  const [newContestTeamMode, setNewContestTeamMode] = useState(false);
  const [showHostForm, setShowHostForm] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamCode, setTeamCode] = useState("");
  const [teamBusy, setTeamBusy] = useState(false);
  const [newContestPrizes, setNewContestPrizes] = useState("");
  const [cohortBusy, setCohortBusy] = useState(false);
  const [manageContest, setManageContest] = useState<{ id: number; slug: string | null; name: string } | null>(null);
  const [manageSlugs, setManageSlugs] = useState<Set<string>>(new Set());
  const [manageBusy, setManageBusy] = useState(false);

  async function githubSettings() {
    if (!userId) return;
    setGithubTokenInput("");
    try {
      const res = await fetch("/api/github-secret");
      const data = (await res.json()) as { hasToken?: boolean; hasInstallation?: boolean; githubAppConfigured?: boolean };
      setGithubHasToken(Boolean(data.hasToken));
      setGithubHasInstallation(Boolean(data.hasInstallation));
      setGithubAppAvailable(Boolean(data.githubAppConfigured));
    } catch {
      setGithubHasToken(false);
      setGithubHasInstallation(false);
      setGithubAppAvailable(false);
    }
    setGithubDialogOpen(true);
  }

  async function connectGithubApp() {
    try {
      const res = await fetch("/api/github-app/connect");
      if (!res.ok) {
        setCompileNotice("GitHub App is not configured on the server.");
        return;
      }
      const data = (await res.json()) as { url?: string };
      if (data.url) {
        window.location.href = data.url;
      } else {
        setCompileNotice("GitHub App is not configured on the server.");
      }
    } catch {
      setCompileNotice("Could not start GitHub App connection.");
    }
  }

  async function disconnectGithubApp() {
    try {
      const res = await fetch("/api/github-app/installation", { method: "DELETE" });
      if (res.ok) {
        showToast("GitHub App disconnected", "success");
        setGithubHasInstallation(false);
      } else {
        setCompileNotice("Could not disconnect the GitHub App.");
      }
    } catch {
      setCompileNotice("Could not disconnect the GitHub App.");
    }
  }

  async function saveGithubToken() {
    const token = githubTokenInput.trim();
    if (!token) {
      setCompileNotice("Paste a token to save it.");
      return;
    }
    try {
      const res = await fetch("/api/github-secret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (res.ok) {
        showToast("GitHub token saved", "success");
        setGithubHasToken(true);
        setGithubDialogOpen(false);
      } else {
        setCompileNotice("Could not save GitHub token.");
      }
    } catch {
      setCompileNotice("Could not save GitHub token.");
    }
  }

  async function clearGithubToken() {
    try {
      const res = await fetch("/api/github-secret", { method: "DELETE" });
      if (res.ok) {
        showToast("GitHub token cleared", "success");
        setGithubHasToken(false);
        setGithubTokenInput("");
      }
    } catch {
      setCompileNotice("Could not clear GitHub token.");
    }
  }

  async function pushFilesToGithub(repo: string, isPrivate: boolean, silent: boolean) {
    // Incremental push: diff against the last-pushed state and only upload
    // changed files (and delete removed ones). Text files go inline; images are
    // referenced by path and read from the asset store server-side.
    const textFiles = projectEntries.filter((e) => e.kind === "file" && !isBinaryAssetPath(e.path));
    const binaryPaths = projectEntries.filter((e) => e.kind === "file" && isBinaryAssetPath(e.path)).map((e) => e.path);

    const currentHashes: Record<string, string> = {};
    for (const e of projectEntries) {
      if (e.kind === "file") currentHashes[e.path] = contentHash(e.content || "");
    }

    const changedText = textFiles.filter((e) => githubPushed[e.path] !== currentHashes[e.path]);
    const changedBinary = binaryPaths.filter((p) => githubPushed[p] !== currentHashes[p]);
    const deletedPaths = Object.keys(githubPushed).filter((p) => !(p in currentHashes));

    if (!changedText.length && !changedBinary.length && !deletedPaths.length) {
      setCompileNotice("Everything is already pushed to GitHub.");
      if (!silent) showToast("Already up to date with GitHub", "success");
      return;
    }

    const textItems = changedText.map((e) => ({ kind: "text" as const, path: e.path, content: e.content }));
    const imageItems = changedBinary.map((p) => ({ kind: "image" as const, path: p }));
    const allItems = [...textItems, ...imageItems];
    const total = allItems.length + deletedPaths.length;

    setPushBusy(true);
    setPushProgress(0);

    try {
      const blobs: { path: string; sha: string }[] = [];
      const missingAssets: string[] = [];
      const BATCH = 4;

      for (let i = 0; i < allItems.length; i += BATCH) {
        const batch = allItems.slice(i, i + BATCH);
        const res = await fetch("/api/github", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "blobs",
            repoName: repo,
            projectId: activeProjectId,
            files: batch.filter((b) => b.kind === "text").map((b) => ({ path: b.path, content: (b as { content: string }).content })),
            binaryPaths: batch.filter((b) => b.kind === "image").map((b) => b.path),
          }),
        });
        const data = (await res.json().catch(() => null)) as { blobs?: { path: string; sha: string }[]; missingAssets?: string[]; error?: string } | null;
        if (!res.ok || !data?.blobs) {
          throw new Error(data?.error || "GitHub push failed.");
        }
        blobs.push(...data.blobs);
        if (data.missingAssets) missingAssets.push(...data.missingAssets);
        const done = Math.min(i + BATCH, allItems.length);
        setPushProgress(Math.round((done / Math.max(total, 1)) * 100));
      }

      const commitRes = await fetch("/api/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "commit",
          repoName: repo,
          isPrivate,
          message: `Update ${projectName || "project"} from Studio`,
          blobs,
          deletes: deletedPaths,
        }),
      });
      const commitData = (await commitRes.json().catch(() => null)) as { ok?: boolean; url?: string; pushed?: string[]; error?: string } | null;
      if (!commitRes.ok || !commitData?.ok) {
        if (commitData?.error?.includes("Set up a GitHub personal access token")) {
          await githubSettings();
          throw new Error("Set up your GitHub token, then push again.");
        }
        throw new Error(commitData?.error || "GitHub push failed.");
      }

      setPushProgress(100);
      setGithubRepo(repo);
      setGithubPushed(currentHashes);
      try {
        const snapshot = buildCurrentProjectSnapshot({ githubPushed: currentHashes });
        persistProjectSnapshot(snapshot);
        queueServerProjectSync(snapshot);
      } catch { /* best-effort baseline persistence */ }

      const changeCount = blobs.length + deletedPaths.length;
      setCompileNotice(`Pushed ${changeCount} change${changeCount !== 1 ? "s" : ""} to GitHub: ${commitData.url || repo}`);
      if (!silent) showToast(`Pushed ${changeCount} change${changeCount !== 1 ? "s" : ""} to GitHub`, "success");
      try { localStorage.setItem("wiserfiles-last-github-repo", repo); } catch { /* best-effort */ }
      if (missingAssets.length) {
        appendPreviewError(`Some images were skipped (not found in the asset store): ${missingAssets.join(", ")}`);
      }
      trackStudioEvent("github-push", repo);
    } catch (error) {
      const message = error instanceof Error ? error.message : "GitHub push failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    } finally {
      setPushBusy(false);
      setTimeout(() => setPushProgress(null), 900);
    }
  }

  async function handlePushButton() {
    if (!userId) {
      setCompileNotice("Sign in to push projects to GitHub.");
      return;
    }
    if (pushBusy) return;
    if (githubRepo) {
      await pushFilesToGithub(githubRepo, false, false);
    } else {
      await pushToGithub();
    }
  }

  async function openChallengesPanel(tab: "challenges" | "cohorts" | "leaderboard" | "progress" = "challenges") {
    setChallengesOpen(true);
    setChallengeTab(tab);
    void loadLeaderboard();
    setChallengeResults(null);
    try {
      const res = await fetch("/api/challenges");
      const data = (await res.json()) as { challenges?: typeof challenges };
      setChallenges(data.challenges || []);
    } catch {
      setChallenges([]);
    }
  }

  async function solveChallenge(ch: { id: number; slug: string; language: string; statement_md: string; starter_code: string; test_mode: string; sample_input: string; hints: string[]; hint_cost: number }) {
    const unit = ch.test_mode === "pytest" || ch.test_mode === "doctest";
    const path = unit ? (ch.language === "python" ? "solution.py" : "solution.cpp") : ch.language === "python" ? "main.py" : "main.cpp";
    const entry = { path, kind: "file" as const, content: ch.starter_code };
    // The code is saved with the project it is written in, so open the last one.
    const lastProject = activeProjectId || savedProjects[0]?.id;
    if (userId && !projectName && lastProject) await loadSavedProject(lastProject);
    setProjectEntries((prev) => (prev.some((e) => e.path === path) ? prev.map((e) => (e.path === path ? entry : e)) : [...prev, entry]));
    setSelectedPath(path);
    setEditorMode(ch.language === "python" ? "python" : "cpp");
    setActiveChallenge({ id: ch.id, slug: ch.slug, language: ch.language, statement_md: ch.statement_md, test_mode: ch.test_mode, sample_input: ch.sample_input, hints: ch.hints, hint_cost: ch.hint_cost });
    setChallengeResults(null);
    setHintText("");
    setChallengesOpen(false);
    // Starting a challenge needs the editor; switching here keeps the dialog
    // viewable from the projects screen until the user commits.
    setWorkspaceScreen("editor");
    setCompileNotice(`Challenge loaded: ${ch.slug}. Edit your code, then click "Submit for grading" to earn points.`);
  }

  async function revealHint() {
    if (!activeChallenge) return;
    setHintBusy(true);
    try {
      const res = await fetch("/api/challenges/hint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: activeChallenge.id }),
      });
      const data = (await res.json().catch(() => null)) as { hint?: string; cost?: number; hintsRevealed?: number; hintsTotal?: number; error?: string } | null;
      if (data?.error) setCompileNotice(data.error);
      else if (data?.hint) setHintText(`Hint (${data.hintsRevealed ?? 1}/${data.hintsTotal ?? 1}, -${data.cost ?? 0} pts): ${data.hint}`);
    } catch {
      setCompileNotice("Could not reveal hint.");
    } finally {
      setHintBusy(false);
    }
  }

  async function runChallengeTests(practice = false) {
    if (!activeChallenge) return;
    setChallengeBusy(true);
    setChallengeResults(null);
    try {
      const files = projectEntries.filter((e) => e.kind === "file").map((e) => ({ path: e.path, content: e.content }));
      const unit = activeChallenge.test_mode === "pytest" || activeChallenge.test_mode === "doctest";
      const mainPath = unit ? (activeChallenge.language === "python" ? "solution.py" : "solution.cpp") : activeChallenge.language === "python" ? "main.py" : "main.cpp";
      const res = await fetch("/api/challenges/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId: activeChallenge.id, language: activeChallenge.language, files, mainPath, practice }),
      });
      const data = (await res.json()) as { passed: boolean; firstSolve: boolean; total: number; results: Array<{ ok: boolean; hidden?: boolean; input: string; expected: string; actual: string; error?: string }> };
      if (!res.ok || !Array.isArray(data?.results)) {
        throw new Error((data as { error?: string } | null)?.error || "Grading is unavailable right now. Try again shortly.");
      }
      setChallengeResults(data);
      trackStudioEvent("challenge-submit", `${activeChallenge.language}:${data.passed ? (practice ? "practice" : "solved") : "fail"}`);
      if (data.passed) {
        if (practice) {
          setCompileNotice("Practice passed — no points recorded, not on the leaderboard.");
        } else {
          void fireConfetti({ particleCount: 90, spread: 70, origin: { y: 0.6 } });
          if (data.firstSolve) setTimeout(() => void fireConfetti({ particleCount: 160, spread: 100, origin: { y: 0.4 } }), 250);
        }
      }
    } catch (error) {
      setChallengeResults(null);
      showToast(error instanceof Error ? error.message : "Grading failed. Try again.", "error");
    } finally {
      setChallengeBusy(false);
    }
  }

  async function loadLeaderboard() {
    try {
      const lang = editorMode === "python" || editorMode === "cpp" ? editorMode : "";
      const res = await fetch(`/api/leaderboard${lang ? `?language=${lang}` : ""}`);
      if (!res.ok) { setLeaderboard(null); return; }
      const data = (await res.json()) as { cohortId: number; seasonId: number; scoringMode: string; frozen: boolean; entries: Array<{ userId: string; displayName: string; points: number; solved: number; penalty?: number }>; me: { displayName: string; optedIn: boolean } };
      setLeaderboard(data);
      setOptInName(data.me?.displayName || "");
      // Fetch the current student ID (lives on the enrollment, not consent).
      try {
        const en = await fetch("/api/enrollment");
        const enData = (await en.json()) as { current?: { studentId?: string } } | null;
        setOptInStudentId(enData?.current?.studentId || "");
        setStudentIdLocked(Boolean(enData?.current?.studentId));
      } catch { /* ignore */ }
    } catch { /* ignore */ }
  }

  async function saveOptIn() {
    setOptInBusy(true);
    try {
      // 1) Leaderboard consent (display name + opt-in).
      const res = await fetch("/api/challenges/opt-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: optInName, optedIn: true }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (data?.error) {
        setCompileNotice(data.error);
        return;
      }
      // 2) Student ID (set-once) — separate from consent.
      if (!studentIdLocked && optInStudentId.trim()) {
        const en = await fetch("/api/enrollment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ studentId: optInStudentId.trim() }),
        });
        const enData = (await en.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
        if (enData?.error) {
          setCompileNotice(enData.error);
          return;
        }
      }
      setOptInOpen(false);
      await loadLeaderboard();
      setCompileNotice("Leaderboard settings saved.");
    } catch {
      setCompileNotice("Could not save leaderboard settings.");
    } finally {
      setOptInBusy(false);
    }
  }

  async function joinContest() {
    const code = joinCode.trim();
    if (!code) return;
    try {
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join", joinCode: code }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (data?.error) {
        setCompileNotice(data.error);
        return;
      }
      setJoinCode("");
      setCompileNotice("Contest joined.");
      trackStudioEvent("contest-join", code);
      await loadContests();
      await loadLeaderboard();
    } catch {
      setCompileNotice("Could not join contest.");
    }
  }

  async function loadContests() {
    try {
      const res = await fetch("/api/cohorts");
      if (!res.ok) { setContestsData(null); return; }
      const data = (await res.json().catch(() => null)) as typeof contestsData | null;
      setContestsData(data);
    } catch { /* ignore */ }
  }

  async function createContest() {
    const name = newContestName.trim();
    if (!name) {
      setCompileNotice("Enter a contest name.");
      return;
    }
    setCohortBusy(true);
    try {
      const prizes = newContestPrizes
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, i) => ({ place: i + 1, label: line }));
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name,
          description: newContestDesc.trim(),
          startsAt: newContestStartsAt || null,
          endsAt: newContestEndsAt || null,
          scoringMode: newContestScoring,
          isPublic: newContestPublic,
          teamMode: newContestTeamMode,
          prizes,
        }),
      });
      const data = (await res.json().catch(() => null)) as { contest?: { name: string; join_code: string; slug: string }; error?: string } | null;
      if (data?.error) {
        setCompileNotice(data.error);
        return;
      }
      setNewContestName("");
      setNewContestDesc("");
      setNewContestStartsAt("");
      setNewContestEndsAt("");
      setNewContestPrizes("");
      setCompileNotice(`Contest created — invite code ${data?.contest?.join_code}.`);
      trackStudioEvent("contest-create", name);
      await loadContests();
    } catch {
      setCompileNotice("Could not create contest.");
    } finally {
      setCohortBusy(false);
    }
  }

  async function openManageContest(c: { id: number; slug: string | null; name: string }) {
    setManageContest(c);
    setManageSlugs(new Set());
    // Make sure the global challenge list is loaded for the picker.
    if (!challenges.length) {
      try {
        const res = await fetch("/api/challenges");
        const data = (await res.json().catch(() => null)) as { challenges?: typeof challenges } | null;
        if (data?.challenges) setChallenges(data.challenges);
      } catch { /* ignore */ }
    }
    if (c.slug) {
      try {
        const res = await fetch(`/api/contest/${c.slug}`);
        const data = (await res.json().catch(() => null)) as { challenges?: Array<{ slug: string }> } | null;
        if (data?.challenges) setManageSlugs(new Set(data.challenges.map((ch) => ch.slug)));
      } catch { /* ignore */ }
    }
  }

  function toggleManageSlug(slug: string) {
    setManageSlugs((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  }

  async function updateContestField(contestId: number, fields: Record<string, unknown>) {
    try {
      const res = await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", contestId, ...fields }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (data?.error) showToast(data.error, "error");
      else showToast(fields.endsAt ? "Contest closed." : fields.freezeAt ? "Leaderboard frozen." : "Contest updated.", "success");
      await loadContests();
    } catch {
      showToast("Could not update contest.", "error");
    }
  }

  async function saveContestProblems() {
    if (!manageContest) return;
    setManageBusy(true);
    try {
      await fetch("/api/cohorts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setChallenges", contestId: manageContest.id, challengeSlugs: [...manageSlugs] }),
      });
      setCompileNotice("Problems updated.");
      setManageContest(null);
      await loadContests();
    } catch {
      showToast("Could not update problems.", "error");
    } finally {
      setManageBusy(false);
    }
  }

  async function createTeam(contestId: number) {
    const name = teamName.trim();
    if (!name) { setCompileNotice("Enter a team name."); return; }
    setTeamBusy(true);
    try {
      const res = await fetch("/api/teams", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", contestId, name }) });
      const data = (await res.json().catch(() => null)) as { team?: { name: string; join_code: string }; error?: string } | null;
      if (data?.error) setCompileNotice(data.error);
      else { setTeamName(""); setCompileNotice(`Team created — share team code ${data?.team?.join_code}.`); }
    } catch { setCompileNotice("Could not create team."); }
    finally { setTeamBusy(false); }
  }

  async function joinTeam(contestId: number) {
    const code = teamCode.trim();
    if (!code) return;
    setTeamBusy(true);
    try {
      const res = await fetch("/api/teams", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "join", contestId, joinCode: code }) });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (data?.error) setCompileNotice(data.error);
      else { setTeamCode(""); setCompileNotice("Team joined."); }
    } catch { setCompileNotice("Could not join team."); }
    finally { setTeamBusy(false); }
  }

  async function loadProgress() {
    try {
      const me = await fetch("/api/cohorts");
      const myCohorts = (await me.json().catch(() => null)) as { myCohortId?: number } | null;
      const cohortId = myCohorts?.myCohortId;
      if (!cohortId) {
        setProgressData(null);
        setCompileNotice("You're not in a contest yet.");
        return;
      }
      const res = await fetch(`/api/cohorts/progress?cohortId=${cohortId}`);
      const data = (await res.json().catch(() => null)) as { error?: string; challenges: Array<{ id: number; slug: string; language: string }>; members: Array<{ userId: string; displayName: string; statuses: string[] }> } | null;
      if (data?.error) {
        setCompileNotice(data.error);
        return;
      }
      setProgressData(data);
    } catch {
      setCompileNotice("Could not load progress.");
    }
  }

  async function pushToGithub() {
    if (!userId) {
      setCompileNotice("Sign in to push projects to GitHub.");
      return;
    }
    const lastRepo = (() => { try { return localStorage.getItem("wiserfiles-last-github-repo") || ""; } catch { return ""; } })();
    const defaultRepo = githubRepo || lastRepo || (projectName || "my-project")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "my-project";

    const { value } = await fireSwal({
      title: "Push to GitHub",
      html: `
        <div style="text-align:left;display:flex;flex-direction:column;gap:10px">
          <label style="font-size:12px;font-weight:600;color:#e2e8f0">Repository name</label>
          <input id="swal-gh-repo" class="swal2-input" value="${defaultRepo}" style="background:#0f172a;color:#e2e8f0;border-color:#334155">
          <label style="font-size:12px;color:#94a3b8"><input id="swal-gh-private" type="checkbox" style="margin-right:6px"> Private repository</label>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: "Push",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#4ade80",
      cancelButtonColor: "#334155",
      background: "#1a1d2b",
      color: "#e2e8f0",
      position: "top",
      preConfirm: () => {
        const repo = (document.getElementById("swal-gh-repo") as HTMLInputElement)?.value?.trim();
        const isPrivate = (document.getElementById("swal-gh-private") as HTMLInputElement)?.checked;
        if (!repo) { void getSwalModule().then((Swal) => Swal.showValidationMessage("Enter a repository name")); return false; }
        return { repo, isPrivate };
      },
    });

    if (!value) return;
    const { repo, isPrivate } = value as { repo: string; isPrivate: boolean };
    setCompileNotice(`Pushing ${projectEntries.filter((e) => e.kind === "file").length} files to GitHub...`);
    await pushFilesToGithub(repo, isPrivate, false);
  }

  async function pushToGithubSilent() {
    if (!githubRepo || !userId) return;
    await pushFilesToGithub(githubRepo, false, true);
  }

  function stopTerminalSession() {
    if (termPollTimerRef.current) {
      clearTimeout(termPollTimerRef.current);
      termPollTimerRef.current = null;
    }
    const id = termSessionRef.current;
    if (id) {
      termSessionRef.current = null;
      void terminalHeaders().then((headers) => fetch("/api/terminal/kill", {
        method: "POST",
        headers,
        body: JSON.stringify({ sessionId: id }),
      })).catch(() => {});
    }
    setTermSessionId(null);
    setTermRunning(false);
  }

  function writeToTerm(data: string) {
    if (xtermRef.current) xtermRef.current.term.write(data);
  }

  // Watch what a run prints, so mistakes can be marked in the code.
  function noteTerminalOutput(fresh: string) {
    termTailRef.current = (termTailRef.current + fresh).slice(-200);
    const run = runOutputRef.current;
    if (run) run.text = (run.text + fresh).slice(-60_000);
    if (runCheckTimerRef.current) clearTimeout(runCheckTimerRef.current);
    runCheckTimerRef.current = setTimeout(() => {
      if (run && runOutputRef.current === run) setProblems(runProblems(run.text, run.language, run.report));
      if (atPrompt()) void collectSavedFiles();
    }, 250);
  }

  // eslint-disable-next-line no-control-regex
  const terminalTail = () => termTailRef.current.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
  /** True when the last command has finished and the terminal waits for the next. */
  const atPrompt = () => /(?:^|[\r\n])\$ $/.test(terminalTail());

  // What the programs in the terminal were given, to tell their changes to a
  // file from the person's own.
  function rememberSentFiles() {
    sentFilesRef.current = new Map(projectEntries.filter((e) => e.kind === "file").map((e) => [e.path, e.content]));
    return toSandboxFiles(projectEntries);
  }

  // A program finished: bring the files it saved into the project.
  const collectSavedFiles = useEffectEvent(async () => {
    const sessionId = termSessionRef.current;
    const projectId = activeProjectId;
    if (!sessionId) return;
    try {
      const res = await fetch("/api/terminal/changes", {
        method: "POST",
        headers: await terminalHeaders(),
        body: JSON.stringify({ sessionId }),
      });
      const data = (await res.json()) as { files?: ChangedFile[]; tooBig?: string[]; report?: string };
      if (termSessionRef.current !== sessionId) return;
      if (data.report) explainMemoryReport(data.report);
      if (currentAccessLevel === "read" || (!data.files?.length && !data.tooBig?.length)) return;
      placeSavedFiles(projectId, data.files ?? [], data.tooBig ?? []);
    } catch { /* the files stay in the terminal */ }
  });

  // The memory checker stops a C++ program without a word in the terminal.
  function explainMemoryReport(report: string) {
    const run = runOutputRef.current;
    if (run?.language !== "cpp") return;
    run.report = report;
    const found = runProblems(run.text, "cpp", report);
    setProblems(found);
    // The last mistake is the one that stopped it.
    const stopped = /ERROR: AddressSanitizer/.test(report);
    const first = stopped ? found.filter((p) => p.severity === "error").at(-1) : found.find((p) => /never deleted/.test(p.message));
    if (!first) return;
    const where = first.line ? `${first.path}, line ${first.line}: ` : "";
    writeToTerm(`\r\n\u001b[1m${stopped ? "Stopped. " : ""}${where}${first.tip || first.message}\u001b[0m\r\n$ `);
  }

  const placeSavedFiles = useEffectEvent((projectId: string, files: ChangedFile[], tooBig: string[]) => {
    if (projectId !== activeProjectId) return;
    const sent = sentFilesRef.current;
    const result = mergeProgramFiles(projectEntries, sent, files);
    const { saved, kept } = result;
    const left = [...result.unreadable, ...tooBig];
    if (saved.length) {
      setProjectEntries((current) => mergeProgramFiles(current, sent, files).entries);
      const added = result.entries.filter((e) => saved.includes(e.path));
      sentFilesRef.current = new Map([...sent, ...added.map((e) => [e.path, e.content] as const)]);
      if (userId && added.some((e) => isBinaryAssetPath(e.path))) {
        const pictures = added.filter((e) => e.kind === "file" && isBinaryAssetPath(e.path) && e.content);
        void uploadProjectAssets(projectId, pictures).catch(() => { /* a compile sends them again */ });
      }
    }
    const names = (list: string[]) => list.slice(0, 3).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");
    setCompileNotice([
      saved.length ? `Your program saved ${names(saved)}.` : "",
      kept.length ? `You changed ${names(kept)} while it ran, so your version was kept.` : "",
      left.length ? `${names(left)} can't be shown here, but it is still in the terminal.` : "",
    ].filter(Boolean).join(" "));
    if (saved.length) showToast(`Your program saved ${names(saved)}`, "success");
  });

  async function pollTerminal(sessionId: string) {
    if (termSessionRef.current !== sessionId) return;
    try {
      const res = await fetch("/api/terminal/poll", {
        method: "POST",
        headers: await terminalHeaders(),
        body: JSON.stringify({ sessionId, since: termSeenRef.current }),
      });
      if (res.status === 401) {
        // The sign-in session expired mid-run. Stop polling and say it once
        // instead of spamming "Sign in required" every poll.
        termSessionRef.current = null;
        termSeenRef.current = 0;
        setTermSessionId(null);
        setTermRunning(false);
        writeToTerm("\r\nSession expired — reload the page to sign in again.\r\n");
        return;
      }
      const data = (await res.json().catch(() => null)) as { running?: boolean; exitCode?: number; output?: string; next?: number; skipped?: number; error?: string } | null;
      if (!data || data.error) {
        if (data?.error && !String(data.error).includes("not found")) {
          writeToTerm(`\r\n${data.error}\r\n`);
        }
      } else {
        // If xterm isn't ready yet, keep the position so the next poll asks for
        // the same output again.
        if (data.output && xtermRef.current && termSessionRef.current === sessionId) {
          if (data.skipped) writeToTerm("\r\n[Some lines were printed too fast to show]\r\n");
          xtermRef.current.term.write(data.output);
          termSeenRef.current = data.next ?? 0;
          noteTerminalOutput(data.output);
        }
        if (!data.running) {
          termSessionRef.current = null;
          termSeenRef.current = 0;
          setTermSessionId(null);
          setTermRunning(false);
          return;
        }
      }
    } catch { /* transient poll error; keep polling */ }
    termPollTimerRef.current = setTimeout(() => void pollTerminal(sessionId), 120);
  }

  async function ensureTerminalSession(): Promise<string | null> {
    if (termSessionRef.current) return termSessionRef.current;
    // Single-flight: the Run button and the terminal panel's open effect can
    // both call this in the same tick. Share one in-flight spawn so we never
    // start two shells — the second session's output would otherwise be the
    // one displayed and the first Run would appear to do nothing (the classic
    // "have to click Run twice" symptom).
    if (termSessionPromiseRef.current) return termSessionPromiseRef.current;
    const promise = (async () => {
      setTerminalBusy(true);
      try {
        const res = await fetch("/api/terminal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            files: rememberSentFiles(),
            folders: projectEntries.filter((e) => e.kind === "folder").map((e) => e.path),
          }),
        });
        if (res.status === 401) {
          writeToTerm("\r\nSession expired — reload the page to sign in again.\r\n");
          return null;
        }
        const data = (await res.json().catch(() => null)) as { sessionId?: string; error?: string } | null;
        if (!data || data.error || !data.sessionId) {
          writeToTerm(`\r\n${data?.error || "Could not start the terminal."}\r\n`);
          return null;
        }
        termSessionRef.current = data.sessionId;
        termSeenRef.current = 0;
        termTailRef.current = "";
        setTermSessionId(data.sessionId);
        setTermRunning(true);
        termPollTimerRef.current = setTimeout(() => void pollTerminal(data.sessionId!), 120);
        return data.sessionId;
      } catch (error) {
        writeToTerm(`\r\nError: ${error instanceof Error ? error.message : "failed"}\r\n`);
        return null;
      } finally {
        setTerminalBusy(false);
        termSessionPromiseRef.current = null;
      }
    })();
    termSessionPromiseRef.current = promise;
    return promise;
  }

  async function openFromGithub() {
    if (!userId) {
      setCompileNotice("Sign in to open projects from GitHub.");
      return;
    }

    let repos: Array<{ name: string; full_name: string; default_branch: string; private: boolean }> = [];
    try {
      const res = await fetch("/api/github/repos");
      const data = (await res.json().catch(() => null)) as { repos?: typeof repos; error?: string } | null;
      if (!res.ok || !data) {
        if (data?.error?.includes("Connect GitHub")) {
          await githubSettings();
          return;
        }
        setCompileNotice(data?.error || "Could not list GitHub repositories.");
        return;
      }
      repos = data.repos || [];
    } catch {
      setCompileNotice("Could not reach GitHub.");
      return;
    }

    if (!repos.length) {
      setCompileNotice("No repositories found on your GitHub account.");
      return;
    }

    const options = repos
      .map((r) => `<option value="${r.full_name || r.name}">${r.name}${r.private ? " (private)" : ""}</option>`)
      .join("");

    const result = await fireSwal({
      title: "Open from GitHub",
      html: `
        <div style="text-align:left;display:flex;flex-direction:column;gap:10px">
          <label style="font-size:12px;font-weight:600;color:#e2e8f0">Repository</label>
          <select id="swal-gh-open-repo" class="swal2-input" style="background:#0f172a;color:#e2e8f0;border-color:#334155;width:100%">${options}</select>
          <p style="font-size:11px;color:#94a3b8">Files are copied into a new studio project. Images and other binary assets are skipped.</p>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: "Open",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#4ade80",
      cancelButtonColor: "#334155",
      background: "#1a1d2b",
      color: "#e2e8f0",
      position: "top",
      preConfirm: () => {
        const repo = (document.getElementById("swal-gh-open-repo") as HTMLSelectElement)?.value;
        return repo ? { repo } : false;
      },
    });

    if (!result.isConfirmed || !result.value) return;
    const fullName = (result.value as { repo: string }).repo;
    const repoName = fullName.includes("/") ? fullName.slice(fullName.lastIndexOf("/") + 1) : fullName;

    setCompileNotice(`Loading ${repoName} from GitHub...`);
    try {
      const res = await fetch(`/api/github/repo?repo=${encodeURIComponent(fullName)}`);
      const data = (await res.json().catch(() => null)) as { files?: Array<{ path: string; content: string }>; error?: string; truncated?: boolean } | null;
      if (!res.ok || !data?.files?.length) {
        throw new Error(data?.error || "Could not import this repository.");
      }

      const nextProjectId = makeProjectId();
      const entries: ProjectEntry[] = data.files.map((f) => ({ path: f.path, kind: "file" as const, content: f.content }));
      const editorMode: EditorMode = entries.some((e) => e.path.endsWith(".py"))
        ? "python"
        : entries.some((e) => e.path.endsWith(".cpp"))
          ? "cpp"
          : "latex";
      const defaultPath =
        entries.find((e) => /(^|\/)(main\.(tex|py|cpp))$/.test(e.path))?.path ||
        entries[0]?.path ||
        (editorMode === "python" ? "main.py" : editorMode === "cpp" ? "main.cpp" : "main.tex");
      const createdAt = new Date().toISOString();
      const snapshot: SavedProjectData = {
        id: nextProjectId,
        name: repoName,
        entries,
        selectedPath: defaultPath,
        lastCompileAt: "Not compiled yet",
        updatedAt: createdAt,
        editorMode,
      };

      persistProjectSnapshot(snapshot);
      queueServerProjectSync(snapshot);
      setSavedProjects((current) => [
        { id: nextProjectId, name: repoName, updatedAt: createdAt, type: editorMode },
        ...current.filter((item) => item.id !== nextProjectId),
      ]);

      if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);
      setActiveProjectId(nextProjectId);
      setProjectName(repoName);
      setProjectEntries(entries);
      setSelectedPath(defaultPath);
      setAddFileError("");
      setCompileBusy(false);
      setCompiledPdfBlob(null);
      setCompiledPdfUrl("");
      setCoverDataUrl("");
      setCompiledPdfFileName("compiled-main.pdf");
      setAiFixBusy(false);
      setAiFixError("");
      setAiFixSummary("");
      setAiFixSuggestions([]);
      setLastCompileAt("Not compiled yet");
      setEditorMode(editorMode);
      setCodeRunBusy(false);
      setCompileNotice(`Imported ${entries.length} file${entries.length !== 1 ? "s" : ""} from ${repoName}${data.truncated ? " (some binary/large files were skipped)" : ""}.`);
      trackStudioEvent("github-import", repoName);
      setWorkspaceScreen("editor");
    } catch (error) {
      const message = error instanceof Error ? error.message : "GitHub import failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    }
  }

  async function exportDocument(format: "docx" | "md") {
    const rootPath = rootDocument(editableFiles, activeEntry?.path);
    if (!rootPath || !rootPath.endsWith(".tex")) {
      setCompileNotice("Open a LaTeX file before exporting.");
      return;
    }
    setCompileNotice(`Exporting to ${format === "docx" ? "Word" : "Markdown"}...`);
    try {
      const res = await fetch("/api/export-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rootFile: rootPath, files: toSandboxFiles(writeResultsInto(projectEntries)), format }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Export failed.");
      }
      const blob = await res.blob();
      const name = format === "docx" ? `${projectName || "document"}.docx` : `${projectName || "document"}.md`;
      downloadBlob(blob, name);
      const notes = decodeURIComponent(res.headers.get("X-Export-Notes") ?? "");
      setCompileNotice(`Exported to ${name}.${notes ? ` ${notes}` : ""}`);
      trackStudioEvent("export", format);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Export failed.";
      setCompileNotice(message);
      appendPreviewError(message);
    }
  }

  /** Opens a project in the editor, fetching its files first if they are not
   *  here yet. Answers null when it could not be opened, or when another
   *  project was opened in the meantime. */
  function loadSavedProject(projectId: string): Promise<SavedProjectData | null> {
    if (openingRef.current?.id === projectId) return openingRef.current.done;
    const epoch = ++loadProjectEpochRef.current;
    openingRef.current = null;
    setOpeningProjectId("");
    const here = savedProjectSnapshots.find((project) => project.id === projectId);
    if (here) {
      showProject(here, epoch);
      return Promise.resolve(here);
    }
    if (!userId || accountSyncUnavailable) {
      setCompileNotice("Could not load this project. It may be corrupted or removed.");
      return Promise.resolve(null);
    }

    const before = activeProjectId;
    setOpeningProjectId(projectId);
    setCompileNotice("Opening your project…");
    const done = fetchFromAccount<{ project: SavedProjectData }>(`/${encodeURIComponent(projectId)}`, 120_000)
      .then(({ project }) => {
        // A project made or imported in the meantime stays in front.
        if (loadProjectEpochRef.current !== epoch || ![before, projectId].includes(openProjectId())) return null;
        keepOpenWork(projectId);
        setSavedProjectSnapshots((current) => [project, ...current.filter((p) => p.id !== project.id)].slice(0, LIST_LIMIT));
        showProject(project, epoch);
        return project;
      })
      .catch((error) => {
        if (loadProjectEpochRef.current !== epoch) return null;
        const message = error instanceof Error ? error.message : "Could not reach your account.";
        setCompileNotice(`Could not open the project: ${message}`);
        showToast("Could not open the project. Please try again.", "error");
        return null;
      })
      .finally(() => {
        if (loadProjectEpochRef.current !== epoch) return;
        openingRef.current = null;
        setOpeningProjectId("");
      });
    openingRef.current = { id: projectId, done };
    return done;
  }

  const openProjectId = useEffectEvent(() => activeProjectId);

  // Typing done in one project while the next one was loading.
  const keepOpenWork = useEffectEvent((nextId: string) => {
    if (activeProjectId === nextId || autoSaveStatus !== "unsaved" || !activeProjectId || !projectName.trim()) return;
    const snapshot = buildCurrentProjectSnapshot();
    persistProjectSnapshot(snapshot);
    queueServerProjectSync(snapshot);
  });

  const showProject = useEffectEvent((saved: SavedProjectData, epoch: number) => {
    if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);

    // Open the editor immediately with the snapshot's entries; recover image
    // bytes in the background so a slow asset store never delays the editor.
    setActiveProjectId(saved.id);
    setProjectName(saved.name);
    setProjectEntries(openEntries(saved));
    setSelectedPath(saved.selectedPath || "main.tex");
    setAddFileError("");
    setCompileBusy(false);
    setCompiledPdfBlob(null);
    setCompiledPdfUrl("");
    setCoverDataUrl(saved.coverDataUrl || "");
    setGithubRepo(saved.githubRepo || "");
    setGithubPushed(saved.githubPushed || {});
    setCompiledPdfFileName("compiled-main.pdf");
    setAiFixBusy(false);
    setAiFixError("");
    setAiFixSummary("");
    setAiFixSuggestions([]);
    setLastCompileAt(saved.lastCompileAt || "Not compiled yet");
    setEditorMode(saved.editorMode || (
      saved.entries?.some((e) => e.path.endsWith(".py")) ? "python"
      : saved.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
      : "latex"
    ));
    setProjectCourseId(saved.courseId ?? null);
    setCodeRunBusy(false);
    setCompileNotice(`Loaded project: ${saved.name}`);
    setWorkspaceScreen("editor");

    // Background rehydration of image bytes (so previews render and a compile
    // can re-upload). Guarded so a fast project-switch can't cross-apply.
    if (userId && !accountSyncUnavailable) {
      void rehydrateProjectAssets(saved.id, saved.entries).then((entries) => {
        if (loadProjectEpochRef.current !== epoch) return;
        // Only fill in the images. The text may have been edited meanwhile.
        setProjectEntries((current) =>
          current.map((e) => {
            if (e.kind !== "file" || e.content || !isBinaryAssetPath(e.path)) return e;
            return entries.find((loaded) => loaded.path === e.path) ?? e;
          })
        );
        setSavedProjectSnapshots((prev) =>
          prev.map((p) => (p.id === saved.id ? { ...p, entries } : p))
        );
        warnOnUnrecoverableAssets(entries, "Loaded project.");
      }).catch(() => {
        // rehydration is best-effort; the snapshot's entries are already shown
      });
    }
  });

  async function deleteSavedProject(projectId: string) {
    const target = savedProjects.find((item) => item.id === projectId);
    if (!target) return;
    const confirmed = await confirmModal(
      "Delete project?",
      `Delete saved project "${target.name}"? This cannot be undone.`,
      "Delete",
      true
    );
    if (!confirmed) return;

    deletedProjectsRef.current.add(projectId);
    queueServerProjectDeletion(projectId);

    const nextSnapshots = savedProjectSnapshots.filter((project) => project.id !== projectId);
    setSavedProjectSnapshots(nextSnapshots);
    if (!userId) {
      const guestProjects = nextSnapshots.slice(0, GUEST_PROJECT_LIMIT);
      void persistJson("wiserfiles-guest-projects", JSON.stringify(guestProjects)).catch(() => { /* deliberately silent: best-effort */ });
      try {
        localStorage.setItem("wiserfiles-guest-projects", JSON.stringify(guestProjects));
      } catch {}
    }

    setSavedProjects((current) => {
      const nextProjects = current.filter((item) => item.id !== projectId);

      if (projectId === activeProjectId) {
        if (nextSnapshots.length) {
          const fallback = nextSnapshots[0];
          setActiveProjectId(fallback.id);
          setProjectName(fallback.name);
          setProjectEntries(fallback.entries);
          setSelectedPath(fallback.selectedPath || "main.tex");
          setLastCompileAt(fallback.lastCompileAt || "Not compiled yet");
          setEditorMode(fallback.editorMode || (
            fallback.entries?.some((e) => e.path.endsWith(".py")) ? "python"
            : fallback.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
            : "latex"
          ));
          setProjectCourseId(fallback.courseId ?? null);
        } else {
          setActiveProjectId("");
          setProjectName("");
          setProjectEntries([]);
          setSelectedPath("main.tex");
          setLastCompileAt("Not compiled yet");
          setProjectCourseId(null);
          setWorkspaceScreen("projects");
        }
      }

      return nextProjects;
    });
    setCompileNotice(`Deleted saved project: ${target.name}`);

    if (projectId === activeProjectId) {
      setWorkspaceScreen("projects");
    }
  }

  async function renameSavedProject(projectId: string) {
    const target = savedProjects.find((item) => item.id === projectId);
    const currentName = target?.name ?? (projectId === activeProjectId ? projectName : "");
    if (!currentName) return;

    const nextName = await promptModal("Rename project", "Project name", currentName, "Rename");
    if (!nextName || nextName === currentName) return;

    const updatedAt = new Date().toISOString();

    if (target) {
      setSavedProjects((current) =>
        current.map((item) => (item.id === projectId ? { ...item, name: nextName, updatedAt } : item))
      );

      const snapshot = savedProjectSnapshots.find((project) => project.id === projectId) || null;
      if (snapshot) {
        const nextSnapshot = {
          ...snapshot,
          name: nextName,
          updatedAt,
        };
        persistProjectSnapshot(nextSnapshot);
        queueServerProjectSync(nextSnapshot);
      } else if (userId) {
        // Its files are not here, so only the name is sent.
        fetchFromAccount(`/${encodeURIComponent(projectId)}`, 20_000, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: nextName }),
        }).catch(() => {
          setSavedProjects((current) => current.map((item) => (item.id === projectId ? target : item)));
          showToast("Could not rename the project. Please try again.", "error");
        });
      }
    }

    if (projectId === activeProjectId) {
      setProjectName(nextName);
      setCompileNotice(`Renamed project to ${nextName}.`);
    }
  }

  function setFileContent(path: string, change: (content: string) => string) {
    setProjectEntries((current) =>
      current.map((entry) => {
        if (entry.path !== path || entry.kind !== "file") return entry;
        const content = change(entry.content);
        return content === entry.content ? entry : { ...entry, content };
      })
    );
  }

  /** Opens a project's files, with any typing that never got saved put back. */
  function openEntries(project: { id: string; entries: ProjectEntry[]; updatedAt?: string }): ProjectEntry[] {
    const draft = readDraft(localStorage, userId || "guest", project.id);
    const { entries, restored } = applyDraft(project.entries, project.updatedAt, draft);
    openedRef.current = {
      projectId: project.id,
      updatedAt: project.updatedAt || "",
      files: Object.fromEntries(project.entries.filter((e) => e.kind === "file").map((e) => [e.path, e.content])),
    };
    unsavedRef.current = { projectId: project.id, files: Object.fromEntries(restored.map((path) => [path, draft!.files[path]])) };
    if (restored.length) showToast("Your unsaved changes are back.", "success");
    return entries;
  }

  function flushDraft() {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = null;
    const { projectId, files } = unsavedRef.current;
    if (projectId) writeDraft(localStorage, { user: userId || "guest", projectId, savedAt: new Date().toISOString(), files });
  }

  /** After a save, forget the drafts of the files that were in it. */
  function clearSavedDrafts(snapshot: SavedProjectData) {
    if (unsavedRef.current.projectId !== snapshot.id) return;
    for (const e of snapshot.entries) if (unsavedRef.current.files[e.path] === e.content) delete unsavedRef.current.files[e.path];
    flushDraft();
  }

  function updateActiveFile(nextContent: string) {
    if (!activeEntry || nextContent === activeEntry.content) return;
    if (unsavedRef.current.projectId !== activeProjectId) unsavedRef.current = { projectId: activeProjectId, files: {} };
    unsavedRef.current.files[activeEntry.path] = nextContent;
    if (!draftTimerRef.current) draftTimerRef.current = setTimeout(flushDraft, 300);

    setProjectEntries((current) =>
      current.map((entry) =>
        entry.path === activeEntry.path && entry.kind === "file"
          ? { ...entry, content: nextContent }
          : entry
      )
    );
    setAutoSaveStatus("unsaved");
  }

  // The editor keeps a separate undo history for each file.
  function runEditorCommand(command: (view: EditorView) => boolean) {
    const view = editorViewRef.current;
    if (!view) return;
    command(view);
    view.focus();
  }
  const undo = () => runEditorCommand(editorUndo);
  const redo = () => runEditorCommand(editorRedo);

  function editSelectAll() {
    const textarea = editorRef.current;
    if (!textarea) return;
    textarea.focus();
    textarea.setSelectionRange(0, activeSource.length);
  }

  function getSelectedText(): string {
    const textarea = editorRef.current;
    const start = textarea?.selectionStart ?? 0;
    const end = textarea?.selectionEnd ?? start;
    return activeSource.slice(start, end);
  }

  async function editCopy() {
    const selected = getSelectedText();
    if (!selected) return;
    try { await navigator.clipboard.writeText(selected); } catch {}
    setCompileNotice("Copied selection.");
  }

  async function editCut() {
    const selected = getSelectedText();
    if (!selected) return;
    try { await navigator.clipboard.writeText(selected); } catch {}
    const textarea = editorRef.current;
    const start = textarea?.selectionStart ?? 0;
    const end = textarea?.selectionEnd ?? start;
    const nextText = activeSource.slice(0, start) + activeSource.slice(end);
    updateActiveFile(nextText);
    setCompileNotice("Cut selection.");
  }

  async function editPaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const textarea = editorRef.current;
      const start = textarea?.selectionStart ?? activeSource.length;
      const end = textarea?.selectionEnd ?? start;
      const nextText = activeSource.slice(0, start) + text + activeSource.slice(end);
      updateActiveFile(nextText);
      setCompileNotice("Pasted.");
    } catch {
      setCompileNotice("Paste failed — use Ctrl+V in the editor.");
    }
  }

  const toggleLineComment = () => runEditorCommand(toggleComment);
  const indentSelection = () => runEditorCommand(indentMore);
  const outdentSelection = () => runEditorCommand(indentLess);
  const duplicateLine = () => runEditorCommand(copyLineDown);

  function createProjectFromTemplate(template: ResearchTemplate) {
    if (!userId && savedProjects.length >= GUEST_PROJECT_LIMIT) {
      setCompileNotice("Guest limit reached: sign in to create more than 5 projects.");
      void fireSwal({
        title: "Project limit reached",
        html: `Guest users can save up to ${GUEST_PROJECT_LIMIT} projects.
          <a href="#" onclick="window.Clerk && window.Clerk.openSignIn && window.Clerk.openSignIn(); return false;" style="color:#0f766e;font-weight:600">Sign in</a>
          or
          <a href="#" onclick="window.Clerk && window.Clerk.openSignUp && window.Clerk.openSignUp(); return false;" style="color:#0f766e;font-weight:600">create an account</a>
          to continue creating projects.`,
        icon: "info",
        confirmButtonText: "OK",
        confirmButtonColor: "#0f766e",
        background: "#ffffff",
        position: "top",
      });
      return;
    }
    const nextProjectId = makeProjectId();
    const name = template.name;
    const createdAt = new Date().toISOString();
    const defaultPath = template.entries.find((e) => e.kind === "file")?.path || "main.tex";
    const detectedMode: EditorMode = template.slug.startsWith("python-") ? "python" : template.slug.startsWith("cpp-") ? "cpp" : "latex";
    const snapshot: SavedProjectData = {
      id: nextProjectId,
      name,
      entries: template.entries.map((e) =>
        e.kind === "file" ? { ...e, content: e.content.replace(/\{today\}/g, getTodayString()) } : e
      ),
      selectedPath: defaultPath,
      lastCompileAt: "Not compiled yet",
      updatedAt: createdAt,
      editorMode: detectedMode,
    };
    persistProjectSnapshot(snapshot);
    queueServerProjectSync(snapshot);
    setSavedProjects((current) => [
      { id: nextProjectId, name, updatedAt: createdAt, type: detectedMode },
      ...current.filter((item) => item.id !== nextProjectId),
    ]);
    if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);
    setActiveProjectId(nextProjectId);
    setProjectName(name);
    setProjectEntries(snapshot.entries);
    setSelectedPath(defaultPath);
    setAddFileError("");
    setCompileBusy(false);
    setCompiledPdfBlob(null);
    setCompiledPdfUrl("");
    setCoverDataUrl("");
    setCompiledPdfFileName("compiled-main.pdf");
    setAiFixBusy(false);
    setAiFixError("");
    setAiFixSummary("");
    setAiFixSuggestions([]);
    setLastCompileAt("Not compiled yet");
    setEditorMode(detectedMode);
    setCodeRunBusy(false);
    setCompileNotice(`Created project from "${template.name}" template.`);
    setWorkspaceScreen("editor");
  }

  async function addProjectFile() {
    const normalized = newPath.trim();
    if (!normalized) {
      setAddFileError("Enter a file path.");
      return;
    }

    const exists = projectEntries.some((entry) => entry.path === normalized);
    if (exists) {
      setAddFileError("A file or folder with this path already exists.");
      return;
    }

    const isFolder = normalized.endsWith("/");
    const folderSeeds = new Set<string>();
    const seedSource = isFolder ? normalized : normalized.slice(0, Math.max(0, normalized.lastIndexOf("/") + 1));
    if (seedSource) {
      const parts = seedSource.split("/").filter(Boolean);
      let cursor = "";
      for (const part of parts) {
        cursor += `${part}/`;
        folderSeeds.add(cursor);
      }
    }

    const nextEntries: ProjectEntry[] = [];
    for (const folderPath of folderSeeds) {
      if (!projectEntries.some((entry) => entry.path === folderPath)) {
        nextEntries.push({ path: folderPath, kind: "folder", content: "" });
      }
    }

    nextEntries.push({
      path: normalized,
      kind: isFolder ? "folder" : "file",
      content: isFolder ? "" : nextTemplateFor(normalized, editorMode),
    });

    setProjectEntries((current) => [...current, ...nextEntries]);
    if (!isFolder) setSelectedPath(normalized);
    setNewPath("");
    setAddFileError("");
  }

  function createNewProject(source: "fresh" | "zip" = "fresh") {
    if (!userId && savedProjects.length >= GUEST_PROJECT_LIMIT) {
      setCompileNotice("Guest limit reached: sign in to create more projects.");
      void fireSwal({
        title: "Project limit reached",
        html: `Guest users can save up to ${GUEST_PROJECT_LIMIT} projects. <a href="#" onclick="window.Clerk && window.Clerk.openSignIn && window.Clerk.openSignIn(); return false;" style="color:#0f766e;font-weight:600">Sign in</a> or <a href="#" onclick="window.Clerk && window.Clerk.openSignUp && window.Clerk.openSignUp(); return false;" style="color:#0f766e;font-weight:600">create an account</a> to continue.`,
        icon: "info",
        confirmButtonText: "OK",
        confirmButtonColor: "#0f766e",
        background: "#ffffff",
        position: "top",
      });
      return;
    }
    setNewProjectSource(source);
    setNewProjectZip(null);
    setNewProjectName("");
    setNewProjectType("python");
    setNewProjectTemplate("");
    setNewProjectError("");
    setNewProjectCourseId(null);
    setNewProjectOpen(true);
  }

  function chooseZip(file: File | undefined) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setNewProjectError("Choose a file that ends in .zip.");
      return;
    }
    setNewProjectZip(file);
    setNewProjectError("");
    if (newProjectName.trim() && newProjectName !== newProjectZip?.name.replace(/\.zip$/i, "")) return;
    const stem = file.name.replace(/\.zip$/i, "").trim() || "Imported project";
    let name = stem;
    for (let n = 2; savedProjects.some((p) => p.name === name); n += 1) name = `${stem} ${n}`;
    setNewProjectName(name);
  }

  async function finishCreateProject() {
    if (newProjectSource === "zip" && !newProjectZip) {
      setNewProjectError("Choose a ZIP file first.");
      return;
    }
    const name = newProjectName.trim();
    if (!name) {
      setNewProjectError("Enter a project name.");
      return;
    }
    if (savedProjects.some((p) => p.name === name)) {
      setNewProjectError(`A project named "${name}" already exists. Use a different name, or open the existing one.`);
      return;
    }
    if (newProjectSource === "zip" && newProjectZip) {
      const problem = await importProjectFromZip(newProjectZip, { name, courseId: newProjectCourseId ?? null });
      if (problem) setNewProjectError(problem);
      else setNewProjectOpen(false);
      return;
    }
    const type = newProjectType;
    const templateSlug = newProjectTemplate;

    const nextProjectId = makeProjectId();
    const template = templateSlug ? getTemplateBySlug(templateSlug) : null;
    const freshEntries = template
      ? template.entries.map((e) => (e.kind === "file" ? { ...e, content: e.content.replace(/\{today\}/g, getTodayString()) } : e))
      : createFreshProjectEntries(name, type);
    const templateMainFile = template?.entries.find((e) => e.kind === "file")?.path;
    const defaultPath = templateMainFile
      || (type === "python" ? "main.py" : type === "cpp" ? "main.cpp" : "main.tex");
    const createdAt = new Date().toISOString();
    const snapshot: SavedProjectData = {
      id: nextProjectId,
      name,
      entries: freshEntries,
      selectedPath: defaultPath,
      lastCompileAt: "Not compiled yet",
      updatedAt: createdAt,
      editorMode: type,
      courseId: newProjectCourseId ?? null,
    };

    persistProjectSnapshot(snapshot);
    queueServerProjectSync(snapshot);
    setSavedProjects((current) => [
      { id: nextProjectId, name, updatedAt: createdAt, type },
      ...current.filter((item) => item.id !== nextProjectId),
    ]);

    if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);
    setActiveProjectId(nextProjectId);
    setProjectName(name);
    setProjectEntries(freshEntries);
    setSelectedPath(defaultPath);
    setAddFileError("");
    setCompileBusy(false);
    setCompiledPdfBlob(null);
    setCompiledPdfUrl("");
    setCoverDataUrl("");
    setCompiledPdfFileName("compiled-main.pdf");
    setAiFixBusy(false);
    setAiFixError("");
    setAiFixSummary("");
    setAiFixSuggestions([]);
    setLastCompileAt("Not compiled yet");
    setEditorMode(type);
    setProjectCourseId(newProjectCourseId ?? null);
    setCodeRunBusy(false);
    setCompileNotice("New project created and saved. Add files and compile when ready.");
    trackStudioEvent("project-create", type);
    setWorkspaceScreen("editor");
    setNewProjectOpen(false);
  }

  function renderNewProjectDialog() {
    const templatesForType = RESEARCH_TEMPLATES.filter((t) =>
      newProjectType === "python"
        ? t.slug.startsWith("python-")
        : newProjectType === "cpp"
          ? t.slug.startsWith("cpp-")
          : !t.slug.startsWith("python-") && !t.slug.startsWith("cpp-")
    );
    return (
      <Dialog open={newProjectOpen} onOpenChange={(open) => { setNewProjectOpen(open); if (!open) setNewProjectError(""); }}>
        <DialogContent className="studio-new-project sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New Project</DialogTitle>
            <DialogDescription>
              Start fresh, or bring in a project you already have.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1 rounded-lg p-1" style={{ background: "var(--surface-soft, #f1f5f9)" }}>
              {([["fresh", "Start fresh"], ["zip", "Import a project"]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={newProjectSource === value}
                  onClick={() => { setNewProjectSource(value); setNewProjectError(""); }}
                  className="rounded-md px-3 py-2 text-sm font-semibold transition"
                  style={newProjectSource === value
                    ? { background: "var(--surface, #fff)", color: "var(--foreground)", boxShadow: "0 1px 3px rgba(15, 23, 42, 0.14)" }
                    : { color: "var(--muted)" }}
                >
                  {label}
                </button>
              ))}
            </div>

            {newProjectSource === "zip" ? (
              <label
                className="block cursor-pointer rounded-lg border-2 border-dashed px-4 py-7 text-center text-sm focus-within:outline focus-within:outline-2"
                style={{ borderColor: newProjectZip ? "var(--accent)" : "var(--border)" }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); chooseZip(e.dataTransfer.files[0]); }}
              >
                <input type="file" accept=".zip,application/zip" className="sr-only" onChange={(e) => { chooseZip(e.target.files?.[0]); e.currentTarget.value = ""; }} />
                <span className="block font-semibold">{newProjectZip ? newProjectZip.name : "Choose a ZIP file, or drop it here"}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {newProjectZip ? "Click to choose a different file" : "Moving from another editor? Download your project there as a ZIP, then add it here."}
                </span>
              </label>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="new-project-name">Project name</Label>
              <Input
                id="new-project-name"
                value={newProjectName}
                onChange={(e) => { setNewProjectName(e.target.value); setNewProjectError(""); }}
                placeholder="My Research Project"
                autoFocus={newProjectSource === "fresh"}
              />
              {newProjectError ? (
                <p className="text-xs font-semibold text-[var(--danger)]">{newProjectError}</p>
              ) : null}
            </div>

            {newProjectSource === "fresh" ? (
            <>
            <div className="space-y-1.5">
              <Label>Project type</Label>
              <div className="grid grid-cols-3 gap-2">
                {(["latex", "python", "cpp"] as EditorMode[]).map((mode) => {
                  const selected = newProjectType === mode;
                                    return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => { setNewProjectType(mode); setNewProjectTemplate(""); }}
                      className="rounded-lg border px-3 py-2 text-sm font-semibold transition"
                      style={{
                        borderColor: selected ? "var(--accent)" : "var(--border)",
                        background: selected ? "var(--accent-50)" : "transparent",
                        color: "var(--foreground)",
                      }}
                    >
                      {mode === "latex" ? "LaTeX" : mode === "python" ? "Python" : "C++"}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Start from a template</Label>
              <div className="grid max-h-52 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setNewProjectTemplate("")}
                  className="rounded-lg border px-3 py-2 text-left text-sm transition"
                  style={{
                    borderColor: newProjectTemplate === "" ? "var(--accent, #1e40af)" : "var(--border, #cbd5e1)",
                    background: newProjectTemplate === "" ? "var(--accent-50, #eff6ff)" : "transparent",
                  }}
                >
                  <span className="font-semibold">Blank project</span>
                  <span className="mt-0.5 block text-xs opacity-70">No template — start from scratch.</span>
                </button>
                {templatesForType.map((t) => {
                  const selected = newProjectTemplate === t.slug;
                  return (
                    <button
                      key={t.slug}
                      type="button"
                      onClick={() => setNewProjectTemplate(t.slug)}
                      className="rounded-lg border px-3 py-2 text-left text-sm transition"
                      style={{
                        borderColor: selected ? "var(--accent, #1e40af)" : "var(--border, #cbd5e1)",
                        background: selected ? "var(--accent-50, #eff6ff)" : "transparent",
                      }}
                    >
                      <span className="font-semibold">{t.name}</span>
                      <span className="mt-0.5 block text-xs opacity-70">{t.description}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            </>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="new-project-course">Course (optional)</Label>
              <select
                id="new-project-course"
                value={newProjectCourseId ?? ""}
                onChange={(e) => setNewProjectCourseId(e.target.value ? Number(e.target.value) : null)}
                className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="">Unassigned</option>
                {myCourses.map((c) => (
                  <option key={c.id} value={c.id}>{c.code} · {c.title}{c.timing?.name ? `, ${c.timing.name}` : ""}</option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">Tag this project to one of your courses.</p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setNewProjectOpen(false)}>Cancel</Button>
            <Button disabled={importBusy} onClick={() => void finishCreateProject()}>{importBusy ? "Importing…" : "Create project"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  function openProjectsBoard() {
    navigateScreen("projects");
  }

  function navigateScreen(screen: "projects" | "editor" | "learn") {
    setWorkspaceScreen(screen);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("view", screen);
      window.history.replaceState({}, "", url);
    }
  }

  function navigateContests() {
    // Open the Challenges/Contests dialog on the current screen — do not force
    // the editor open; the user may just close the dialog.
    void openChallengesPanel("cohorts");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("view", "contests");
      window.history.replaceState({}, "", url);
    }
  }

  function navigateCourses() {
    document.getElementById("courses")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function toggleProjectSwitcher() {
    setProjectSwitcherOpen((open) => !open);
  }

  async function renameProjectEntry(targetPath: string) {
    const target = projectEntries.find((entry) => entry.path === targetPath);
    if (!target) return;

    const suggested = target.path;
    const normalized = await promptModal("Rename file or folder", "Path", suggested, "Rename");
    if (!normalized || normalized === target.path) return;

    const folderRename = target.kind === "folder";
    const nextBase = folderRename && !normalized.endsWith("/") ? `${normalized}/` : normalized;

    const conflict = projectEntries.some((entry) => {
      if (entry.path === target.path) return false;
      if (!folderRename) return entry.path === nextBase;
      return entry.path === nextBase || entry.path.startsWith(nextBase);
    });

    if (conflict) {
      setAddFileError("Rename target conflicts with existing files or folders.");
      return;
    }

    setProjectEntries((current) =>
      current.map((entry) => {
        if (!folderRename) {
          return entry.path === target.path ? { ...entry, path: nextBase } : entry;
        }

        if (entry.path === target.path || entry.path.startsWith(target.path)) {
          const suffix = entry.path.slice(target.path.length);
          return { ...entry, path: `${nextBase}${suffix}` };
        }

        return entry;
      })
    );

    // Store the pictures under their new names before the old ones go.
    const moved = projectEntries.filter((e) => e.kind === "file" && e.content && isBinaryAssetPath(e.path)
      && (folderRename ? e.path.startsWith(target.path) : e.path === target.path));
    if (userId && activeProjectId && moved.length) {
      const projectId = activeProjectId;
      void uploadProjectAssets(projectId, moved.map((e) => ({ path: `${nextBase}${e.path.slice(target.path.length)}`, content: e.content })))
        .then(() => removeStoredPictures(projectId, moved.map((e) => e.path)))
        .catch(() => { /* the next compile sends them; the old ones stay until then */ });
    }

    setSelectedPath((current) => {
      if (!folderRename) {
        return current === target.path ? nextBase : current;
      }
      if (current === target.path || current.startsWith(target.path)) {
        const suffix = current.slice(target.path.length);
        return `${nextBase}${suffix}`;
      }
      return current;
    });
    setAddFileError("");
  }

  function moveEntry(sourcePath: string, targetFolderPath: string) {
    const target = projectEntries.find((entry) => entry.path === sourcePath);
    if (!target) return;

    const base = sourcePath.split("/").filter(Boolean).pop() || sourcePath;
    const folderPrefix = targetFolderPath ? `${targetFolderPath.replace(/\/+$/, "")}/` : "";
    const isFolder = target.kind === "folder";
    const nextBase = `${folderPrefix}${base}${isFolder ? "/" : ""}`;

    if (nextBase === sourcePath) return;

    // Never move a folder into itself or one of its descendants.
    if (isFolder && (targetFolderPath === sourcePath || targetFolderPath.startsWith(sourcePath))) {
      setAddFileError("Cannot move a folder into itself or a subfolder.");
      return;
    }

    const conflict = projectEntries.some((entry) => {
      if (entry.path === sourcePath) return false;
      if (!isFolder) return entry.path === nextBase;
      return entry.path === nextBase || entry.path.startsWith(nextBase);
    });
    if (conflict) {
      setAddFileError("A file or folder with that name already exists there.");
      return;
    }

    setProjectEntries((current) =>
      current.map((entry) => {
        if (!isFolder) {
          return entry.path === sourcePath ? { ...entry, path: nextBase } : entry;
        }
        if (entry.path === sourcePath || entry.path.startsWith(sourcePath)) {
          const suffix = entry.path.slice(sourcePath.length);
          return { ...entry, path: `${nextBase}${suffix}` };
        }
        return entry;
      })
    );

    setSelectedPath((current) => {
      if (!isFolder) return current === sourcePath ? nextBase : current;
      if (current === sourcePath || current.startsWith(sourcePath)) {
        const suffix = current.slice(sourcePath.length);
        return `${nextBase}${suffix}`;
      }
      return current;
    });
    setOpenTabs((tabs) =>
      tabs.map((p) => {
        if (!isFolder) return p === sourcePath ? nextBase : p;
        if (p === sourcePath || p.startsWith(sourcePath)) {
          return `${nextBase}${p.slice(sourcePath.length)}`;
        }
        return p;
      })
    );
    setAddFileError("");
    setAutoSaveStatus("unsaved");
    showToast(`Moved ${base} to ${targetFolderPath ? targetFolderPath.replace(/\/+$/, "") : "root"}`, "success");
  }

  async function showProjectEntryActions(entry: ProjectEntry) {
    const action = await projectEntryActionSheet(entry);
    if (action.isConfirmed) {
      if (entry.kind === "file") {
        setSelectedPath(entry.path);
      }
      return;
    }

    if (action.isDenied) {
      await renameProjectEntry(entry.path);
      return;
    }

    if (action.dismiss === "cancel") {
      await deleteProjectEntry(entry.path);
    }
  }

  async function deleteProjectEntry(targetPath: string) {
    const target = projectEntries.find((entry) => entry.path === targetPath);
    if (!target) return;

    const childCount =
      target.kind === "folder"
        ? projectEntries.filter((e) => e.path !== target.path && e.path.startsWith(target.path + "/")).length
        : 0;
    const description =
      target.kind === "folder" && childCount > 0
        ? `Delete folder "${target.path}" and its ${childCount} item${childCount === 1 ? "" : "s"}? This cannot be undone.`
        : `Delete "${target.path}"? This cannot be undone.`;

    const confirmed = await confirmModal("Delete file or folder?", description, "Delete", true);
    if (!confirmed) return;

    const nextEntries = projectEntries.filter((entry) => {
      if (target.kind === "file") {
        return entry.path !== target.path;
      }
      return !(entry.path === target.path || entry.path.startsWith(target.path));
    });

    const nextFiles = nextEntries.filter((entry) => entry.kind === "file");
    if (!nextFiles.length) {
      setAddFileError("At least one file must remain in the project.");
      return;
    }

    setProjectEntries(nextEntries);
    void removeStoredPictures(activeProjectId, projectEntries
      .filter((e) => e.kind === "file" && isBinaryAssetPath(e.path) && !nextEntries.includes(e))
      .map((e) => e.path));
    if (!nextEntries.some((entry) => entry.path === selectedPath && entry.kind === "file")) {
      setSelectedPath(nextFiles[0].path);
    }
    setAddFileError("");
  }

  async function runCodeInTerminal() {
    const started = Date.now();
    if (!activeEntry) {
      setCompileNotice("No file selected to run.");
      return;
    }
    const code = activeEntry.content;
    if (!code.trim()) {
      setCompileNotice("Code file is empty.");
      return;
    }

    const lang: "python" | "cpp" = activeEntry.path.endsWith(".py") ? "python"
      : /\.(cpp|cc|cxx|c|h|hpp)$/i.test(activeEntry.path) || editorMode === "cpp" ? "cpp"
      : "python";
    const command = runCommandFor(activeEntry, projectEntries, lang, checkMemory);
    const wantsInput = readsInput(code, lang);
    termWantsFocusRef.current = wantsInput;
    setTermAsks(wantsInput);

    setCodeRunBusy(true);
    try {
      setTerminalOpen(true);
      if (isPhone) showOnPhone("output");
      const sessionExisted = Boolean(termSessionRef.current);
      const sessionId = await ensureTerminalSession();
      if (!sessionId) return;

      // Give a freshly-spawned PTY a moment to start so the first command isn't
      // lost (the shell isn't ready to read stdin immediately).
      if (!sessionExisted) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      // Re-sync the latest files into the session's working dir (the session
      // may have been started earlier, before these edits).
      await fetch("/api/terminal/files", {
        method: "POST",
        headers: await terminalHeaders(),
        body: JSON.stringify({
          sessionId,
          files: rememberSentFiles(),
          folders: projectEntries.filter((e) => e.kind === "folder").map((e) => e.path),
        }),
      }).catch(() => {});

      const send = async (data: string) => fetch("/api/terminal/stdin", {
        method: "POST",
        headers: await terminalHeaders(),
        body: JSON.stringify({ sessionId, data }),
      }).catch(() => {});
      // A program from the last run may still be waiting for input. Stop it, or
      // it would read this command as its input.
      if (sessionExisted && terminalTail() && !atPrompt()) {
        await send("\u0003");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      runOutputRef.current = { language: lang, text: "" };
      setProblems([]);
      setProblemsHidden(false);
      await send(command + "\r");
      // Programs that ask for input get the keyboard. Otherwise stay in the code.
      if (wantsInput) xtermRef.current?.term.focus();

      setCompileNotice(`Running ${lang} code in the terminal.`);
      trackStudioEvent("run-code", lang, Date.now() - started);
    } catch (runError) {
      setCompileNotice(runError instanceof Error ? runError.message : "Code execution failed.");
    } finally {
      setCodeRunBusy(false);
    }
  }

  // Runs the Python files the paper takes results from, if they or their data
  // have changed. Returns the project to compile, and null if it was stopped.
  async function refreshResults(rootPath: string, signal: AbortSignal, options: { force: boolean; quiet: boolean }) {
    const same = { entries: projectEntries, problems: [] as Problem[], note: "" };
    const plan = planLiveResults(projectEntries);
    if (!plan) return same;
    const problems = plan.problems;
    if (!plan.scripts.length || currentAccessLevel === "read") return { ...same, problems };
    if (liveInputsRef.current.projectId !== activeProjectId) liveInputsRef.current = { projectId: activeProjectId, done: "", failed: "" };
    const seen = liveInputsRef.current;
    // Figures made before Studio kept track are taken as up to date.
    const last = plan.recorded ?? (seen.done || plan.inputs);
    const fresh = !plan.incomplete && last === plan.inputs;
    if (fresh && !seen.done) seen.done = plan.inputs;
    if (!options.force && (fresh || (options.quiet && seen.failed === plan.inputs))) return { ...same, problems };

    const names = plan.scripts.map((script) => script.path).join(", ");
    setCompileNotice(`Running ${names} for the latest results…`);
    const sent = new Map(projectEntries.filter((e) => e.kind === "file").map((e) => [e.path, e.content]));
    let answer: LiveAnswer & { files?: ChangedFile[]; error?: string };
    try {
      const res = await fetch("/api/live-results", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scripts: plan.scripts, folders: plan.folders, files: toSandboxFiles(projectEntries) }),
        signal,
      });
      answer = (await res.json().catch(() => null)) ?? { error: "The code could not be run." };
    } catch {
      if (signal.aborted) return null;
      answer = { error: "The code could not be run." };
    }
    const failed = answer.failed ?? [];
    if (answer.error || failed.length) seen.failed = plan.inputs;
    if (answer.error) return { ...same, problems, note: `${answer.error} The paper shows the earlier results.` };
    const merge = (current: ProjectEntry[]) => {
      const { entries: withFiles, saved } = mergeProgramFiles(current, sent, answer.files ?? []);
      return applyResults(withFiles, rootPath, plan, answer, saved) as ProjectEntry[];
    };
    const entries = merge(projectEntries);
    // Typing done while the code ran is kept: the results are added to it.
    setProjectEntries((current) => (current === projectEntries ? entries : merge(current)));
    lastCompiledEntriesRef.current = entries;
    seen.done = planLiveResults(entries)?.inputs ?? plan.inputs;
    for (const { path, key, error } of failed) {
      const at = key ? null : runProblems(error, "python")[0];
      problems.push(at ? { ...at, path: at.path ?? path } : { path, line: null, severity: "warning", message: error.trim().split("\n").at(-1) ?? error, tip: "" });
    }
    return {
      entries,
      problems,
      note: failed.length ? `Some results could not be updated from ${[...new Set(failed.map((f) => f.path))].join(", ")}, so the paper shows the earlier ones.` : `Results updated from ${names}.`,
    };
  }

  async function compileProject(options: { quiet?: boolean } = {}) {
    const started = Date.now();
    lastCompiledEntriesRef.current = projectEntries;
    // Guest compile quota: allow 10 free compiles per hour, then prompt sign-in.
    if (!userId) {
      const GUEST_COMPILE_LIMIT = 10;
      const GUEST_COMPILE_WINDOW_MS = 60 * 60 * 1000;
      let timestamps: number[] = [];
      try {
        timestamps = JSON.parse(localStorage.getItem("wiserfiles-guest-compiles") || "[]");
        if (!Array.isArray(timestamps)) timestamps = [];
      } catch { timestamps = []; }
      const now = Date.now();
      timestamps = timestamps.filter((t) => typeof t === "number" && now - t < GUEST_COMPILE_WINDOW_MS);
      if (timestamps.length >= GUEST_COMPILE_LIMIT) {
        await fireSwal({
          title: "Compile limit reached",
          html: `You've used your ${GUEST_COMPILE_LIMIT} free compiles this hour.
            <a href="#" onclick="window.Clerk && window.Clerk.openSignIn && window.Clerk.openSignIn(); return false;" style="color:#0f766e;font-weight:600">Sign in</a>
            for unlimited compiling.`,
          icon: "info",
          confirmButtonText: "OK",
          confirmButtonColor: "#4ade80",
          background: "#1a1d2b",
          color: "#e2e8f0",
          position: "top",
        });
        return;
      }
    }

    // Detect code mode from file extension (belt-and-suspenders — works even if editorMode state hasn't updated)
    const activeMode = activeEntry?.path?.endsWith(".py") ? "python"
      : activeEntry?.path?.endsWith(".cpp") ? "cpp"
      : editorMode;
    if (activeMode === "python" || activeMode === "cpp") {
      await runCodeInTerminal();
      return;
    }
    const rootPath = rootDocument(editableFiles, activeEntry?.path);
    if (!rootPath) {
      setCompileNotice("No file available to compile.");
      return;
    }

    compileAbortRef.current?.abort();
    const controller = new AbortController();
    compileAbortRef.current = controller;
    setCompileBusy(true);
    const live = await refreshResults(rootPath, controller.signal, { force: cleanBuildNextRef.current, quiet: Boolean(options.quiet) });
    if (!live) {
      compileAbortRef.current = null;
      setCompileBusy(false);
      setCompileNotice("Ready.");
      return;
    }
    const compiledFiles = live.entries.filter((entry) => entry.kind === "file");

    const unrecoverableImages = unrecoverableAssetPaths(compiledFiles);
    const allFiles = compiledFiles
      // Never send an image with no data inline: it would be written as an
      // empty file and surface as a raw pdfTeX "reading image file failed".
      // The server reports it as a missing figure instead, and we name it here.
      .filter((entry) => !(isBinaryAssetPath(entry.path) && !entry.content))
      .map((entry) => {
        if (entry.path !== rootPath) {
          return { path: entry.path, content: entry.content };
        }

        const repairedContent = entry.content.replace(/(^|\n)([ \t]*)itle\{/g, "$1$2\\title{");
        return { path: entry.path, content: repairedContent };
      });

    if (unrecoverableImages.length) {
      const names =
        unrecoverableImages.slice(0, 3).join(", ") +
        (unrecoverableImages.length > 3 ? ` +${unrecoverableImages.length - 3} more` : "");
      setCompileNotice(
        `Some figures have no image data and can't be compiled: ${names}. Re-import the project to restore them.`
      );
    }

    const imageFiles = compiledFiles
      .filter((e) => isBinaryAssetPath(e.path) && e.content)
      .map((e) => ({ path: e.path, content: e.content }));

    // Flip into the busy state immediately (before any upload work) so the
    // button instantly shows "Compiling…" and the Stop button appears.
    setCompileMainLog("");
    setCompileMainLogFileName("main.log");
    setPreviewErrorLogs([]);
    setAiFixError("");
    setAiFixSummary("");
    setAiFixSuggestions([]);
    setCompileNotice("Preparing project…");
    const timeoutId = setTimeout(() => controller.abort(), 300_000);

    try {
      // Prefer the server asset store (keeps the compile body small). Fall back
      // to sending images inline when the upload fails, or when there is no
      // per-user store at all (guests).
      let compileFiles = allFiles;
      if (userId && activeProjectId && imageFiles.length) {
        try {
          await uploadProjectAssets(activeProjectId, imageFiles);
          compileFiles = allFiles.filter((e) => !isBinaryAssetPath(e.path));
        } catch {
          // Keep images inline so the compile still has figures.
        }
      }

      setCompileNotice("Compiling on server…");

      let response: Response;
      try {
        response = await fetch("/api/latex-compile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rootFile: rootPath,
            files: compileFiles,
            projectId: activeProjectId || undefined,
            clean: cleanBuildNextRef.current,
          }),
          signal: controller.signal,
        });
      } catch (fetchError) {
        if (controller.signal.aborted) throw new Error("Compile stopped.");
        throw fetchError;
      } finally {
        clearTimeout(timeoutId);
        compileAbortRef.current = null;
        cleanBuildNextRef.current = false;
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: string; mainLog?: string; mainLogFileName?: string }
          | null;

        if (payload?.mainLog) {
          setCompileMainLog(payload.mainLog);
          setCompileMainLogFileName(payload.mainLogFileName || "main.log");
          setProblems([...latexProblems(payload.mainLog, rootPath), ...live.problems]);
          setProblemsHidden(false);
        }

        throw new Error(payload?.error || "Compile failed.");
      }

      const blob = await response.blob();
      const previousUrl = compiledPdfUrl;
      const nextUrl = URL.createObjectURL(blob);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      setCompiledPdfBlob(blob);
      setCompiledPdfUrl(nextUrl);

      // On narrow screens the PDF preview is a slide-in overlay that starts
      // closed; open it automatically so the compiled result is visible.
      if (isMobile && !options.quiet) setRightPaneCollapsed(false);

      // Name the download after the source file (e.g. main.tex -> main.pdf),
      // not the project name.
      const sourceBase = (rootPath || "document").split("/").pop() || "document";
      const downloadName = `${sourceBase.replace(/\.tex$/i, "").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "document"}.pdf`;
      setCompiledPdfFileName(downloadName);
      setCompileMainLog("");
      setCompileMainLogFileName("main.log");
      setAiFixError("");
      setAiFixSummary("");
      setAiFixSuggestions([]);

      // Capture the first page as the project cover (best-effort).
      try {
        const cover = await renderPdfFirstPagePreview(new Uint8Array(await blob.arrayBuffer()));
        setCoverDataUrl(cover);
        setSavedProjects((current) =>
          current.map((p) => (p.id === activeProjectId ? { ...p, coverDataUrl: cover } : p))
        );
      } catch {
        // Cover capture is best-effort; the card falls back to a mode tint.
      }

      const engine = response.headers.get("X-Latex-Engine") || "server engine";
      let found: Problem[] = [];
      try {
        found = JSON.parse(decodeURIComponent(response.headers.get("X-Latex-Problems") || "%5B%5D")) as Problem[];
      } catch { /* an older server without this header */ }
      found = [...found, ...live.problems];
      setProblems(found);
      setProblemsHidden(false);
      const warningsHeader = response.headers.get("X-Latex-Warnings");
      const compileSeconds = ((Date.now() - started) / 1000).toFixed(1);
      setCompileNotice(
        live.note
          ? `${live.note} Compiled in ${compileSeconds}s.`
          : warningsHeader
          ? found.length
            ? `Compiled ${rootPath} in ${compileSeconds}s. See what to fix below the text.`
            : `Compiled ${rootPath} in ${compileSeconds}s with warnings: ${warningsHeader}`
          : `Compiled ${rootPath} using ${engine} in ${compileSeconds}s.`
      );
      trackStudioEvent("compile", "latex", Date.now() - started);

      // Increment guest compile counter (10 per hour window)
      if (!userId) {
        try {
          let timestamps: number[] = [];
          try {
            timestamps = JSON.parse(localStorage.getItem("wiserfiles-guest-compiles") || "[]");
            if (!Array.isArray(timestamps)) timestamps = [];
          } catch { timestamps = []; }
          const now = Date.now();
          timestamps.push(now);
          timestamps = timestamps.filter((t) => typeof t === "number" && now - t < 60 * 60 * 1000);
          localStorage.setItem("wiserfiles-guest-compiles", JSON.stringify(timestamps));
        } catch {}
      }

      // Try to fetch SyncTeX data
      try {
        const synctexRes = await fetch(`/api/latex-compile?synctex=1&root=${encodeURIComponent(rootPath)}&projectId=${encodeURIComponent(activeProjectId || "")}`, {
          cache: "no-store",
        });
        if (synctexRes.ok) {
          const synctexBuf = await synctexRes.arrayBuffer();
          const records = await parseSynctexGzBuffer(synctexBuf);
          setSynctexRecords(records);
          if (records.length) {
            setSynctexNotice("");
          } else {
            setSynctexNotice("SyncTeX data available but no records parsed.");
          }
        }
      } catch {
        setSynctexNotice("SyncTeX not available for this compile.");
      }
      const compiledAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setLastCompileAt(compiledAt);

      const snapshot = buildCurrentProjectSnapshot({ lastCompileAt: compiledAt, entries: live.entries });
      persistProjectSnapshot(snapshot);
      queueServerProjectSync(snapshot);
      setSavedProjects((current) => {
        const meta: SavedProjectMeta = {
          id: snapshot.id,
          name: snapshot.name,
          updatedAt: snapshot.updatedAt,
          type: snapshot.editorMode || (
            snapshot.entries?.some((e) => e.path.endsWith(".py")) ? "python"
            : snapshot.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
            : "latex"
          ),
        };
        return [meta, ...current.filter((item) => item.id !== snapshot.id)].slice(0, 20);
      });
    } catch (compileError) {
      const message = compileError instanceof Error ? compileError.message : "Compile failed.";
      trackStudioEvent("compile-failed", "latex", Date.now() - started);
      if (!options.quiet) setCompileFailedPrompt(true);
      if (message === "Compile stopped.") {
        setCompileNotice("Ready.");
        appendPreviewError("Compile stopped.");
      } else if (message.includes("No LaTeX engine available")) {
        const detailed = `${message} For local dev, install latexmk + texlive packages. For Docker, rebuild the image after updating dependencies.`;
        setCompileNotice("Ready.");
        appendPreviewError(`Compile failed: ${detailed}`);
      } else {
        setCompileNotice("Ready.");
        appendPreviewError(`Compile failed: ${message}`);
      }
    } finally {
      setCompileBusy(false);
    }
  }

  // "Update as I type": rebuild the PDF once typing pauses.
  const compileQuietly = useEffectEvent(() => {
    if (!compileBusy && lastCompiledEntriesRef.current !== projectEntries) void compileProject({ quiet: true });
  });
  useEffect(() => {
    if (!autoPreview || !isSignedIn || isCodeMode || workspaceScreen !== "editor" || compileBusy) return;
    const timer = setTimeout(() => compileQuietly(), 2500);
    return () => clearTimeout(timer);
  }, [autoPreview, isSignedIn, isCodeMode, workspaceScreen, compileBusy, projectEntries]);

  async function fetchAiFixSuggestions() {
    if (!compileMainLog.trim()) {
      setAiFixError("Compile the project first or open an available main.log.");
      return;
    }

    try {
      setAiFixBusy(true);
      setAiFixError("");
      const rootPath = rootDocument(editableFiles, activeEntry?.path) || "main.tex";

      const response = await fetch("/api/latex-fix-suggestions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rootFile: rootPath,
          mainLog: compileMainLog,
          files: editableFiles.map((entry) => ({ path: entry.path, content: entry.content })),
        }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Could not fetch AI suggestions.");
      }

      const payload = (await response.json()) as {
        summary?: string;
        fixes?: AiFixSuggestion[];
      };

      setAiFixSummary(payload.summary || "AI suggestions are ready.");
      setAiFixSuggestions(Array.isArray(payload.fixes) ? payload.fixes : []);
      if (!payload.fixes?.length) {
        setAiFixError("No concrete fixes returned. Try compiling again for a fresher log.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI suggestion request failed.";
      setAiFixError(message);
      appendPreviewError(`AI suggestions failed: ${message}`);
    } finally {
      setAiFixBusy(false);
    }
  }

  function applyAiPatchToActiveFile(rawPatch: string) {
    if (!activeEntry || activeEntry.kind !== "file") {
      setAiFixError("Select a file before applying an AI patch.");
      return;
    }

    const snippet = normalizeAiPatchSnippet(rawPatch);
    if (!isValidAiPatchSnippet(snippet)) {
      setAiFixError("The suggestion does not include a valid LaTeX snippet to apply.");
      return;
    }

    const source = activeEntry.content;
    const textarea = editorRef.current;
    const hasSelection = Boolean(textarea && textarea.selectionStart !== textarea.selectionEnd);
    const selectionStart = textarea ? textarea.selectionStart : source.length;
    const selectionEnd = textarea ? textarea.selectionEnd : source.length;
    const replaceStart = hasSelection ? selectionStart : source.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
    const lineEndIndex = source.indexOf("\n", hasSelection ? selectionEnd : selectionStart);
    const replaceEnd = hasSelection ? selectionEnd : lineEndIndex === -1 ? source.length : lineEndIndex;
    const needsTrailingNewline = !hasSelection && replaceEnd < source.length && !snippet.endsWith("\n");
    const replacementText = needsTrailingNewline ? `${snippet}\n` : snippet;

    const nextText = `${source.slice(0, replaceStart)}${replacementText}${source.slice(replaceEnd)}`;
    const cursor = replaceStart + replacementText.length;

    setAiFixError("");
    setCompileNotice("Applied AI suggestion to the active file.");
    applyEditorUpdate(nextText, cursor, cursor);
  }

  async function loadCollaborateInvites() {
    setInvitesLoading(true);
    try {
      const res = await fetch(`/api/project-invites?projectId=${encodeURIComponent(activeProjectId)}`);
      const data = await res.json();
      setInvites(Array.isArray(data.invites) ? data.invites : []);
    } catch {
      setInvites([]);
    } finally {
      setInvitesLoading(false);
    }
  }

  function openCollaborateDialog() {
    if (!activeProjectId) return;
    setInviteEmail("");
    setInviteAccess("write");
    setCollaborateOpen(true);
    void loadCollaborateInvites();
  }

  async function copyShareLink() {
    setShareBusy(true);
    try {
      const snapshot = buildCurrentProjectSnapshot();
      const res = await fetch("/api/share-project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectData: snapshot }) });
      const { shareId } = await res.json();
      await navigator.clipboard.writeText(`${window.location.origin}/research-studio?share=${shareId}`);
      setCompileNotice("Share link copied! Anyone with this link can view and copy your project.");
      showToast("Share link copied", "success");
    } catch {
      setCompileNotice("Could not create share link.");
    } finally {
      setShareBusy(false);
    }
  }

  async function sendInvite() {
    const email = inviteEmail.trim();
    if (!email) { setCompileNotice("Enter an email address."); return; }
    setInviteBusy(true);
    try {
      const snapshot = buildCurrentProjectSnapshot();
      const shareRes = await fetch("/api/share-project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectData: snapshot, accessLevel: inviteAccess }) });
      const shareData = await shareRes.json();
      const shareId = shareData?.shareId || "";
      const res = await fetch("/api/project-invites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: activeProjectId, projectName, email, accessLevel: inviteAccess, shareId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCompileNotice(data.error || "Could not send invitation.");
        showToast(data.error || "Could not send invitation.", "error");
      } else if (data.emailSent === false) {
        setCompileNotice(`Invite saved, but email failed: ${data.emailError || "unknown error"}`);
        showToast("Invite saved, but email failed to send.", "error");
      } else {
        setCompileNotice(`Invitation email sent to ${email} (${inviteAccess} access).`);
        showToast(`Email sent to ${email}`, "success");
        trackStudioEvent("invite-send", inviteAccess);
        setInviteEmail("");
        void loadCollaborateInvites();
      }
    } catch {
      setCompileNotice("Could not send invitation.");
    } finally {
      setInviteBusy(false);
    }
  }

  async function revokeInvite(id: string) {
    await fetch(`/api/project-invites?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    void loadCollaborateInvites();
  }

  async function shareProject() {
    await openCollaborateDialog();
  }

  const downloadProjectBundle = useEffectEvent(async () => {
    const zip = new JSZip();
    for (const entry of projectEntries) {
      if (entry.kind === "folder") continue;
      zip.file(entry.path, entry.content);
    }

    if (compiledPdfBlob) {
      zip.file(`build/${compiledPdfFileName}`, compiledPdfBlob);
    }

    const blob = await zip.generateAsync({ type: "blob" });
    downloadBlob(blob, `${safeProjectZipName(projectName)}.zip`);
  });

  function arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(binary);
  }

  // Downscale oversized images so large archives stay under the server request
  // limits and compile fast. Small images are returned as raw base64 untouched.
  async function downscaleImageForImport(bytes: ArrayBuffer, fileName: string): Promise<string> {
    const ext = (fileName.split(".").pop() || "png").toLowerCase();
    try {
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const MAX = 1600;
      const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
      if (scale >= 1) {
        bitmap.close();
        return arrayBufferToBase64(bytes);
      }
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        bitmap.close();
        return arrayBufferToBase64(bytes);
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      const outMime = /^(png|gif|webp)$/i.test(ext) ? "image/png" : "image/jpeg";
      const dataUrl = canvas.toDataURL(outMime, 0.85);
      return dataUrl.slice(dataUrl.indexOf(",") + 1);
    } catch {
      return arrayBufferToBase64(bytes);
    }
  }

  /** Returns what went wrong, or null once the project is open. */
  async function importProjectFromZip(file: File, options: { name: string; courseId: number | null }): Promise<string | null> {
    setImportBusy(true);
    setImportProgress({ current: 0, total: 0 });
    let snapshotToSync: SavedProjectData | null = null;
    try {
      const zip = await JSZip.loadAsync(file);
      const entries: ProjectEntry[] = [];
      const folderSet = new Set<string>();

      const leftOut: string[] = [];
      const cleanPath = (path: string) => path.replace(/\\/g, "/").replace(/^\.\/+/, "");
      const zipFiles = Object.entries(zip.files);
      // Many ZIPs hold the project inside one folder. Open it up, so that the
      // paper finds its own chapters and figures.
      const wrapper = wrapperFolder(zipFiles.filter(([path, entry]) => !entry.dir && !/(^|\/)(__MACOSX\/|\.)/.test(cleanPath(path))).map(([path]) => cleanPath(path)));
      const totalFiles = zipFiles.filter(([, entry]) => !entry.dir).length;
      let processed = 0;

      for (const [rawPath, zipEntry] of zipFiles) {
        if (zipEntry.dir) continue;
        // Normalize "./" prefixes and Windows backslashes so valid files are
        // not mistaken for hidden entries.
        const fullPath = cleanPath(rawPath);
        if (!fullPath || fullPath.startsWith("__MACOSX/")) continue;
        const zipPath = fullPath.startsWith(wrapper) ? fullPath.slice(wrapper.length) : fullPath;
        const name = zipPath.split("/").pop() || zipPath;
        if (name.startsWith(".") && name !== ".latexmkrc") continue;
        // Skip non-editable build artifacts and office docs. Raster images and
        // PDF figures are imported as base64 so figure folders survive.
        const isRasterImage = /\.(png|jpe?g|gif|bmp|webp|ico)$/i.test(name);
        const isPdfOrFont = /\.(pdf|ttf|otf)$/i.test(name);
        if (/\.(tiff?|zip|gz|tgz|tar|docx?|xlsx?|pptx?|odt|ods|odp|woff2?|eot)$/i.test(name)) {
          leftOut.push(name);
          continue;
        }

        let content: string;
        if (isRasterImage) {
          content = await downscaleImageForImport(await zipEntry.async("arraybuffer"), name);
        } else if (isPdfOrFont) {
          content = await zipEntry.async("base64");
        } else {
          content = readImportedText(await zipEntry.async("uint8array"));
        }
        entries.push({ path: zipPath, kind: "file", content });
        processed += 1;
        if (processed % 3 === 0 || processed === totalFiles) {
          setImportProgress({ current: processed, total: totalFiles });
        }

        // Add implicit parent folders
        const parts = zipPath.split("/");
        let cursor = "";
        for (let i = 0; i < parts.length - 1; i++) {
          cursor += parts[i] + "/";
          folderSet.add(cursor);
        }

      }

      const fileEntries = entries.filter((e) => e.kind === "file");
      if (!fileEntries.length) {
        return "This ZIP has no files that can be opened here.";
      }

      for (const folder of folderSet) {
        if (!entries.some((e) => e.path === folder)) {
          entries.push({ path: folder, kind: "folder", content: "" });
        }
      }

      const { mode: editorMode, mainPath: mainTexPath } = describeImport(entries);
      const projectName = options.name;
      const projectId = makeProjectId();
      const now = new Date().toISOString();
      const snapshot: SavedProjectData = {
        id: projectId,
        name: projectName,
        entries,
        selectedPath: mainTexPath,
        lastCompileAt: "Not compiled yet",
        updatedAt: now,
        editorMode,
        courseId: options.courseId,
      };

      if (compiledPdfUrl) URL.revokeObjectURL(compiledPdfUrl);
      setCompiledPdfBlob(null);
      setCompiledPdfUrl("");
      setCoverDataUrl("");
      setLastCompileAt("Not compiled yet");
      setGithubRepo("");
      setGithubPushed({});
      setProjectCourseId(options.courseId);
      persistProjectSnapshot(snapshot);
      snapshotToSync = snapshot;
      setActiveProjectId(projectId);
      setProjectName(projectName);
      setProjectEntries(entries);
      setSelectedPath(mainTexPath);
      setEditorMode(editorMode);
      setCompileNotice(`Imported ${fileEntries.length} files from ${file.name}.${leftOut.length ? ` Left out ${leftOut.slice(0, 3).join(", ")}${leftOut.length > 3 ? ` and ${leftOut.length - 3} more` : ""}, which can't be used here.` : ""}`);
      setWorkspaceScreen("editor");
    } catch (e) {
      return "This file couldn't be opened. Check that it is a ZIP file and try again.";
    } finally {
      setImportBusy(false);
      setImportProgress({ current: 0, total: 0 });
    }

    // Sync to the account in the background so the import dialog closes as
    // soon as local parsing finishes instead of waiting on a slow upload. The
    // asset store is filesystem-backed (independent of the database), so
    // upload figures first, then sync the DB snapshot only if it is available.
    if (snapshotToSync && userId) {
      const snapshot = snapshotToSync;
      const assets = snapshot.entries
        .filter((e) => e.kind === "file" && isBinaryAssetPath(e.path) && e.content)
        .map((e) => ({ path: e.path, content: e.content }));
      void (async () => {
        if (assets.length) {
          await uploadProjectAssets(snapshot.id, assets).catch(() => { /* compile retries */ });
        }
        if (accountSyncUnavailable) return;
        try {
          await upsertProjectSnapshotToServer(snapshot);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not sync this project.";
          if (isAccountSyncUnavailableMessage(message)) {
            setAccountSyncUnavailable(true);
          } else {
            appendPreviewError(`Imported locally, but save failed: ${message}`);
          }
        }
      })();
    }
    return null;
  }

  function uploadFilesToFolder(folderPath: string) {
    folderUploadTargetRef.current = folderPath;
    folderUploadRef.current?.click();
  }

  async function handleFolderUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const folder = folderUploadTargetRef.current;
    const files = Array.from(event.target.files || []);
    event.currentTarget.value = "";
    // An empty string is a valid target — it means the project root. The old
    // `!folder` guard treated it as falsy, so root uploads silently did nothing.
    if (!files.length) return;

    const targetLabel = folder === "" ? "project root" : folder;
    setCompileNotice(`Uploading ${files.length} file${files.length !== 1 ? "s" : ""} to ${targetLabel}…`);
    try {
      const nextEntries: ProjectEntry[] = [];
      for (const file of files) {
        const path = joinUploadPath(folder, file.name);
        const kind = classifyUpload(file.name);
        let content: string;
        if (kind === "image") {
          content = await downscaleImageForImport(await file.arrayBuffer(), file.name);
        } else if (kind === "binary") {
          // Binary: base64 so the bytes survive (file.text() would corrupt them).
          const bytes = new Uint8Array(await file.arrayBuffer());
          let binary = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
          }
          content = btoa(binary);
        } else {
          content = await file.text();
        }
        nextEntries.push({ path, kind: "file", content });
      }

      setProjectEntries((current) => {
        const without = current.filter((e) => !nextEntries.some((n) => n.path === e.path));
        return [...without, ...nextEntries];
      });
      setAutoSaveStatus("unsaved");
      setCompileNotice(`Added ${files.length} file(s) to ${targetLabel}.`);
      showToast(`Uploaded ${files.length} file(s) to ${targetLabel}`, "success");

      // Persist binary assets to the server store immediately (not only on
      // compile) so a reload can rehydrate them — otherwise a project that is
      // closed before its first compile loses every image.
      if (userId && activeProjectId) {
        // The store is replaced as a whole, so send every picture and font.
        const isAsset = (e: ProjectEntry) => e.kind === "file" && isBinaryAssetPath(e.path) && Boolean(e.content);
        const images = [...projectEntries.filter((e) => isAsset(e) && !nextEntries.some((n) => n.path === e.path)), ...nextEntries.filter(isAsset)];
        if (nextEntries.some(isAsset)) {
          void uploadProjectAssets(activeProjectId, images).catch(() => {
            // best-effort: compile will retry the upload
          });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed.";
      setCompileNotice(`Upload failed: ${message}`);
      appendPreviewError(`Upload to ${targetLabel} failed: ${message}`);
      showToast("Upload failed", "error");
    }
  }

  function applyEditorUpdate(nextText: string, selectionStart: number, selectionEnd: number) {
    updateActiveFile(nextText);
    window.requestAnimationFrame(() => {
      const textarea = editorRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(selectionStart, selectionEnd);
    });
  }

  /** Adds missing packages here, or to the main file when this is a part of it. */
  function withPackages(text: string, names: string[]): string {
    if (!names.length || /\\begin\{document\}/.test(text)) return ensurePackages(text, names);
    const root = projectEntries.find((e) => e.kind === "file" && e.path !== activePath && e.path.endsWith(".tex") && /\\begin\{document\}/.test(e.content));
    if (root) setFileContent(root.path, (content) => ensurePackages(content, names));
    return text;
  }

  function insertSymbol(symbol: LatexSymbol) {
    let at = editorRef.current?.selectionStart ?? 0;
    const end = Math.max(at, editorRef.current?.selectionEnd ?? at);
    const maths = inLatexMath(activeSource, at);
    // Right after $x$: join that formula, because $x$$y$ means something else.
    const joins = !maths && at === end && /[^$\\]\$$/.test(activeSource.slice(0, at));
    if (joins) at -= 1;
    const before = joins ? ` ${symbol.tex}` : `${maths ? "" : "$"}${symbol.tex}${maths ? " " : "$"}`;
    const inserted = activeSource.slice(0, at) + before + activeSource.slice(joins ? at : end);
    const next = withPackages(inserted, symbol.needs ? [symbol.needs] : []);
    const cursor = at + before.length + (joins ? 1 : 0) + (next.length - inserted.length);
    applyEditorUpdate(next, cursor, cursor);
  }

  function insertTable(rows: string[][], caption: string) {
    insertEditorSnippet({ block: buildLatexTable(rows, { caption }), cursorOffset: 0 });
    setLatexTool(null);
  }

  function insertEditorSnippet(snippet: EditorSnippet) {
    if (!activeEntry) return;
    const textarea = editorRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = activeSource.slice(start, end);
    const innerText = selected || snippet.placeholder || "";
    const replacement = snippet.block ?? `${snippet.before}${innerText}${snippet.after}`;
    const inserted = `${activeSource.slice(0, start)}${replacement}${activeSource.slice(end)}`;
    const nextText = isCodeMode ? inserted : withPackages(inserted, packagesFor(replacement));
    const selectionStart = start + (nextText.length - inserted.length) + (snippet.cursorOffset ?? (snippet.before?.length || 0));
    const selectionEnd = selectionStart + innerText.length;

    updateActiveFile(nextText);
    window.requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(selectionStart, selectionEnd);
    });
  }

  function focusMatch(index: number) {
    const match = findMatches[index];
    if (!match) return;
    setActiveMatchIndex(index);
    const needsSwitch = match.filePath !== selectedPath;
    if (needsSwitch) setSelectedPath(match.filePath);
    const applySelection = () => {
      const textarea = editorRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(match.start, match.end);
    };
    if (needsSwitch) {
      // Let the editor swap to the new file's content before selecting.
      setTimeout(applySelection, 60);
    } else {
      window.requestAnimationFrame(applySelection);
    }
  }

  function jumpToNextMatch(direction: 1 | -1) {
    if (!findMatches.length) return;
    const next = (boundedActiveMatchIndex + direction + findMatches.length) % findMatches.length;
    focusMatch(next);
  }

  function replaceCurrentMatch() {
    const current = findMatches[boundedActiveMatchIndex];
    if (!current) return;
    const entry = projectEntries.find((e) => e.path === current.filePath);
    if (!entry) return;
    const nextText =
      entry.content.slice(0, current.start) + replaceQuery + entry.content.slice(current.end);
    if (current.filePath === selectedPath) {
      const cursor = current.start + replaceQuery.length;
      applyEditorUpdate(nextText, cursor, cursor);
    } else {
      setProjectEntries((cur) =>
        cur.map((e) => (e.path === current.filePath ? { ...e, content: nextText } : e))
      );
      setAutoSaveStatus("unsaved");
    }
  }

  function replaceAllMatches() {
    if (!findMatches.length) return;
    const byFile = new Map<string, Array<{ start: number; end: number }>>();
    for (const match of findMatches) {
      const list = byFile.get(match.filePath) || [];
      list.push(match);
      byFile.set(match.filePath, list);
    }
    setProjectEntries((currentEntries) =>
      currentEntries.map((entry) => {
        const matches = byFile.get(entry.path);
        if (!matches || entry.kind !== "file") return entry;
        let nextText = entry.content;
        for (let i = matches.length - 1; i >= 0; i -= 1) {
          nextText = nextText.slice(0, matches[i].start) + replaceQuery + nextText.slice(matches[i].end);
        }
        return { ...entry, content: nextText };
      })
    );
    setAutoSaveStatus("unsaved");
  }

  function onEditorKeyDown(event: KeyboardEvent) {
    const textarea = editorRef.current;
    if (!textarea) return;
    const text = activeSource;
    const isMod = event.ctrlKey || event.metaKey;

    if (isMod) {
      const key = event.key.toLowerCase();

      // Ctrl+Z: undo
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
        return;
      }

      // Ctrl+Y or Ctrl+Shift+Z: redo
      if (key === "y" || (event.shiftKey && key === "z")) {
        event.preventDefault();
        redo();
        return;
      }

      const passThroughShortcuts = new Set([
        "a", // select all
        "c", // copy
        "v", // paste
        "x", // cut
      ]);

      if (passThroughShortcuts.has(key)) {
        return;
      }
    }

    if (event.key === "Escape" && (findPanelOpen || replacePanelOpen)) {
      event.preventDefault();
      setFindPanelOpen(false);
      setReplacePanelOpen(false);
      return;
    }

    if (isMod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setFindPanelOpen(true);
      setReplacePanelOpen(false);
      return;
    }

    if (isMod && event.key.toLowerCase() === "h") {
      event.preventDefault();
      setFindPanelOpen(true);
      setReplacePanelOpen(true);
      return;
    }

    if (isMod && event.key.toLowerCase() === "g") {
      event.preventDefault();
      jumpToNextMatch(event.shiftKey ? -1 : 1);
      return;
    }

    if (isMod && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void compileProject();
      if (githubRepo) void pushToGithubSilent();
      return;
    }

    if (isMod && event.key === "Enter") {
      event.preventDefault();
      void compileProject();
      return;
    }

    if (isMod && event.key.toLowerCase() === "b") {
      if (isCodeMode) return;
      event.preventDefault();
      insertEditorSnippet({ before: "\\textbf{", after: "}", placeholder: "bold text" });
      return;
    }

    if (isMod && event.key.toLowerCase() === "i") {
      if (isCodeMode) return;
      event.preventDefault();
      insertEditorSnippet({ before: "\\textit{", after: "}", placeholder: "italic text" });
      return;
    }

    // Ctrl+Shift+D: duplicate line/selection (Ctrl+D is reserved for the
    // VSCode-style select-next-occurrence multi-cursor in the editor).
    if (isMod && event.shiftKey && event.key.toLowerCase() === "d") {
      event.preventDefault();
      if (textarea.selectionStart !== textarea.selectionEnd) {
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const selected = text.slice(start, end);
        const nextText = `${text.slice(0, end)}${selected}${text.slice(end)}`;
        applyEditorUpdate(nextText, end, end + selected.length);
        return;
      }

      const cursor = textarea.selectionStart;
      const lineStart = text.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
      const lineEndIndex = text.indexOf("\n", cursor);
      const lineEnd = lineEndIndex === -1 ? text.length : lineEndIndex;
      const line = text.slice(lineStart, lineEnd);
      const nextText = `${text.slice(0, lineEnd)}\n${line}${text.slice(lineEnd)}`;
      const nextCursor = lineEnd + 1 + line.length;
      applyEditorUpdate(nextText, nextCursor, nextCursor);
      return;
    }

  }

  function renderProjectTree(nodes: ProjectTreeNode[], depth = 0): React.ReactNode {
    return nodes.map((node) => {
      const isFolder = node.kind === "folder";
      const expanded = isFolder ? (expandedFolders[node.path] ?? autoExpandedFolders[node.path] ?? false) : false;
      const explicitFolder = isFolder
        ? projectEntries.find((entry) => entry.path === node.path && entry.kind === "folder")
        : undefined;
      const isActive = !isFolder && selectedPath === node.path;

      return (
        <li key={node.path || node.name}>
          <div
            className={`studio-tree-node ${isActive ? "studio-tree-node-active" : ""}`}
            style={{ "--depth": depth } as React.CSSProperties}
            onContextMenu={(event) => openTreeContextMenu(event, node, explicitFolder)}
            draggable
            onDragStart={(event) => {
              // Move within the tree (files and folders).
              event.dataTransfer.setData("application/x-wiserfiles-move", node.path);
              event.dataTransfer.effectAllowed = "move";
              // Images also keep their editor-insert payload.
              if (!isFolder && isImagePath(node.path)) {
                event.dataTransfer.setData("application/x-wiserfiles-image", node.path);
              }
              event.dataTransfer.setData("text/plain", node.path);
            }}
            onDragOver={(event) => {
              if (!isFolder) return;
              if (!Array.from(event.dataTransfer.types).includes("application/x-wiserfiles-move")) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
            }}
            onDrop={(event) => {
              if (!isFolder) return;
              event.preventDefault();
              const source = event.dataTransfer.getData("application/x-wiserfiles-move");
              if (!source || source === node.path) return;
              moveEntry(source, node.path);
            }}
          >
            {isFolder ? (
              <>
                <span
                  className={`studio-tree-chevron ${expanded ? "studio-tree-chevron-expanded" : ""}`}
                  onClick={(e) => { e.stopPropagation(); toggleFolder(node.path); }}
                >
                  <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M7 4l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
                <span className="studio-tree-icon">
                  <img
                    src={`/vscode-icons/${vscodeFolderIcon(node.name, expanded)}`}
                    alt=""
                    aria-hidden="true"
                    style={{ width: 16, height: 16, display: "block" }}
                    loading="lazy"
                  />
                </span>
              </>
            ) : (
              <span className="studio-tree-icon">
                <img
                  src={`/vscode-icons/${vscodeFileIcon(node.name)}`}
                  alt=""
                  aria-hidden="true"
                  style={{ width: 16, height: 16, display: "block" }}
                  loading="lazy"
                />
              </span>
            )}

            <span
              onClick={() => {
                if (!isFolder) {
                  if (openFile(node.path)) {
                    setOpenTabs((prev) => prev.includes(node.path) ? prev : [...prev, node.path]);
                    if (isMobile) setLeftPaneCollapsed(true);
                  }
                } else {
                  toggleFolder(node.path);
                }
              }}
              style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: "pointer" }}
            >
              {isFolder ? `${node.name || "root"}/` : node.name}
            </span>

            {isFolder ? (
              <>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); void addProjectEntryAt(node.path, "file"); }}
                  className="studio-btn studio-btn-ghost"
                  style={{ width: 20, height: 20, padding: 0, opacity: 0, fontSize: 0 }}
                  aria-label={`Add file in ${node.path || "root"}`}
                >
                  <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M10 4v12M4 10h12" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            ) : null}
          </div>

          {isFolder && expanded && node.children?.length ? (
            <ul>{renderProjectTree(node.children, depth + 1)}</ul>
          ) : null}
        </li>
      );
    });
  }

  const effectiveLeftPaneWidth = leftPaneCollapsed ? 34 : leftPaneWidth;
  const effectiveRightPaneWidth = rightPaneCollapsed ? 34 : rightPaneWidth;

  // Ensure openTabs always includes the selected file
  const activeOpenTabs = useMemo(() => {
    if (!activeEntry) return [];
    const tabs = openTabs.includes(activeEntry.path)
      ? openTabs
      : [...openTabs, activeEntry.path];
    return tabs.filter((path) => editableFiles.some((f) => f.path === path));
  }, [openTabs, activeEntry, editableFiles]);

  // Filter projects by search query
  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = q
      ? savedProjects.filter((p) => p.name.toLowerCase().includes(q))
      : savedProjects;
    const sorted = [...base];
    if (sortMode === "name") {
      sorted.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      sorted.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    }
    return sorted;
  }, [savedProjects, searchQuery, sortMode]);

  // Group saved projects by language for the Projects pane
  const projectsByLanguage = useMemo(() => {
    const groups: { key: EditorMode; label: string; color: string; projects: SavedProjectMeta[] }[] = [
      { key: "latex", label: "LaTeX", color: "#818cf8", projects: [] },
      { key: "cpp", label: "C++", color: "#f97316", projects: [] },
      { key: "python", label: "Python", color: "#4ade80", projects: [] },
    ];
    for (const project of savedProjects) {
      const type: EditorMode = project.type || "latex";
      const group = groups.find((g) => g.key === type);
      if (group) group.projects.push(project);
    }
    return groups.filter((group) => group.projects.length > 0);
  }, [savedProjects]);

  // Group filtered projects into three folder-like sections for the dashboard.
  const dashboardGroups = useMemo(() => {
    const groups: { key: EditorMode; label: string; color: string; projects: SavedProjectMeta[] }[] = [
      { key: "latex", label: "LaTeX", color: "#818cf8", projects: [] },
      { key: "python", label: "Python", color: "#4ade80", projects: [] },
      { key: "cpp", label: "C++", color: "#f97316", projects: [] },
    ];
    for (const project of filteredProjects) {
      const snapshot = savedProjectSnapshots.find((s) => s.id === project.id);
      const type: EditorMode = project.type || snapshot?.editorMode || (
        snapshot?.entries?.some((e) => e.path.endsWith(".py")) ? "python"
        : snapshot?.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
        : "latex"
      );
      const group = groups.find((g) => g.key === type);
      if (group) group.projects.push(project);
    }
    return groups.filter((group) => group.projects.length > 0);
  }, [filteredProjects, savedProjectSnapshots]);

  // A dozen projects fit on the page. More than that are kept in folders by type.
  const fewProjects = savedProjects.length <= 12;
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  function toggleProjectFolder(key: string) {
    setOpenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function loadGroups() {
    setGroupsLoading(true);
    try {
      const res = await fetch("/api/groups");
      const data = (await res.json().catch(() => null)) as
        | { groups?: typeof groups; isAdmin?: boolean; isAssistant?: boolean; signedIn?: boolean }
        | null;
      if (!res.ok || !data?.groups) {
        setGroupsError("Couldn't load the groups. Please try again.");
        return;
      }
      setGroups(data.groups);
      setGroupsIsAdmin(Boolean(data?.isAdmin));
      setIsAdmin(Boolean(data?.isAdmin));
      setGroupsIsAssistant(Boolean(data?.isAssistant));
      setGroupsError("");
    } catch {
      setGroupsError("Couldn't load the groups. Please try again.");
    } finally {
      setGroupsLoading(false);
    }
  }

  useEffect(() => {
    // Practical groups now live inside each course (see CourseGroupsPanel in
    // course-panel.tsx), but the legacy groups dialog is still reachable via
    // the ?groups=open deep link. Re-load both button visibility and the
    // caller's group memberships here so a student who opens the dialog before
    // authenticating still gets `joined: true` (and thus the "My scores"
    // button) once they sign in — the membership fetch is keyed to the Clerk
    // userId and would otherwise stay stuck on the pre-auth `joined: false`.
    void loadButtonVisibility();
    void loadGroups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn]);

  async function loadButtonVisibility() {
    try {
      const res = await fetch("/api/studio-buttons");
      const data = (await res.json().catch(() => null)) as { buttons?: Record<string, boolean>; isAdmin?: boolean } | null;
      if (data?.buttons) setButtonVisibility(data.buttons);
      if (data?.isAdmin != null) setIsAdmin(Boolean(data.isAdmin));
    } catch {
      // Non-blocking: fall back to showing all buttons.
    }
  }

  function openJoinGroup(groupId: string) {
    setJoinGroupOpen(groupId);
    setJoinName(clerkUser?.firstName || "");
    setJoinSurname(clerkUser?.lastName || "");
    setJoinProgramme("");
    setJoinStudentId("");
    setJoinError("");
  }

  async function submitJoinGroup() {
    const groupId = joinGroupOpen;
    if (!groupId) return;
    const name = joinName.trim();
    const surname = joinSurname.trim();
    if (!name || !surname) {
      setJoinError("Name and surname are required.");
      return;
    }
    if (!joinProgramme) {
      setJoinError("Choose a programme.");
      return;
    }
    if (!/^\d{6}$|^\d{9}$/.test(joinStudentId.trim())) {
      setJoinError("Student ID must be 6 or 9 digits.");
      return;
    }
    setJoinError("");
    setGroupsBusy(groupId);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "join", groupId, name, surname, programme: joinProgramme, studentId: joinStudentId.trim() }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setJoinError(data?.error || "Could not join the group.");
      } else {
        setCompileNotice("Joined the group.");
        setJoinGroupOpen(null);
      }
      await loadGroups();
    } catch {
      setJoinError("Could not join the group.");
    } finally {
      setGroupsBusy(null);
    }
  }

  function openEditGroup(g: { id: string; name: string; schedule: string; capacity: number; sessionCount: number; testCount: number; examCount: number }) {
    setEditGroupOpen(g.id);
    setEditName(g.name);
    setEditSchedule(g.schedule);
    setEditCapacity(String(g.capacity));
    setEditSessionCount(String(g.sessionCount));
    setEditTestCount(String(g.testCount));
    setEditExamCount(String(g.examCount));
    setEditError("");
  }

  async function submitEditGroup() {
    const groupId = editGroupOpen;
    if (!groupId) return;
    if (!editName.trim()) {
      setEditError("Name is required.");
      return;
    }
    setEditError("");
    setGroupsBusy(groupId);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          groupId,
          name: editName,
          schedule: editSchedule,
          capacity: Number(editCapacity) || 50,
          sessionCount: Number(editSessionCount) || 4,
          testCount: Number(editTestCount) || 1,
          examCount: Number(editExamCount) || 1,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setEditError(data?.error || "Could not update the group.");
      } else {
        setEditGroupOpen(null);
      }
      await loadGroups();
    } catch {
      setEditError("Could not update the group.");
    } finally {
      setGroupsBusy(null);
    }
  }

  function openCreateGroup() {
    setEditName("");
    setEditSchedule("");
    setEditCapacity("50");
    setEditSessionCount("4");
    setEditTestCount("1");
    setEditExamCount("1");
    setEditError("");
    setCreateGroupOpen(true);
  }

  async function submitCreateGroup() {
    if (!editName.trim()) {
      setEditError("Name is required.");
      return;
    }
    setEditError("");
    setGroupsBusy("__create__");
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: editName,
          schedule: editSchedule,
          capacity: Number(editCapacity) || 50,
          sessionCount: Number(editSessionCount) || 4,
          testCount: Number(editTestCount) || 1,
          examCount: Number(editExamCount) || 1,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setEditError(data?.error || "Could not create the group.");
      } else {
        setCreateGroupOpen(false);
        await loadGroups();
      }
    } catch {
      setEditError("Could not create the group.");
    } finally {
      setGroupsBusy(null);
    }
  }

  async function handleDeleteGroup(groupId: string) {
    const group = groups.find((g) => g.id === groupId);
    const ok = await confirmModal(
      `Delete ${group?.name || "group"}?`,
      "This removes the group, its members, and its assessment marks. This cannot be undone.",
      "Delete group",
      true
    );
    if (!ok) return;
    setGroupsBusy(groupId);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", groupId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setCompileNotice(data?.error || "Could not delete the group.");
      } else {
        await loadGroups();
      }
    } catch {
      setCompileNotice("Could not delete the group.");
    } finally {
      setGroupsBusy(null);
    }
  }

  function openSwitchGroup(groupId: string) {
    setSwitchFromGroup(groupId);
    setSwitchError("");
  }

  async function handleSwitchGroup(toGroupId: string) {
    if (!switchFromGroup) return;
    setSwitchBusy(toGroupId);
    setSwitchError("");
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "switch", groupId: switchFromGroup, toGroupId }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setSwitchError(data?.error || "Could not switch groups.");
      } else {
        setSwitchFromGroup(null);
        setCompileNotice("Switched group — your marks moved with you.");
        await loadGroups();
      }
    } catch {
      setSwitchError("Could not switch groups.");
    } finally {
      setSwitchBusy(null);
    }
  }

  const updateAssessData = useCallback((update: (now: MarkSheetData) => MarkSheetData) => setAssessData((now) => (now ? update(now) : now)), []);

  async function openAssess(groupId: string) {
    setAssessGroupOpen(groupId);
    setAssessData(null);
    setAssessNotice("");
    try {
      const res = await fetch(`/api/groups/assess?group=${encodeURIComponent(groupId)}`);
      if (!res.ok) throw new Error();
      setAssessData((await res.json()) as NonNullable<typeof assessData>);
    } catch {
      setAssessNotice("Couldn't load the assessment sheet.");
    }
  }

  async function openScores(groupId: string) {
    setScoresGroupOpen(groupId);
    setScoresData(null);
    setScoresNotice("");
    try {
      const res = await fetch(`/api/groups/scores?group=${encodeURIComponent(groupId)}`);
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Couldn't load your scores.");
      }
      setScoresData(await res.json());
    } catch (error) {
      setScoresNotice(error instanceof Error ? error.message : "Couldn't load your scores.");
    }
  }

  function openEditStudent(st: { userId: string; name: string; surname: string; studentId: string; programme: string; groupId?: string }) {
    const groupId = assessGroupOpen === CLASS_ASSESS_GROUP ? st.groupId : assessGroupOpen;
    if (!groupId) return;
    setEditStudent({ groupId, userId: st.userId });
    setEditStudentName(st.name);
    setEditStudentSurname(st.surname);
    setEditStudentId(st.studentId);
    setEditStudentProgramme(st.programme);
    setEditStudentError("");
  }

  async function reloadAssessData() {
    if (!assessGroupOpen) return;
    try {
      const res = await fetch(`/api/groups/assess?group=${encodeURIComponent(assessGroupOpen)}`);
      if (res.ok) setAssessData((await res.json()) as NonNullable<typeof assessData>);
    } catch {
      // Keep the current sheet if the refresh fails.
    }
  }

  async function submitEditStudent() {
    const target = editStudent;
    if (!target) return;
    const name = editStudentName.trim();
    const surname = editStudentSurname.trim();
    if (!name || !surname) {
      setEditStudentError("Name and surname are required.");
      return;
    }
    if (!/^\d{6}$|^\d{9}$/.test(editStudentId.trim())) {
      setEditStudentError("Student ID must be 6 or 9 digits.");
      return;
    }
    if (!editStudentProgramme) {
      setEditStudentError("Choose a programme.");
      return;
    }
    setEditStudentError("");
    setEditStudentBusy(true);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update-member",
          groupId: target.groupId,
          memberUserId: target.userId,
          name,
          surname,
          programme: editStudentProgramme,
          studentId: editStudentId.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setEditStudentError(data?.error || "Could not update the student.");
      } else {
        setEditStudent(null);
        await reloadAssessData();
      }
    } catch {
      setEditStudentError("Could not update the student.");
    } finally {
      setEditStudentBusy(false);
    }
  }

  function openDeleteStudent(st: { userId: string; name: string; surname: string; studentId: string; programme: string; groupId?: string }) {
    const groupId = assessGroupOpen === CLASS_ASSESS_GROUP ? st.groupId : assessGroupOpen;
    if (!groupId) return;
    setDeleteStudent({
      groupId,
      userId: st.userId,
      name: st.name,
      surname: st.surname,
      studentId: st.studentId,
    });
    setDeleteStudentError("");
  }

  async function submitDeleteStudent() {
    const target = deleteStudent;
    if (!target) return;
    setDeleteStudentError("");
    setDeleteStudentBusy(true);
    try {
      const res = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete-member",
          groupId: target.groupId,
          memberUserId: target.userId,
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setDeleteStudentError(data?.error || "Could not delete the student.");
      } else {
        setDeleteStudent(null);
        await reloadAssessData();
      }
    } catch {
      setDeleteStudentError("Could not delete the student.");
    } finally {
      setDeleteStudentBusy(false);
    }
  }

  const challengesDialog = (
          <Dialog open={challengesOpen} onOpenChange={setChallengesOpen}>
            <DialogContent className="sm:max-w-lg">
              {activeChallenge ? (
                <>
                  <DialogHeader>
                    <DialogTitle>{activeChallenge.slug}</DialogTitle>
                    <DialogDescription>{activeChallenge.language.toUpperCase()} challenge</DialogDescription>
                  </DialogHeader>
                  <div className="max-h-64 overflow-y-auto rounded-lg border p-3 text-sm challenge-markdown">
                    <ReactMarkdown>{activeChallenge.statement_md}</ReactMarkdown>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button onClick={() => void runChallengeTests()} disabled={challengeBusy}>
                      {challengeBusy ? "Running…" : "Run tests"}
                    </Button>
                    <Button variant="outline" onClick={() => setActiveChallenge(null)}>Back to list</Button>
                  </div>
                  {challengeResults ? (
                    <div className="space-y-1.5">
                      <p className={`text-sm font-semibold ${challengeResults.passed ? "text-emerald-600" : "text-rose-600"}`}>
                        {challengeResults.passed
                          ? `Solved! ${challengeResults.firstSolve ? "First solve — points awarded." : ""}`
                          : `Not passing: ${challengeResults.results.filter((r) => r.ok).length}/${challengeResults.total} tests`}
                      </p>
                      {challengeResults.results.map((r, i) => (
                        <div key={i} className="rounded-lg border px-3 py-2 text-xs">
                          <p className="font-mono">Test {i + 1}: {r.ok ? "✓ pass" : "✗ fail"}</p>
                          {!r.ok ? (
                            <>
                              {r.input ? <p className="font-mono whitespace-pre-wrap text-muted-foreground">input: {r.input}</p> : null}
                              <ChallengeFailure result={r} language={activeChallenge.language} />
                            </>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  {!userId ? (
                    <div className="flex flex-col items-center gap-3 py-10 text-center">
                      <p className="text-sm text-muted-foreground">Sign in to compete in contests and climb the leaderboard.</p>
                      <div className="flex gap-2">
                        <SignInButton mode="redirect"><Button>Sign in</Button></SignInButton>
                        <SignUpButton mode="redirect"><Button variant="outline">Register</Button></SignUpButton>
                      </div>
                    </div>
                  ) : (
                  <>
                  <DialogHeader>
                    <DialogTitle>Challenges</DialogTitle>
                    <DialogDescription>Python and C++ problems graded against hidden tests. Opt in to appear on the leaderboard.</DialogDescription>
                  </DialogHeader>
                  <div className="mb-3 flex gap-1.5">
                    <Button variant={challengeTab === "challenges" ? "default" : "outline"} size="sm" onClick={() => setChallengeTab("challenges")}>Challenges</Button>
                    <Button variant={challengeTab === "cohorts" ? "default" : "outline"} size="sm" onClick={() => { setChallengeTab("cohorts"); void loadContests(); }}>Contests</Button>
                    <Button variant={challengeTab === "leaderboard" ? "default" : "outline"} size="sm" onClick={() => { setChallengeTab("leaderboard"); void loadLeaderboard(); }}>Leaderboard</Button>
                    <Button variant={challengeTab === "progress" ? "default" : "outline"} size="sm" onClick={() => { setChallengeTab("progress"); void loadProgress(); }}>Results</Button>
                  </div>
    
                  {challengeTab === "challenges" ? (
                    <div className="grid max-h-96 gap-1.5 overflow-y-auto">
                      {challenges.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Loading…</p>
                      ) : (
                        challenges
                          .filter((ch) => ch.language === editorMode)
                          .sort((a, b) => {
                            const ra = DIFFICULTY_RANK[a.difficulty] ?? 3;
                            const rb = DIFFICULTY_RANK[b.difficulty] ?? 3;
                            if (ra !== rb) return ra - rb;
                            if (a.points !== b.points) return a.points - b.points;
                            return a.id - b.id;
                          })
                          .map((ch, i) => (
                            <button
                              key={ch.id}
                              type="button"
                              onClick={() => void solveChallenge(ch)}
                              className="flex items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition hover:bg-muted"
                            >
                              <span className="flex items-center gap-2">
                                <span className="w-5 shrink-0 text-xs text-muted-foreground">{i + 1}</span>
                                <span className="font-semibold">{ch.slug}</span>
                              </span>
                              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${difficultyBadgeClass(ch.difficulty)}`}>{ch.difficulty}</span>
                                {ch.language} · {ch.points} pts{ch.test_mode !== "io" ? ` · ${ch.test_mode}` : ""}
                              </span>
                            </button>
                          ))
                      )}
                    </div>
                  ) : challengeTab === "cohorts" ? (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-border p-3">
                        <p className="text-sm font-semibold">Join a contest</p>
                        <div className="mt-1.5 flex gap-2">
                          <input value={joinCode} onChange={(e) => setJoinCode(e.target.value)} placeholder="Invite code from the host" className="h-9 flex-1 rounded-md border bg-background px-2 text-sm" />
                          <Button size="sm" onClick={() => void joinContest()}>Join</Button>
                        </div>
                      </div>
    
                      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-semibold">
                        <input type="checkbox" checked={showHostForm} onChange={(e) => setShowHostForm(e.target.checked)} /> Host a contest
                      </label>
                      {showHostForm ? (
                        <div className="rounded-lg border border-border p-3">
                          <p className="text-sm font-semibold">Host a contest</p>
                          <div className="mt-1.5 space-y-2">
                            <input value={newContestName} onChange={(e) => setNewContestName(e.target.value)} placeholder="Contest name — e.g. Friday Night Sprint" className="h-9 w-full rounded-md border bg-background px-2 text-sm" />
                            <input value={newContestDesc} onChange={(e) => setNewContestDesc(e.target.value)} placeholder="Description (optional)" className="h-9 w-full rounded-md border bg-background px-2 text-sm" />
                            <div className="flex gap-2">
                              <input type="datetime-local" value={newContestStartsAt} onChange={(e) => setNewContestStartsAt(e.target.value)} className="h-9 flex-1 rounded-md border bg-background px-2 text-sm" aria-label="Starts at" />
                              <input type="datetime-local" value={newContestEndsAt} onChange={(e) => setNewContestEndsAt(e.target.value)} className="h-9 flex-1 rounded-md border bg-background px-2 text-sm" aria-label="Ends at" />
                            </div>
                            <div className="flex flex-wrap items-center gap-4">
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <input type="checkbox" checked={newContestPublic} onChange={(e) => setNewContestPublic(e.target.checked)} /> Public page
                              </label>
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <input type="checkbox" checked={newContestTeamMode} onChange={(e) => setNewContestTeamMode(e.target.checked)} /> Team contest
                              </label>
                              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                Scoring
                                <select value={newContestScoring} onChange={(e) => setNewContestScoring(e.target.value as "solve" | "icpc")} className="h-8 rounded-md border bg-background px-1 text-xs">
                                  <option value="solve">Most points</option>
                                  <option value="icpc">ICPC (penalty)</option>
                                </select>
                              </label>
                            </div>
                            <textarea value={newContestPrizes} onChange={(e) => setNewContestPrizes(e.target.value)} placeholder={"Prizes — one per line\ne.g. 1st place — $100\n2nd place — $50"} rows={3} className="w-full rounded-md border bg-background px-2 py-1 text-sm" />
                            <Button size="sm" onClick={() => void createContest()} disabled={cohortBusy}>{cohortBusy ? "Creating…" : "Create contest"}</Button>
                          </div>
                        </div>
                      ) : null}
    
                      <div className="max-h-64 space-y-1.5 overflow-y-auto">
                        {!contestsData ? (
                          <p className="text-sm text-muted-foreground">Loading…</p>
                        ) : contestsData.contests.length === 0 ? (
                          <p className="text-sm text-muted-foreground">No contests yet — host one or join with a code.</p>
                        ) : (
                          contestsData.contests.map((c) => {
                            const mine = contestsData.enrollments.some((e) => e.cohort_id === c.id);
                            return (
                              <div key={c.id} className="rounded-lg border px-3 py-2 text-sm">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold">{c.name}</span>
                                  <span className="flex items-center gap-2">
                                    {c.join_code ? <span className="font-mono text-xs text-muted-foreground">{c.join_code}</span> : null}
                                    {c.slug && c.join_code ? (
                                      <QRCodeSVG value={`${(process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "")}/contest/${c.slug}?code=${c.join_code}`} size={72} bgColor="#ffffff" fgColor="#000000" title="Scan to join" />
                                    ) : null}
                                  </span>
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {c.challenge_count} problem{c.challenge_count === 1 ? "" : "s"} · {c.member_count} competitor{c.member_count === 1 ? "" : "s"}
                                  {c.team_mode ? " · team contest" : ""}
                                  {mine ? " · you're in" : ""}
                                  {c.starts_at ? ` · ${new Date(c.starts_at).toLocaleString()}` : ""}
                                  {c.ends_at && new Date(c.ends_at).getTime() < Date.now() ? <span className="text-rose-500"> · closed</span> : null}
                                  {c.freeze_at && new Date(c.freeze_at).getTime() < Date.now() ? <span className="text-amber-500"> · frozen</span> : null}
                                </div>
                                {c.prizes && c.prizes.length ? (
                                  <div className="mt-1 text-xs text-amber-500">{c.prizes.map((p) => p.label).join(" · ")}</div>
                                ) : null}
                                {c.team_mode && mine ? (
                                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                    <input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="Team name" className="h-7 w-28 rounded-md border bg-background px-2 text-xs" />
                                    <Button size="sm" variant="outline" onClick={() => void createTeam(c.id)} disabled={teamBusy}>Create team</Button>
                                    <input value={teamCode} onChange={(e) => setTeamCode(e.target.value)} placeholder="Team code" className="h-7 w-24 rounded-md border bg-background px-2 text-xs" />
                                    <Button size="sm" variant="outline" onClick={() => void joinTeam(c.id)} disabled={teamBusy}>Join</Button>
                                  </div>
                                ) : null}
                                {c.slug && c.is_public ? (
                                  <a href={`/contest/${c.slug}`} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-blue-500 hover:underline">Public page ↗</a>
                                ) : null}
                                {c.created_by === userId ? (
                                  <div className="mt-2 flex flex-wrap gap-1.5">
                                    <Button size="sm" variant="outline" onClick={() => void updateContestField(c.id, { endsAt: new Date().toISOString() })}>Close now</Button>
                                    <Button size="sm" variant="outline" onClick={() => void updateContestField(c.id, { freezeAt: new Date().toISOString() })}>Freeze</Button>
                                    <Button size="sm" variant="outline" onClick={() => void openManageContest(c)}>Problems</Button>
                                  </div>
                                ) : null}
                              </div>
                            );
                          })
                        )}
                      </div>
                      {manageContest ? (
                        <div className="rounded-lg border p-3">
                          <p className="text-sm font-semibold">Problems — {manageContest.name}</p>
                          <p className="text-xs text-muted-foreground">Check the problems in this contest. Unchecked problems won't count toward its leaderboard.</p>
                          <div className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                            {challenges.map((ch) => (
                              <label key={ch.id} className="flex items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted">
                                <input type="checkbox" checked={manageSlugs.has(ch.slug)} onChange={() => toggleManageSlug(ch.slug)} />
                                <span>{ch.slug}</span>
                                <span className="text-muted-foreground">{ch.language} · {ch.difficulty} · {ch.points} pts</span>
                              </label>
                            ))}
                          </div>
                          <div className="mt-2 flex gap-2">
                            <Button size="sm" onClick={() => void saveContestProblems()} disabled={manageBusy}>{manageBusy ? "Saving…" : "Save problems"}</Button>
                            <Button size="sm" variant="outline" onClick={() => setManageContest(null)}>Cancel</Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : challengeTab === "leaderboard" ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={joinCode}
                          onChange={(e) => setJoinCode(e.target.value)}
                          placeholder="join code"
                          className="h-9 w-32 rounded-md border bg-background px-2 text-sm"
                        />
                        <Button variant="outline" size="sm" onClick={() => void joinContest()}>Join contest</Button>
                        <Button size="sm" onClick={() => { setOptInOpen(true); setOptInName(leaderboard?.me?.displayName || ""); }}>{leaderboard?.me?.optedIn ? "Settings" : "Opt in"}</Button>
                      </div>
                      {optInOpen ? (
                        <div className="space-y-2 rounded-lg border p-3">
                          <p className="text-sm font-semibold">Leaderboard settings</p>
                          <input
                            value={optInName}
                            onChange={(e) => setOptInName(e.target.value)}
                            placeholder="Display name (shown on the board)"
                            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                          />
                          <input
                            value={optInStudentId}
                            onChange={(e) => setOptInStudentId(e.target.value)}
                            disabled={studentIdLocked}
                            placeholder={studentIdLocked ? "Student ID (locked)" : "Student ID — you can only set this once"}
                            title={studentIdLocked ? "Your student ID is locked. Only your teacher can change it." : undefined}
                            className="h-9 w-full rounded-md border bg-background px-2 text-sm disabled:cursor-not-allowed disabled:opacity-60"
                          />
                          {studentIdLocked ? (
                            <p className="text-xs text-muted-foreground">Student ID locked — only your teacher can change it.</p>
                          ) : null}
                          <div className="flex gap-2">
                            <Button size="sm" onClick={() => void saveOptIn()} disabled={optInBusy}>{optInBusy ? "Saving…" : "Save"}</Button>
                            <Button size="sm" variant="outline" onClick={() => setOptInOpen(false)}>Cancel</Button>
                          </div>
                        </div>
                      ) : null}
                      <div className="max-h-72 overflow-y-auto">
                        {!leaderboard ? (
                          <p className="text-sm text-muted-foreground">Loading…</p>
                        ) : leaderboard.entries.length === 0 ? (
                          <p className="text-sm text-muted-foreground">No one on the board yet — opt in and solve a challenge.</p>
                        ) : (
                          <>
                            {leaderboard.frozen ? (
                              <p className="mb-2 text-xs text-amber-500">⏸️ Leaderboard frozen — new solves are hidden until the end.</p>
                            ) : null}
                            <table className="w-full border-collapse text-sm">
                              <thead>
                                <tr className="border-b text-left text-xs text-muted-foreground">
                                  <th className="py-1 pr-2">#</th>
                                  <th className="py-1 pr-2">Name</th>
                                  <th className="py-1 pr-2 text-right">Solved</th>
                                  <th className="py-1 text-right">{leaderboard.scoringMode === "icpc" ? "Penalty" : "Points"}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {leaderboard.entries.map((e, i) => (
                                  <tr key={e.userId} className="border-b">
                                    <td className="py-1 pr-2">{i + 1}</td>
                                    <td className="py-1 pr-2">{e.displayName}</td>
                                    <td className="py-1 pr-2 text-right">{e.solved}</td>
                                    <td className="py-1 text-right font-semibold">{leaderboard.scoringMode === "icpc" ? e.penalty : e.points}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="max-h-96 overflow-auto">
                      {!progressData ? (
                        <p className="text-sm text-muted-foreground">Loading…</p>
                      ) : progressData.members.length === 0 ? (
                        <p className="text-sm text-muted-foreground">No competitors in your contest yet. Only the host can see this.</p>
                      ) : (
                        <table className="w-full border-collapse text-xs">
                          <thead>
                            <tr className="border-b text-left text-muted-foreground">
                              <th className="py-1 pr-2">Competitor</th>
                              {progressData.challenges.map((c) => (
                                <th key={c.id} className="py-1 pr-2" title={c.slug}>{c.slug.replace(/^(py|cpp)-/, "")}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {progressData.members.map((m) => (
                              <tr key={m.userId} className="border-b">
                                <td className="py-1 pr-2">{m.displayName}</td>
                                {m.statuses.map((s, i) => (
                                  <td key={i} className="py-1 pr-2 text-center" title={s}>
                                    {s === "solved" ? "✓" : s === "attempted" ? "•" : "·"}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                  </>
                  )}
                </>
              )}
            </DialogContent>
          </Dialog>
  );

  if (workspaceScreen === "projects") {
    return (
      <main className="studio-dark studio-shell">
        {importBusy ? (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 ">
            <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-[var(--shadow-float)]">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-100">Importing project…</p>
                <span className="text-xs text-slate-400">
                  {importProgress.total ? `${importProgress.current}/${importProgress.total}` : "Preparing…"}
                </span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-200"
                  style={{ width: importProgress.total ? `${Math.round((importProgress.current / importProgress.total) * 100)}%` : "100%" }}
                />
              </div>
              <p className="mt-2 text-xs text-slate-400">Parsing files and optimising images. Large archives can take a moment.</p>
            </div>
          </div>
        ) : null}
        <StudioHome
          isSignedIn={isSignedIn}
          ready={authLoaded}
          isAdmin={isAdmin}
          show={{
            newProject: buttonVisibility?.newProject ?? true,
            learn: buttonVisibility?.learn ?? true,
            contests: buttonVisibility?.contests ?? true,
          }}
          onNewProject={() => createNewProject()}
          onLearn={(resume) => { setLearnResume(resume); navigateScreen("learn"); }}
          onContests={navigateContests}
        >
        <section id="projects" className={homeStyles.section}>
        {/* Shared project banner */}
        {shareLoading ? (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-center">
            <p className="text-sm text-emerald-300">Loading shared project...</p>
          </div>
        ) : sharedProject ? (
          <div className="mb-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <p className="text-sm font-semibold text-emerald-300">Shared project: {sharedProject.name}</p>
                <p className="text-xs text-emerald-400/80 mt-0.5">{sharedProject.entries?.filter((e: any) => e.kind === "file").length || 0} files</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const projectId = makeProjectId();
                  const now = new Date().toISOString();
                  const snapshot: SavedProjectData = {
                    id: projectId,
                    name: `${sharedProject.name} (copy)`,
                    entries: sharedProject.entries || [],
                    selectedPath: sharedProject.selectedPath || "main.tex",
                    lastCompileAt: "Not compiled yet",
                    updatedAt: now,
                    editorMode: sharedProject.editorMode || "latex",
                  };
                  persistProjectSnapshot(snapshot);
                  queueServerProjectSync(snapshot);
                  setActiveProjectId(projectId);
                  setProjectName(snapshot.name);
                  setProjectEntries(snapshot.entries);
                  setSelectedPath(snapshot.selectedPath);
                  setEditorMode(snapshot.editorMode || (
                    snapshot.entries?.some((e) => e.path.endsWith(".py")) ? "python"
                    : snapshot.entries?.some((e) => e.path.endsWith(".cpp")) ? "cpp"
                    : "latex"
                  ));
                  setCompileNotice(`Copied "${sharedProject.name}" to your projects.`);
                  setWorkspaceScreen("editor");
                  setSharedProject(null);
                }}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-600"
              >
                Copy to My Projects
              </button>
            </div>
          </div>
        ) : shareId ? (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-center">
            <p className="text-sm text-rose-300">Shared project not found or has expired.</p>
          </div>
        ) : null}

        <div className={homeStyles.head}>
          <div>
            <h2>Your projects</h2>
            <p className={homeStyles.soft} role="status">
              {savedProjects.length ? `${savedProjects.length} project${savedProjects.length === 1 ? "" : "s"}${searchQuery.trim() ? `, ${filteredProjects.length} found` : ""}. ` : ""}
              {fetchingList
                ? savedProjects.length ? "Checking your account for changes…" : "Getting your projects from your account…"
                : isSignedIn && projectList === "failed"
                ? "Your account could not be reached. "
                : usesAccountStorage
                ? "Saved to your account."
                : isSignedIn
                  ? "Your account could not be reached, so work is saved in this browser."
                  : "Saved in this browser only. Sign in to keep them on every device."}
              {isSignedIn && projectList === "failed" ? (
                <button type="button" onClick={() => setListAttempt((n) => n + 1)} style={{ font: "inherit", textDecoration: "underline" }}>Try again</button>
              ) : null}
            </p>
          </div>
          <button type="button" onClick={() => void createNewProject()} className={`${homeStyles.secondary} ${homeStyles.small}`}>New project</button>
              <input
                ref={folderUploadRef}
                type="file"
                multiple
                accept="image/*,.png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,.ico,.pdf,.tex,.sty,.cls,.bst,.md,.txt,.bib,.csv,.tsv,.json,.py,.cpp,.cc,.c,.h,.hpp,.ttf,.otf"
                style={{ position: "absolute", left: -9999, top: 0, width: 1, height: 1, opacity: 0 }}
                aria-hidden="true"
                tabIndex={-1}
                onChange={handleFolderUpload}
              />
        </div>
        <div className="studio-dashboard-header">
          {savedProjects.length > 3 ? (
          <div className="flex items-center gap-2">
            <div className="studio-search-wrapper" style={{ flex: 1 }}>
              <svg viewBox="0 0 20 20" className="studio-search-icon" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="9" cy="9" r="4" />
                <path d="M12.5 12.5L16 16" strokeLinecap="round" />
              </svg>
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Find a project"
                aria-label="Find a project"
                className="studio-search"
              />
            </div>
            {savedProjects.length > 1 ? (
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as "updated" | "name")}
                aria-label="Sort projects"
                className="studio-sort-select"
              >
                <option value="updated">Recently updated</option>
                <option value="name">Name A–Z</option>
              </select>
            ) : null}
          </div>
          ) : null}
        </div>

        {/* Project cards grid */}
        {savedProjects.length === 0 && isSignedIn && projectList === "failed" ? null : savedProjects.length === 0 && !fetchingList ? (
          <div className={homeStyles.empty}>
            <p>Nothing here yet. Start a paper, a Python script or a C++ program from a blank page, a template, or a ZIP you already have.</p>
          </div>
        ) : savedProjects.length === 0 ? (
          <div className="studio-project-grid">
            {[1, 2, 3].map((i) => (
              <div key={i} className="studio-project-card" style={{ minHeight: 100 }}>
                <div className="animate-pulse" style={{ height: 16, width: "60%", marginBottom: 8, borderRadius: 4, background: "var(--border)" }} />
                <div className="animate-pulse" style={{ height: 12, width: "40%", borderRadius: 4, background: "var(--border)" }} />
              </div>
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          <div style={{ textAlign: "center", padding: "40px 20px" }}>
            <p style={{ fontSize: 14, fontWeight: 500, color: "var(--text-secondary, #94a3b8)" }}>No projects match &ldquo;{searchQuery}&rdquo;</p>
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="studio-btn studio-btn-secondary"
              style={{ marginTop: 12 }}
            >
              Clear search
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
            {(fewProjects ? [{ key: "all", label: "", color: "", projects: filteredProjects }] : dashboardGroups).map((group) => {
              const isOpen = fewProjects || openFolders.has(group.key);
              return (
              <section key={group.key} style={fewProjects ? undefined : { border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface)", overflow: "hidden" }}>
                {fewProjects ? null : (
                <button
                  type="button"
                  onClick={() => toggleProjectFolder(group.key)}
                  style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", padding: "12px 14px", border: "none", borderBottom: isOpen ? `1px solid var(--border-color, #334155)` : "none", background: "transparent", cursor: "pointer", textAlign: "left" }}
                >
                  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke={group.color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h3L9 5.5h6.5A1.5 1.5 0 0 1 17 7v7.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5v-9z" />
                  </svg>
                  <span style={{ fontSize: 16, fontWeight: 600, color: "var(--foreground)" }}>{group.label}</span>
                  <span style={{ fontSize: 14, color: "var(--muted)", marginLeft: "auto" }}>
                    {group.projects.length} project{group.projects.length !== 1 ? "s" : ""}
                  </span>
                  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="var(--text-muted, #64748b)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: isOpen ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 0.15s" }}>
                    <path d="M7 5l5 5-5 5" />
                  </svg>
                </button>
                )}
                {isOpen ? (
                <div className="studio-project-grid" style={fewProjects ? undefined : { padding: 12 }}>
                  {group.projects.map((item, index) => {
                    const isActive = item.id === activeProjectId;
                    const snapshot = savedProjectSnapshots.find((s) => s.id === item.id);
                    const { fileCount = 0, snippet: codeSnippet = "" } = snapshot ? summarizeFiles(snapshot.entries) : item;
                    const mode = item.type || snapshot?.editorMode || (
                      snapshot?.entries?.some((e: ProjectEntry) => e.path.endsWith(".py")) ? "python"
                      : snapshot?.entries?.some((e: ProjectEntry) => e.path.endsWith(".cpp")) ? "cpp"
                      : "latex"
                    );

                    return (
                      <article
                        key={item.id}
                        className="studio-project-card"
                        data-mode={mode}
                        style={{
                          animationDelay: `${Math.min(index, 15) * 55}ms`,
                          ...(isActive ? { borderColor: "var(--accent)" } : {}),
                        }}
                      >
                        {item.coverDataUrl ? (
                          <div className="studio-project-cover">
                            <img src={item.coverDataUrl} alt={`${item.name} preview`} loading="lazy" />
                          </div>
                        ) : (
                          <div className="studio-project-cover studio-project-cover-code" aria-hidden="true">
                            <pre>{codeSnippet || (mode === "python" ? "Py" : mode === "cpp" ? "C++" : "TeX")}</pre>
                          </div>
                        )}
                        <p className="studio-project-card-name">{item.name}</p>
                        <p className="studio-project-card-meta">
                          Edited {new Date(item.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
                          {fileCount > 0 ? `, ${fileCount} file${fileCount !== 1 ? "s" : ""}` : ""}
                        </p>
                        <div className="studio-project-card-tags">
                          {(() => {
                            if (mode === "python") {
                              return (
                                <span className="studio-tag">
                                  <span className="studio-tag-dot" style={{ background: "#4ade80" }} />
                                  Python
                                </span>
                              );
                            }
                            if (mode === "cpp") {
                              return (
                                <span className="studio-tag">
                                  <span className="studio-tag-dot" style={{ background: "#f97316" }} />
                                  C++
                                </span>
                              );
                            }
                            return (
                              <span className="studio-tag">
                                <span className="studio-tag-dot" style={{ background: "#818cf8" }} />
                                LaTeX
                              </span>
                            );
                          })()}
                        </div>
                        <div className="studio-project-card-actions">
                          <button
                            type="button"
                            onClick={() => {
                              if (item.id !== activeProjectId) saveCurrentProject();
                              void loadSavedProject(item.id);
                            }}
                            disabled={openingProjectId === item.id}
                            className="studio-btn studio-btn-primary studio-card-btn"
                            title={`Open ${item.name}`}
                            aria-label={`Open ${item.name}`}
                          >
                            <svg viewBox="0 0 20 20" className="studio-card-btn-icon" aria-hidden="true"><path d="M6 4l9 6-9 6V4z" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            <span className="studio-card-btn-label">{openingProjectId === item.id ? "Opening…" : "Open"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (item.id !== activeProjectId) saveCurrentProject();
                              void loadSavedProject(item.id).then((opened) => {
                                if (opened) setTimeout(() => void downloadProjectBundle(), 500);
                              });
                            }}
                            className="studio-btn studio-btn-secondary studio-card-btn"
                            title={`Download ${item.name}`}
                            aria-label={`Download ${item.name}`}
                          >
                            <svg viewBox="0 0 20 20" className="studio-card-btn-icon" aria-hidden="true"><path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            <span className="studio-card-btn-label">Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void renameSavedProject(item.id)}
                            className="studio-btn studio-btn-secondary studio-card-btn"
                            title={`Rename ${item.name}`}
                            aria-label={`Rename ${item.name}`}
                          >
                            <svg viewBox="0 0 20 20" className="studio-card-btn-icon" aria-hidden="true"><path d="M13.5 4.5l2 2L7 15H5v-2l8.5-8.5z" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            <span className="studio-card-btn-label">Rename</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteSavedProject(item.id)}
                            className="studio-btn studio-btn-danger studio-card-btn"
                            title={`Delete ${item.name}`}
                            aria-label={`Delete ${item.name}`}
                          >
                            <svg viewBox="0 0 20 20" className="studio-card-btn-icon" aria-hidden="true"><path d="M5 6h10M8 6V4h4v2m-5 0l.5 10h5L13 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            <span className="studio-card-btn-label">Delete</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
                ) : null}
              </section>
              );
            })}
          </div>
        )}
        </section>
        </StudioHome>
        {challengesDialog}
        {renderNewProjectDialog()}
        {groupsOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setGroupsOpen(false); }}>
            <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto overscroll-contain">
              <DialogHeader>
                <DialogTitle>Practical groups</DialogTitle>
                <DialogDescription>
                  Join a practical group — up to 50 students per group.
                </DialogDescription>
              </DialogHeader>
              {/* "Assess whole class" visibility follows the dashboard's Studio Button Visibility
                  config (single source of truth, default admin-only). The whole-class API itself stays
                  admin-only in app/api/groups/assess/route.ts — this only controls button visibility.
                  All admin-only actions here are additionally hidden when signed out, regardless of
                  any role config that happens to include the public "user" role. */}
              {isSignedIn && (groupsIsAdmin || Boolean(buttonVisibility && buttonVisibility.assessClass)) ? (
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  {(buttonVisibility ? buttonVisibility.assessClass : groupsIsAdmin) ? (
                    <button
                      type="button"
                      onClick={() => void openAssess(CLASS_ASSESS_GROUP)}
                      className="studio-btn"
                      style={{ background: "#1c2b4a", color: "#fff", border: "none", fontWeight: 700, height: 30, fontSize: 11, padding: "0 10px" }}
                      title="Assess all students across every group"
                    >
                      Assess whole class
                    </button>
                  ) : null}
                  {groupsIsAdmin ? (
                    <>
                      <button type="button" onClick={openCreateGroup} className="studio-btn studio-btn-primary" style={{ height: 30, fontSize: 11, padding: "0 10px" }}>
                        <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M10 4v12M4 10h12" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        New group
                      </button>
                      <a href="/api/groups/pdf?group=all" download className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px", textDecoration: "none" }} title="Download all students with marks (PDF)">
                        <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        All students (PDF)
                      </a>
                      <a href="/api/groups/excel?group=all" download className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px", textDecoration: "none" }} title="Download all students with marks (Excel)">
                        All students (Excel)
                      </a>
                    </>
                  ) : null}
                </div>
              ) : null}
              {!isSignedIn ? (
                <div className="studio-groups-lock">
                  <svg viewBox="0 0 20 20" style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" strokeWidth="1.8">
                    <rect x="5" y="9" width="10" height="8" rx="1.5" />
                    <path d="M7 9V6a3 3 0 0 1 6 0v3" strokeLinecap="round" />
                  </svg>
                  <SignInButton mode="redirect">
                    <button type="button" className="studio-groups-signin">Sign in to join a practical group.</button>
                  </SignInButton>
                </div>
              ) : groupsError ? (
                <div className="studio-groups-lock">
                  <span>{groupsError}</span>
                  <button type="button" onClick={() => void loadGroups()} className="studio-btn studio-btn-secondary" style={{ height: 28, fontSize: 11, padding: "0 10px" }}>
                    Retry
                  </button>
                </div>
              ) : groupsLoading ? (
                <p style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>Loading groups…</p>
              ) : (
                <div className="studio-groups-grid">
                  {groups.map((g) => {
                    const full = g.members >= g.capacity;
                    const pct = Math.min(100, Math.round((g.members / g.capacity) * 100));
                    const pctColor = full ? "#ef4444" : pct >= 70 ? "#f59e0b" : "#4ade80";
                    const inAnyGroup = groups.some((x) => x.joined);
                    return (
                      <article key={g.id} className="studio-group-card">
                        <div>
                          <p className="studio-group-name">{g.name}</p>
                          <p className="studio-group-schedule">{g.schedule}</p>
                        </div>
                        <div className="studio-group-capacity">
                          <div className="studio-group-bar"><div style={{ width: `${pct}%`, background: pctColor }} /></div>
                          <span className="studio-group-pct" style={{ color: pctColor }}>{pct}% full</span>
                          <span className="studio-group-count">{g.members}/{g.capacity}</span>
                        </div>
                        <div className="studio-group-actions">
                          {g.joined ? (
                            <button type="button" onClick={() => openSwitchGroup(g.id)} className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 12px" }} title="Switch to another group">
                              Switch
                            </button>
                          ) : !inAnyGroup ? (
                            <button type="button" onClick={() => openJoinGroup(g.id)} disabled={full || groupsBusy === g.id} className="studio-btn studio-btn-primary" style={{ height: 30, fontSize: 11, padding: "0 12px" }}>
                              {full ? "Full" : groupsBusy === g.id ? "Joining…" : "Join group"}
                            </button>
                          ) : null}
                          {g.joined && (!buttonVisibility || buttonVisibility.scores) ? (
                            <button type="button" onClick={() => void openScores(g.id)} className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px" }} title="View my practical and test scores">
                              My scores
                            </button>
                          ) : null}
                          {groupsIsAdmin || groupsIsAssistant ? (
                            <button type="button" onClick={() => void openAssess(g.id)} className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px" }} title="Assess students">
                              Assess
                            </button>
                          ) : null}
                          {groupsIsAdmin ? (
                            <>
                              <button type="button" onClick={() => openEditGroup(g)} className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px" }} title="Edit group">
                                Edit
                              </button>
                              <a href={`/api/groups/pdf?group=${g.id}`} download className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px", textDecoration: "none" }} title="Download roster PDF (with marks)">
                                <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="1.8">
                                  <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                                PDF
                              </a>
                              <a href={`/api/groups/excel?group=${g.id}`} download className="studio-btn studio-btn-ghost" style={{ height: 30, fontSize: 11, padding: "0 10px", textDecoration: "none" }} title="Download roster Excel (with marks)">
                                Excel
                              </a>
                              <button type="button" onClick={() => void handleDeleteGroup(g.id)} disabled={groupsBusy === g.id} className="studio-btn studio-btn-danger" style={{ height: 30, fontSize: 11, padding: "0 10px" }} title="Delete group">
                                {groupsBusy === g.id ? "…" : "Delete"}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </DialogContent>
          </Dialog>
        ) : null}
        {editGroupOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setEditGroupOpen(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Edit group</DialogTitle>
                <DialogDescription>Change the group name, schedule, or capacity.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-name">Name</Label>
                  <Input id="edit-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-schedule">Schedule</Label>
                  <Input id="edit-schedule" value={editSchedule} onChange={(e) => setEditSchedule(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-capacity">Capacity</Label>
                  <Input id="edit-capacity" type="number" min={1} max={200} value={editCapacity} onChange={(e) => setEditCapacity(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-sessions">Practicals</Label>
                  <Input id="edit-sessions" type="number" min={0} max={50} value={editSessionCount} onChange={(e) => setEditSessionCount(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-tests">Tests</Label>
                  <Input id="edit-tests" type="number" min={0} max={20} value={editTestCount} onChange={(e) => setEditTestCount(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-exams">Examinations</Label>
                  <Input id="edit-exams" type="number" min={0} max={20} value={editExamCount} onChange={(e) => setEditExamCount(e.target.value)} />
                </div>
                {editError ? <p className="text-xs font-semibold text-[var(--danger)]">{editError}</p> : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditGroupOpen(null)}>Cancel</Button>
                <Button onClick={() => void submitEditGroup()} disabled={groupsBusy === editGroupOpen}>Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {assessGroupOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setAssessGroupOpen(null); }}>
            <DialogContent className="flex h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:h-[88vh] sm:max-w-6xl">
              <DialogHeader className="px-4 pt-5 pr-12 pb-3 sm:px-6">
                <DialogTitle className="text-xl font-bold">{assessGroupOpen === CLASS_ASSESS_GROUP ? "Marks for the whole class" : `Marks for ${groups.find((g) => g.id === assessGroupOpen)?.name || "the group"}`}</DialogTitle>
                <DialogDescription>
                  {assessGroupOpen !== CLASS_ASSESS_GROUP ? <a href={`/api/groups/assess/export?group=${assessGroupOpen}`} download>Download as Excel</a> : "Every group together."}
                </DialogDescription>
              </DialogHeader>
              {assessData ? (
                <MarkEntry
                  groupId={assessGroupOpen}
                  data={assessData}
                  onData={updateAssessData}
                  onEditStudent={groupsIsAdmin && (!buttonVisibility || buttonVisibility.editStudent) ? openEditStudent : undefined}
                  onDeleteStudent={groupsIsAdmin && (!buttonVisibility || buttonVisibility.deleteStudent) ? openDeleteStudent : undefined}
                />
              ) : <p className="px-6 pb-6">{assessNotice || "Loading…"}</p>}
            </DialogContent>
          </Dialog>
        ) : null}
        {editStudent ? (
          <Dialog open onOpenChange={(open) => { if (!open) setEditStudent(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Edit student</DialogTitle>
                <DialogDescription>Update the name, student ID, and programme for this student.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-student-name">Name</Label>
                  <Input id="edit-student-name" value={editStudentName} onChange={(e) => setEditStudentName(e.target.value)} autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-student-surname">Surname</Label>
                  <Input id="edit-student-surname" value={editStudentSurname} onChange={(e) => setEditStudentSurname(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-student-id">Student ID</Label>
                  <Input id="edit-student-id" value={editStudentId} onChange={(e) => setEditStudentId(e.target.value)} placeholder="6 or 9 digits" inputMode="numeric" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-student-programme">Programme</Label>
                  <select id="edit-student-programme" value={editStudentProgramme} onChange={(e) => setEditStudentProgramme(e.target.value)} className="studio-sort-select" style={{ width: "100%" }}>
                    <option value="">Select programme</option>
                    {VALID_PROGRAMMES.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                {editStudentError ? (
                  <p className="text-xs font-semibold text-[var(--danger)]">{editStudentError}</p>
                ) : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditStudent(null)}>Cancel</Button>
                <Button onClick={() => void submitEditStudent()} disabled={editStudentBusy}>Save</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {deleteStudent ? (
          <Dialog open onOpenChange={(open) => { if (!open) setDeleteStudent(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Delete student</DialogTitle>
                <DialogDescription>
                  Delete {deleteStudent.name} {deleteStudent.surname} ({deleteStudent.studentId}) from this group?
                  This removes their marks and switch history for this group only — their account is not deleted.
                </DialogDescription>
              </DialogHeader>
              {deleteStudentError ? (
                <p className="text-xs font-semibold text-[var(--danger)]">{deleteStudentError}</p>
              ) : null}
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeleteStudent(null)}>Cancel</Button>
                <Button variant="destructive" onClick={() => void submitDeleteStudent()} disabled={deleteStudentBusy}>
                  {deleteStudentBusy ? "Deleting…" : "Delete"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {scoresGroupOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setScoresGroupOpen(null); }}>
            <DialogContent className="sm:max-w-xl">
              <DialogHeader>
                <DialogTitle>My scores — {groups.find((g) => g.id === scoresGroupOpen)?.name || "group"}</DialogTitle>
                <DialogDescription>Your practical, test, and exam marks, as released by your course staff.</DialogDescription>
              </DialogHeader>
              {!scoresData ? (
                <p style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>{scoresNotice || "Loading…"}</p>
              ) : (() => {
                const rows = [
                  ...scoresData.practicals.map((s) => ({ ...s, kind: "Practical" as const })),
                  ...scoresData.tests.map((s) => ({ ...s, kind: "Test" as const })),
                ];
                const total = rows.reduce((a, s) => a + (s.score ?? 0), 0);
                const maxTotal = rows.reduce((a, s) => a + s.maxMarks, 0);
                const isEmpty =
                  rows.length === 0 &&
                  scoresData.exams.length === 0 &&
                  scoresData.ca == null &&
                  scoresData.test3Capped == null;
                return (
                  <div className="space-y-4">
                    <div className="studio-scores-scroll">
                      <table className="studio-scores-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th style={{ textAlign: "right" }}>Score</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((s) => (
                            <tr key={`${s.kind}-${s.id}`}>
                              <td>{s.title}</td>
                              <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                                {s.score == null ? "—" : `${s.score} / ${s.maxMarks}`}
                              </td>
                            </tr>
                          ))}
                          {scoresData.test3Capped != null ? (
                            <tr>
                              <td style={{ fontWeight: 700 }}>Test 3 capped</td>
                              <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                                {formatCa(scoresData.test3Capped)}
                              </td>
                            </tr>
                          ) : null}
                          {scoresData.ca != null ? (
                            <tr>
                              <td style={{ fontWeight: 700 }}>Continuous Assessment (CA)</td>
                              <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                                {formatCa(scoresData.ca)}
                              </td>
                            </tr>
                          ) : null}
                          {scoresData.exams.map((s) => (
                            <tr key={`exam-${s.id}`}>
                              <td>{s.title}</td>
                              <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                                {s.score == null ? "—" : `${s.score} / ${s.maxMarks}`}
                              </td>
                            </tr>
                          ))}
                          {isEmpty ? (
                            <tr>
                              <td colSpan={2}>No marks have been released for this group yet.</td>
                            </tr>
                          ) : null}
                        </tbody>
                        {rows.length > 0 ? (
                          <tfoot>
                            <tr>
                              <td style={{ fontWeight: 700 }}>Total</td>
                              <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                                {total} / {maxTotal}
                              </td>
                            </tr>
                          </tfoot>
                        ) : null}
                      </table>
                    </div>
                    <DialogFooter>
                      <Button variant="outline" onClick={() => setScoresGroupOpen(null)}>Close</Button>
                    </DialogFooter>
                  </div>
                );
              })()}
            </DialogContent>
          </Dialog>
        ) : null}
        {createGroupOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setCreateGroupOpen(false); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>New practical group</DialogTitle>
                <DialogDescription>Create a new group students can join.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="create-name">Name</Label>
                  <Input id="create-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="create-schedule">Schedule</Label>
                  <Input id="create-schedule" value={editSchedule} onChange={(e) => setEditSchedule(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="create-capacity">Capacity</Label>
                  <Input id="create-capacity" type="number" min={1} max={200} value={editCapacity} onChange={(e) => setEditCapacity(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="create-practicals">Practicals</Label>
                  <Input id="create-practicals" type="number" min={0} max={50} value={editSessionCount} onChange={(e) => setEditSessionCount(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="create-tests">Tests</Label>
                  <Input id="create-tests" type="number" min={0} max={20} value={editTestCount} onChange={(e) => setEditTestCount(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="create-exams">Examinations</Label>
                  <Input id="create-exams" type="number" min={0} max={20} value={editExamCount} onChange={(e) => setEditExamCount(e.target.value)} />
                </div>
                {editError ? <p className="text-xs font-semibold text-[var(--danger)]">{editError}</p> : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateGroupOpen(false)}>Cancel</Button>
                <Button onClick={() => void submitCreateGroup()} disabled={groupsBusy === "__create__"}>Create</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {joinGroupOpen ? (
          <Dialog open onOpenChange={(open) => { if (!open) setJoinGroupOpen(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Join {groups.find((g) => g.id === joinGroupOpen)?.name || "group"}</DialogTitle>
                <DialogDescription>
                  Enter your name, surname, and programme to join this group.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="join-name">Name</Label>
                  <Input id="join-name" value={joinName} onChange={(e) => setJoinName(e.target.value)} placeholder="Your first name" autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="join-surname">Surname</Label>
                  <Input id="join-surname" value={joinSurname} onChange={(e) => setJoinSurname(e.target.value)} placeholder="Your surname" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="join-student-id">Student ID</Label>
                  <Input id="join-student-id" value={joinStudentId} onChange={(e) => setJoinStudentId(e.target.value)} placeholder="6 or 9 digits" inputMode="numeric" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="join-programme">Programme</Label>
                  <select id="join-programme" value={joinProgramme} onChange={(e) => setJoinProgramme(e.target.value)} className="studio-sort-select" style={{ width: "100%" }}>
                    <option value="">Select programme</option>
                    {VALID_PROGRAMMES.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
                {joinError ? (
                  <p className="text-xs font-semibold text-[var(--danger)]">{joinError}</p>
                ) : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setJoinGroupOpen(null)}>Cancel</Button>
                <Button onClick={() => void submitJoinGroup()} disabled={groupsBusy === joinGroupOpen}>
                  {groupsBusy === joinGroupOpen ? "Joining…" : "Join group"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
        {switchFromGroup ? (
          <Dialog open onOpenChange={(open) => { if (!open) setSwitchFromGroup(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Switch group</DialogTitle>
                <DialogDescription>
                  Moving from {groups.find((g) => g.id === switchFromGroup)?.name || "this group"}.
                  Your practical and test marks move with you.
                </DialogDescription>
              </DialogHeader>
              {switchError ? <p className="text-xs font-semibold text-[var(--danger)]">{switchError}</p> : null}
              {(() => {
                const options = groups.filter((g) => g.id !== switchFromGroup && !g.joined && g.members < g.capacity);
                if (options.length === 0) {
                  return <p style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>No other groups have space available right now.</p>;
                }
                return (
                  <div className="space-y-2">
                    {options.map((g) => (
                      <div key={g.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <div>
                          <p style={{ fontWeight: 600, fontSize: 13 }}>{g.name}</p>
                          <p style={{ fontSize: 11, color: "var(--text-muted, #64748b)" }}>{g.schedule} · {g.members}/{g.capacity}</p>
                        </div>
                        <Button variant="outline" onClick={() => void handleSwitchGroup(g.id)} disabled={switchBusy === g.id}>
                          {switchBusy === g.id ? "Switching…" : "Switch"}
                        </Button>
                      </div>
                    ))}
                  </div>
                );
              })()}
              <DialogFooter>
                <Button variant="outline" onClick={() => setSwitchFromGroup(null)}>Cancel</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
      </main>
    );
  }

  if (workspaceScreen === "learn") {
    return <LearnStudio resume={learnResume} onBack={() => navigateScreen("projects")} isSignedIn={isSignedIn} userId={userId} key={userId ?? "guest"} />;
  }

  return (
    <main className={`studio-dark studio-shell${isPhone ? " studio-phone" : isTouch ? " studio-touch" : ""}${isPhone && typing ? " studio-phone-typing" : ""}`}>
      <Dialog open={githubDialogOpen} onOpenChange={setGithubDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>GitHub settings</DialogTitle>
            <DialogDescription>
              {githubHasToken || githubHasInstallation
                ? "GitHub is connected. You can push projects from the studio."
                : "Connect GitHub so you can push projects from the studio."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 rounded-lg border p-3">
            <Label>GitHub App</Label>
            {githubHasInstallation ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-emerald-600">✓ Connected via GitHub App</p>
                <Button variant="destructive" size="sm" onClick={() => void disconnectGithubApp()}>
                  Disconnect
                </Button>
              </div>
            ) : githubAppAvailable ? (
              <Button variant="secondary" onClick={() => void connectGithubApp()}>
                Connect with GitHub App
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">GitHub App is not configured on this server.</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="gh-token">Personal access token (manual)</Label>
            <Input
              id="gh-token"
              type="password"
              placeholder="github_pat_… or ghp_…"
              value={githubTokenInput}
              onChange={(e) => setGithubTokenInput(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Create a token at github.com → Settings → Developer settings → Personal access tokens.
              A classic token needs <code>repo</code> scope; a fine-grained token needs <code>Contents</code> read/write.
            </p>
          </div>
          <DialogFooter>
            {githubHasToken ? (
              <Button variant="destructive" onClick={() => void clearGithubToken()}>Clear token</Button>
            ) : null}
            <Button onClick={() => void saveGithubToken()}>Save token</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Hidden file input for the tree/editor context-menu "Upload file" action.
          Rendered here too (not only on the projects screen) so the file picker
          can be triggered from the editor — previously folderUploadRef was null
          here and right-click upload silently did nothing. */}
      <input
        ref={folderUploadRef}
        type="file"
        multiple
        accept="image/*,.png,.jpg,.jpeg,.gif,.webp,.svg,.bmp,.ico,.pdf,.tex,.sty,.cls,.bst,.md,.txt,.bib,.csv,.tsv,.json,.py,.cpp,.cc,.c,.h,.hpp,.ttf,.otf"
        style={{ position: "absolute", left: -9999, top: 0, width: 1, height: 1, opacity: 0 }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={handleFolderUpload}
      />
      {/* Top bar */}
      {isPhone ? (
        <header className="studio-phonebar">
          <button type="button" className="studio-phonebar-icon" onClick={openProjectsBoard} aria-label="Back to projects">
            <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="studio-phonebar-name" onClick={() => showOnPhone("files")} aria-label={`${activeEntry?.path || "No file"}, open files`}>
            <strong>{activeEntry?.path.split("/").pop() || "No file"}</strong>
            <span>{autoSaveStatus === "saved" ? projectName : `${projectName}, saving`}</span>
          </button>
          <button
            type="button"
            className="studio-btn studio-btn-primary studio-phonebar-run"
            disabled={codeRunBusy || compileBusy}
            onClick={() => { (document.activeElement as HTMLElement | null)?.blur(); void compileProject(); }}
          >
            {isCodeMode ? (codeRunBusy ? "Running" : "Run") : compileBusy ? "Building" : "Build PDF"}
          </button>
        </header>
      ) : (
      <header className="studio-topbar">
        <div className="studio-topbar-left">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((o) => !o)}
            className="studio-btn studio-btn-ghost studio-mobile-menu-btn sm:hidden"
            aria-label="Menu"
            style={{ width: 32, padding: 0 }}
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 5h14M3 10h14M3 15h14" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={openProjectsBoard}
            className="studio-btn studio-btn-ghost"
            aria-label="Back to projects board"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden sm:inline">Back</span>
          </button>
          <span style={{ color: "var(--border-color, #334155)" }} className="hidden sm:inline">|</span>
          <button
            type="button"
            className="studio-topbar-title"
            title="Rename project"
            aria-label="Rename project"
            onClick={() => activeProjectId && void renameSavedProject(activeProjectId)}
            style={{ background: "none", border: "none", cursor: "pointer", padding: 0, color: "inherit", font: "inherit" }}
          >
            {projectName}
            <svg viewBox="0 0 20 20" style={{ width: 12, height: 12, marginLeft: 6, opacity: 0.6, verticalAlign: "middle" }} fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13.5 4.5l2 2L7 15H5v-2l8.5-8.5z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <span className={`studio-topbar-meta ${autoSaveStatus === "saved" ? "studio-status-saved" : autoSaveStatus === "unsaved" ? "studio-status-unsaved" : ""}`}>
            {autoSaveStatus === "saved" ? `Saved ${autoSaveTimestamp || ""}` : autoSaveStatus === "saving" ? "Saving..." : "Unsaved"}
          </span>
        </div>
        <div className="studio-topbar-right">
          {isCodeMode ? (
            <>
              <span className="studio-hide-phone" style={{ fontSize: 11, fontWeight: 600, color: "var(--text-secondary, #94a3b8)" }}>
                {editorMode === "python" ? "Python" : "C++"}
              </span>
              <button
                type="button"
                onClick={() => void compileProject()}
                disabled={codeRunBusy}
                className="studio-btn studio-btn-primary studio-run-button"
                aria-label={codeRunBusy ? "Running code" : "Run code"}
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" stroke="none">
                  <path d="M7 4l9 6-9 6V4z" />
                </svg>
                <span className="hidden sm:inline">{codeRunBusy ? "Running..." : "Run"}</span>
              </button>
              {editorMode === "python" ? (
                <button
                  type="button"
                  onClick={() => void runFigure()}
                  disabled={figureBusy}
                  className="studio-btn studio-btn-secondary studio-hide-phone"
                  aria-label="Generate figure"
                  title="Generate a matplotlib figure from this Python code"
                >
                  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M3 3v12a2 2 0 0 0 2 2h12" strokeLinecap="round" />
                    <path d="M7 11l3-3 3 3 4-4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="hidden sm:inline">{figureBusy ? "Generating..." : "Figure"}</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  const ext = editorMode === "python" ? ".py" : ".cpp";
                  const filename = activeEntry?.path || `program${ext}`;
                  const blob = new Blob([activeSource], { type: "text/plain;charset=utf-8" });
                  downloadBlob(blob, filename.split("/").pop() || filename);
                }}
                className="studio-btn studio-btn-secondary studio-hide-phone"
                aria-label="Download source file"
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="hidden sm:inline">Download</span>
              </button>
            </>
          ) : (
            <>
              {compileBusy ? (
                <button
                  type="button"
                  onClick={() => compileAbortRef.current?.abort()}
                  className="studio-btn studio-btn-secondary"
                  aria-label="Stop compile"
                  title="Stop compile"
                  style={{ background: "#ef4444", color: "#fff", border: "1px solid #dc2626" }}
                >
                  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="6" y="6" width="8" height="8" rx="1" />
                  </svg>
                  <span className="hidden sm:inline">Stop</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void compileProject()}
                disabled={compileBusy}
                className="studio-btn studio-btn-primary studio-run-button"
                aria-label={compileBusy ? "Compiling project" : "Compile project"}
                aria-busy={compileBusy}
              >
                {compileBusy ? (
                  <span className="studio-spinner" aria-hidden="true" />
                ) : (
                  <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M7 6l7 4-7 4V6z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
                <span className="hidden sm:inline">{compileBusy ? "Compiling..." : "Compile"}</span>
              </button>
              <button
                type="button"
                onClick={() => { cleanBuildNextRef.current = true; void compileProject(); }}
                disabled={compileBusy}
                className="studio-btn studio-btn-ghost studio-hide-phone"
                aria-label="Clean build (discard cached compilation)"
                title="Clean build — discard cached compilation state"
                style={{ height: 32, padding: "0 10px" }}
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M4 7h12M9 3h2l1 4M6 7l1 9h6l1-9M8.5 11h3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="hidden sm:inline">Clean</span>
              </button>
              <button
                type="button"
                onClick={() => void downloadProjectBundle()}
                className="studio-btn studio-btn-secondary studio-hide-phone"
                aria-label="Download project bundle"
              >
                <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="hidden sm:inline">Download</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={openCollaborateDialog}
            className="studio-btn studio-btn-secondary studio-collab-btn"
            aria-label="Collaborate"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM3 17v-1a4 4 0 0 1 4-4h2.5M14 12h4m-2-2v4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden sm:inline">Collaborate</span>
          </button>
          <button
            type="button"
            onClick={saveCurrentProject}
            className="studio-btn studio-btn-secondary studio-hide-phone"
            aria-label="Save current project"
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M4 3h10l2 2v12H4V3z" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7 3v5h6V3M7 14h6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="hidden sm:inline">Save</span>
          </button>
          <a
            href="/research-studio"
            className="studio-btn studio-btn-ghost studio-hide-phone"
            aria-label="Back to Research Studio home"
            title="Back to Research Studio home"
            style={{ width: 32, padding: 0, textDecoration: "none" }}
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 9l7-6 7 6v8a1 1 0 0 1-1 1h-4v-5H8v5H4a1 1 0 0 1-1-1V9z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
          {isAdmin ? (
            <a
              href="/dashboard"
              className="studio-btn studio-btn-ghost"
              aria-label="Admin dashboard"
              title="Admin dashboard"
              style={{ textDecoration: "none" }}
            >
              <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M3 4h4v4H3zM8 4h4v4H8zM13 4h4v4h-4zM3 10h4v4H3zM8 10h4v4H8zM13 10h4v4h-4z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="hidden sm:inline">Dashboard</span>
            </a>
          ) : null}
          <button
            type="button"
            onClick={switchUiTheme}
            className="studio-btn studio-btn-ghost"
            aria-label={uiTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            title={uiTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            style={{ width: 32, padding: 0 }}
          >
            {uiTheme === "dark" ? (
              <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="10" cy="10" r="3.2" />
                <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M16 12.2A7 7 0 1 1 7.8 4a5.5 5.5 0 0 0 8.2 8.2z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="studio-btn studio-btn-ghost"
            aria-label="Send feedback"
            title="Send feedback"
            style={{ width: 32, padding: 0 }}
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 11a8 8 0 1 1 14 0v3a2 2 0 0 1-2 2h-2l-3 3-3-3H5a2 2 0 0 1-2-2v-3z" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7 9h6M7 12h4" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setShowShortcuts((c) => !c)}
            className="studio-btn studio-btn-ghost studio-hide-phone"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts"
            style={{ width: 32, padding: 0 }}
          >
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="10" cy="10" r="7" />
              <path d="M10 9v4M10 6.5v.5" strokeLinecap="round" />
            </svg>
          </button>
          <StudioAccount />
        </div>
      </header>
      )}

      {currentAccessLevel === "read" ? (
        <div className="studio-readonly-banner">
          <span>Read-only access — you can view and copy this project, but not edit it.</span>
        </div>
      ) : null}

      {/* ── Menu Bar ──────────────────────────────── */}
      <div
        ref={menubarRef}
        className={mobileMenuOpen ? "studio-menubar studio-menubar-open" : "studio-menubar"}
        onMouseLeave={() => {
          if (isPhone) return;
          if (menuHoverTimerRef.current) {
            clearTimeout(menuHoverTimerRef.current);
            menuHoverTimerRef.current = null;
          }
          menuCloseTimerRef.current = setTimeout(() => {
            setOpenMenu("");
          }, 200);
        }}
      >
        {[
          {
            label: "File", key: "file", items: [
              { label: <>New Project</>, action: () => { setOpenMenu(""); createNewProject(); } },
              { label: <>Open Project</>, action: () => { setOpenMenu(""); openProjectsBoard(); } },
              "-",
              { label: <>Save</>, action: () => { setOpenMenu(""); saveCurrentProject(); } },
              ...(isPhone ? [
                { label: "Rename project", action: () => { setOpenMenu(""); if (activeProjectId) void renameSavedProject(activeProjectId); } },
                { label: "Collaborate", action: () => { setOpenMenu(""); openCollaborateDialog(); } },
              ] : []),
              { label: <>Download ZIP</>, action: () => { setOpenMenu(""); void downloadProjectBundle(); } },
              ...(!isCodeMode ? [
                "-",
                { label: <>Export to Word (.docx)</>, action: () => { setOpenMenu(""); void exportDocument("docx"); } },
                { label: <>Export to Markdown</>, action: () => { setOpenMenu(""); void exportDocument("md"); } },
              ] as any[] : []),
              "-",
              { label: <>Import a project</>, action: () => { setOpenMenu(""); createNewProject("zip"); } },
              "-",
              { label: <>Push to GitHub <kbd className="studio-menu-kbd">Ctrl+S</kbd></>, action: () => { setOpenMenu(""); void handlePushButton(); } },
              { label: <>Open from GitHub</>, action: () => { setOpenMenu(""); void openFromGithub(); } },
              { label: <>GitHub Settings</>, action: () => { setOpenMenu(""); void githubSettings(); } },
            ]
          },
          {
            label: "Edit", key: "edit", items: [
              { label: <>Undo <kbd className="studio-menu-kbd">Ctrl+Z</kbd></>, action: () => { setOpenMenu(""); undo(); } },
              { label: <>Redo <kbd className="studio-menu-kbd">Ctrl+Y</kbd></>, action: () => { setOpenMenu(""); redo(); } },
              "-",
              { label: <>Cut <kbd className="studio-menu-kbd">Ctrl+X</kbd></>, action: () => { setOpenMenu(""); void editCut(); } },
              { label: <>Copy <kbd className="studio-menu-kbd">Ctrl+C</kbd></>, action: () => { setOpenMenu(""); void editCopy(); } },
              { label: <>Paste <kbd className="studio-menu-kbd">Ctrl+V</kbd></>, action: () => { setOpenMenu(""); void editPaste(); } },
              { label: <>Select All <kbd className="studio-menu-kbd">Ctrl+A</kbd></>, action: () => { setOpenMenu(""); editSelectAll(); } },
              "-",
              { label: <>Find <kbd className="studio-menu-kbd">Ctrl+F</kbd></>, action: () => { setOpenMenu(""); setFindPanelOpen(true); setReplacePanelOpen(false); } },
              { label: <>Replace <kbd className="studio-menu-kbd">Ctrl+H</kbd></>, action: () => { setOpenMenu(""); setFindPanelOpen(true); setReplacePanelOpen(true); } },
            ]
          },
          editorMode === "latex" ? {
            label: "Insert", key: "insert", items: [
              { label: "Section", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\section{}\n", cursorOffset: 9 }); } },
              { label: "Subsection", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\subsection{}\n", cursorOffset: 12 }); } },
              "-",
              { label: "Inline Math", action: () => { setOpenMenu(""); insertEditorSnippet({ before: "$", after: "$", placeholder: "math" }); } },
              { label: "Equation Block", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\begin{equation}\n  \n\\end{equation}\n", cursorOffset: 18 }); } },
              "-",
              { label: "Figure", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{}\n  \\caption{}\n  \\label{}\n\\end{figure}\n", cursorOffset: 62 }); } },
              { label: "Table", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\begin{table}[htbp]\n  \\centering\n  \\caption{}\n  \\begin{tabular}{lcc}\n    \\toprule\n     &  & \\\\\n    \\midrule\n     &  & \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}\n", cursorOffset: 41 }); } },
              "-",
              { label: "Symbols", action: () => { setOpenMenu(""); setLatexTool("symbols"); } },
              { label: "Result from your Python code", action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\fromcode{", after: "}" }); setTimeout(() => { if (editorViewRef.current) startCompletion(editorViewRef.current); }, 60); } },
              { label: "Table from cells or Excel", action: () => { setOpenMenu(""); setLatexTool("table"); } },
              { label: "Citation", action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\cite{", after: "}" }); } },
              { label: "Find papers for this sentence", action: () => { setOpenMenu(""); void findPapers(true); } },
              { label: "Citation from DOI", action: () => { setOpenMenu(""); void importCitationFromDoi(); } },
              { label: "CSV to LaTeX table", action: () => { setOpenMenu(""); void generateLatexTableFromCsv(); } },
              { label: "Reference", action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\ref{", after: "}", placeholder: "key" }); } },
              { label: "Bullet List", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\begin{itemize}\n  \\item \n\\end{itemize}\n", cursorOffset: 17 }); } },
              { label: "Numbered List", action: () => { setOpenMenu(""); insertEditorSnippet({ block: "\\begin{enumerate}\n  \\item \n\\end{enumerate}\n", cursorOffset: 18 }); } },
            ]
          } : null,
          {
            label: "Format", key: "format", items: isCodeMode ? [
              { label: <>Comment <kbd className="studio-menu-kbd">Ctrl+/</kbd></>, action: () => { setOpenMenu(""); toggleLineComment(); } },
              { label: "Indent", action: () => { setOpenMenu(""); indentSelection(); } },
              { label: "Outdent", action: () => { setOpenMenu(""); outdentSelection(); } },
              { label: <>Duplicate line <kbd className="studio-menu-kbd">Ctrl+Shift+D</kbd></>, action: () => { setOpenMenu(""); duplicateLine(); } },
            ] : [
              { label: <>Bold <kbd className="studio-menu-kbd">Ctrl+B</kbd></>, action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\textbf{", after: "}", placeholder: "text" }); } },
              { label: <>Italic <kbd className="studio-menu-kbd">Ctrl+I</kbd></>, action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\textit{", after: "}", placeholder: "text" }); } },
              { label: "Underline", action: () => { setOpenMenu(""); insertEditorSnippet({ before: "\\underline{", after: "}", placeholder: "text" }); } },
            ]
          },
          {
            label: "AI Write", key: "ai", items: isCodeMode ? [
              { label: "Explain code", action: () => { setOpenMenu(""); void runAiWriting("explain"); } },
              { label: "Fix code", action: () => { setOpenMenu(""); void runAiWriting("fix"); } },
              { label: "Add comments", action: () => { setOpenMenu(""); void runAiWriting("comment"); } },
            ] : [
              { label: "Summarize selection", action: () => { setOpenMenu(""); void runAiWriting("summarize"); } },
              { label: "Rewrite selection", action: () => { setOpenMenu(""); void runAiWriting("rewrite"); } },
              { label: "Expand selection", action: () => { setOpenMenu(""); void runAiWriting("expand"); } },
              { label: "Improve grammar & flow", action: () => { setOpenMenu(""); void runAiWriting("improve"); } },
              "-",
              { label: "Review paper (peer review)", action: () => { setOpenMenu(""); void runAiReview(); } },
            ]
          },
          ...(isCodeMode ? [{
            label: "Challenges", key: "challenges", items: [
              { label: "Open Challenges", action: () => { setOpenMenu(""); void openChallengesPanel(); } },
              { label: "Contests (join / create)", action: () => { setOpenMenu(""); void openChallengesPanel("cohorts"); } },
              "-",
              { label: "Leaderboard", action: () => { setOpenMenu(""); void openChallengesPanel("leaderboard"); } },
              { label: "Results (host)", action: () => { setOpenMenu(""); void openChallengesPanel("progress"); } },
            ]
          }] as any[] : []),
          {
            label: "View", key: "view", items: [
              ...(!isCodeMode ? [{ label: rightPaneCollapsed ? "Show PDF Preview" : "Hide PDF Preview", action: () => { setOpenMenu(""); setRightPaneCollapsed(!rightPaneCollapsed); } }] as any[] : []),
              { label: leftPaneCollapsed ? "Show File Tree" : "Hide File Tree", action: () => { setOpenMenu(""); setLeftPaneCollapsed(!leftPaneCollapsed); } },
              "-",
              { label: "Version History", action: () => { setOpenMenu(""); setHistoryOpen(true); } },
              ...(!isCodeMode ? [{ label: spellcheckEnabled ? "Disable Spell Check" : "Enable Spell Check", action: () => { setOpenMenu(""); setSpellcheckEnabled((v) => !v); } }] as any[] : []),
              ...(!isCodeMode ? [{ label: suggestReferences ? "Stop Suggesting References" : "Suggest References", action: () => {
                setOpenMenu("");
                localStorage.setItem("studio-suggest-references", suggestReferences ? "off" : "on");
                setSuggestReferences(!suggestReferences);
                setSuggested(null);
              } }] as any[] : []),
              ...(editorMode === "cpp" ? [{ label: checkMemory ? "Run Faster, Without Memory Checks" : "Check Memory When Running", action: () => {
                setOpenMenu("");
                localStorage.setItem("studio-check-memory", checkMemory ? "off" : "on");
                setCheckMemory(!checkMemory);
              } }] as any[] : []),
              { label: "Keyboard Shortcuts", action: () => { setOpenMenu(""); setShowShortcuts(!showShortcuts); } },
              "-",
              ...(isPhone ? [
                { label: "Larger text", action: () => changeEditorFontSize(1) },
                { label: "Smaller text", action: () => changeEditorFontSize(-1) },
                { label: uiTheme === "dark" ? "Light look" : "Dark look", action: () => switchUiTheme() },
                ...(editorMode === "python" ? [{ label: "Make a figure from this code", action: () => void runFigure() }] : []),
                ...(!isCodeMode ? [{ label: "Clean build", action: () => { cleanBuildNextRef.current = true; void compileProject(); } }] : []),
              ] : isCodeMode ? [{ label: terminalOpen ? "Hide Terminal" : "Terminal", action: () => { setOpenMenu(""); setTerminalOpen((o) => !o); } }] : []),
            ]
          },
          {
            label: "Help", key: "help", items: [
              ...(isPhone ? [{ label: "Send feedback", action: () => { setOpenMenu(""); setFeedbackOpen(true); } }] : []),
              { label: "FAQ", action: () => { setOpenMenu(""); window.open("/faq", "_blank"); } },
              { label: "Keyboard Shortcuts", action: () => { setOpenMenu(""); setShowShortcuts(true); } },
              "-",
              { label: "Terms of Service", action: () => { setOpenMenu(""); window.open("/terms", "_blank"); } },
              { label: "Privacy Policy", action: () => { setOpenMenu(""); window.open("/privacy", "_blank"); } },
            ]
          },
        ].filter(Boolean).map((menu: any) => (
          <div key={menu.key} className="studio-menu-group">
            <button
              type="button"
              onClick={() => openMenuWithSheet(menu.key)}
              onMouseEnter={() => {
                // A tap also fires this on phones, where it would fight the tap itself.
                if (isPhone) return;
                if (menuCloseTimerRef.current) {
                  clearTimeout(menuCloseTimerRef.current);
                  menuCloseTimerRef.current = null;
                }
                if (menuHoverTimerRef.current) clearTimeout(menuHoverTimerRef.current);
                menuHoverTimerRef.current = setTimeout(() => {
                  setOpenMenu(menu.key);
                }, 150);
              }}
              className={`studio-menu-trigger ${openMenu === menu.key ? "studio-menu-active" : ""}`}>{menu.label}</button>
            {openMenu === menu.key ? (
              <div className="studio-menu-dropdown">
                {menu.items.map((item: any, i: number) => (
                  item === "-" ? <hr key={i} className="studio-menu-divider" /> :
                  <button key={i} type="button" onClick={() => { item.action(); setMobileMenuOpen(false); }} className="studio-menu-item">{item.label}</button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      {/* Tab bar */}
      {activeOpenTabs.length > 0 ? (
        <div className="studio-tabbar">
          {activeOpenTabs.map((path) => (
            <div
              key={path}
              title={path}
              className={`studio-tab ${selectedPath === path ? "studio-tab-active" : ""}`}
              style={selectedPath === path ? { borderBottom: `2px solid ${fileTypeColor(path.split("/").pop() || "", false)}` } : undefined}
              onClick={() => { setSelectedPath(path); }}
            >
              <span>{path.split("/").pop() || path}</span>
              <button
                type="button"
                className="studio-tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenTabs((current) => {
                    const next = current.filter((t) => t !== path);
                    if (path === selectedPath && next.length) {
                      setSelectedPath(next[next.length - 1]);
                    }
                    return next;
                  });
                }}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Main panes */}
      <section
        ref={panesRef}
        hidden={isPhone && isCodeMode && phoneOutput}
        className={`studio-panes ${isCodeMode ? "studio-panes-code" : ""} ${leftPaneCollapsed ? "studio-panes-left-collapsed" : ""} ${rightPaneCollapsed ? "studio-panes-right-collapsed" : ""}`}
        style={{
          "--left-width": leftPaneCollapsed ? "40px" : `${leftPaneWidth}px`,
          "--right-width": rightPaneCollapsed ? "40px" : `${rightPaneWidth}px`,
        } as React.CSSProperties}
      >
        {/* Mobile left-drawer handle (opens the file tree) */}
        <button
          type="button"
          className="studio-drawer-handle"
          onClick={() => setLeftPaneCollapsed(false)}
          aria-label="Open project files"
          title="Open project files"
        >
          <svg viewBox="0 0 20 20" style={{ width: 16, height: 16 }} fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M7 4l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* File tree sidebar */}
        <aside className="studio-filetree">
          {leftPaneCollapsed ? (
            <button
              type="button"
              className="studio-collapsed-btn"
              onClick={() => setLeftPaneCollapsed(false)}
            >
              <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M7 4l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Files
            </button>
          ) : (
            <>
              <div className="studio-filetree-header">
                <div className="studio-project-switcher" ref={projectSwitcherRef}>
                  <button
                    type="button"
                    className="studio-project-switcher-trigger"
                    onClick={toggleProjectSwitcher}
                    title="Switch project"
                  >
                    <span className="studio-project-switcher-name">{projectName || (openingProjectId ? "Opening…" : "Untitled project")}</span>
                    <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M6 8l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  {projectSwitcherOpen ? (
                    <div className="studio-project-switcher-menu">
                      <div className="studio-project-switcher-menu-actions">
                        <button type="button" onClick={() => { setProjectSwitcherOpen(false); void createNewProject(); }}>＋ New project</button>
                        <button type="button" onClick={() => { setProjectSwitcherOpen(false); openProjectsBoard(); }}>View all</button>
                      </div>
                      {savedProjects.length === 0 ? (
                        <p className="studio-project-switcher-empty">No projects yet</p>
                      ) : (
                        projectsByLanguage.map((group) => (
                          <div key={group.key} className="studio-project-switcher-group">
                            <div className="studio-project-switcher-group-label">
                              <span style={{ width: 8, height: 8, borderRadius: 999, background: group.color }} />
                              {group.label}
                            </div>
                            {group.projects.map((project) => {
                              const isActive = project.id === activeProjectId;
                              return (
                                <button
                                  key={project.id}
                                  type="button"
                                  className={`studio-project-switcher-item ${isActive ? "studio-project-switcher-item-active" : ""}`}
                                  onClick={() => {
                                    setProjectSwitcherOpen(false);
                                    if (!isActive) saveCurrentProject();
                                    loadSavedProject(project.id);
                                  }}
                                  title={project.name}
                                >
                                  <span>{project.name}</span>
                                  {isActive ? <span className="studio-project-switcher-current">●</span> : null}
                                </button>
                              );
                            })}
                          </div>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button
                    type="button"
                    onClick={() => void addProjectEntryAt("", "file")}
                    className="studio-btn studio-btn-ghost"
                    style={{ width: 24, height: 24, padding: 0 }}
                    aria-label="Add file"
                  >
                    <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M10 4v12M4 10h12" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => void addProjectEntryAt("", "folder")}
                    className="studio-btn studio-btn-ghost"
                    style={{ width: 24, height: 24, padding: 0 }}
                    aria-label="Add folder"
                  >
                    <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 6h5l1.2 1.5H17v7.5H3V6z" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => uploadFilesToFolder("")}
                    className="studio-btn studio-btn-ghost"
                    style={{ width: 24, height: 24, padding: 0 }}
                    aria-label="Upload files"
                    title="Upload files to the project root"
                  >
                    <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M10 12V3m0 0l-3 3m3-3l3 3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftPaneCollapsed(true)}
                    className="studio-btn studio-btn-ghost"
                    style={{ width: 24, height: 24, padding: 0 }}
                    aria-label="Collapse"
                  >
                    <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M13 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </div>
              <div className="studio-filetree-header" style={{ borderBottom: "none", padding: "4px 12px" }}>
                <input
                  value={newPath}
                  onChange={(event) => setNewPath(event.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") addProjectFile(); }}
                  placeholder="Add file/folder..."
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 24,
                    padding: "0 8px",
                    background: "var(--bg-primary, #0d0f17)",
                    border: "1px solid var(--border-color, #334155)",
                    borderRadius: 4,
                    color: "var(--text-primary, #e2e8f0)",
                    fontSize: 11,
                    outline: "none",
                  }}
                />
                <button
                  type="button"
                  onClick={addProjectFile}
                  className="studio-btn studio-btn-ghost"
                  style={{ height: 24, fontSize: 10, padding: "0 6px" }}
                >
                  Add
                </button>
              </div>
              {addFileError ? <p style={{ padding: "4px 12px", fontSize: 11, color: "#ef4444" }}>{addFileError}</p> : null}
              <div
                className="studio-filetree-body"
                onContextMenu={openRootContextMenu}
                onDragOver={(event) => {
                  if (Array.from(event.dataTransfer.types).includes("application/x-wiserfiles-move")) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const source = event.dataTransfer.getData("application/x-wiserfiles-move");
                  if (source) moveEntry(source, "");
                }}
              >
                {renderProjectTree(projectTree)}
              </div>
              {!isCodeMode && documentOutline.length > 0 ? (
                <div className="studio-outline">
                  <div className="studio-outline-header">Structure</div>
                  {documentOutline.map((item, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`studio-outline-item level-${item.level}`}
                      onClick={() => jumpToLine(item.line)}
                    >
                      {item.level === 1 ? "§ " : item.level === 2 ? "· " : "– "}{item.title}
                    </button>
                  ))}
                </div>
              ) : null}
              {!isCodeMode ? (
                <div className="studio-journal-target">
                  <label>Target journal</label>
                  <select value={targetJournal} onChange={(e) => setTargetJournal(e.target.value)}>
                    {JOURNAL_PRESETS.map((j) => (
                      <option key={j.slug} value={j.slug}>{j.name}</option>
                    ))}
                  </select>
                  {(() => {
                    const preset = JOURNAL_PRESETS.find((j) => j.slug === targetJournal);
                    if (!preset || preset.totalWords === 0) return null;
                    const pct = Math.min(100, Math.round((wordCount.words / preset.totalWords) * 100));
                    return (
                      <div className="studio-journal-progress">
                        <div className="studio-journal-progress-row">
                          <span>Words</span>
                          <span>{wordCount.words}/{preset.totalWords}</span>
                        </div>
                        <div className="studio-journal-bar">
                          <div className={`studio-journal-bar-fill ${pct > 100 ? "over" : ""}`} style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : null}
            </>
          )}
        </aside>

        {/* Left resize */}
        <div
          className={`studio-resize-handle ${activeResizer === "left" ? "studio-resize-handle-active" : ""}`}
          onPointerDown={() => { if (!leftPaneCollapsed) setActiveResizer("left"); }}
        >
          <div className="studio-resize-handle-inner" />
        </div>

        {/* Editor area */}
        <div className="studio-editor-wrapper">
          {/* Editor toolbar */}
          {isCodeMode ? (
            <div className="studio-editor-toolbar">
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-primary, #e2e8f0)", marginRight: 8 }}>
                {editorMode === "python" ? "Python" : "C++"}
              </span>
              <button type="button" onClick={() => setFindPanelOpen((c) => !c)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, padding: "0 8px" }} title="Find & Replace">
                <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="9" cy="9" r="4" /><path d="M12.5 12.5L16 16" strokeLinecap="round" />
                </svg>
              </button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => changeEditorFontSize(-1)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 12, fontWeight: 700, padding: "0 7px" }} title="Decrease font size (Ctrl/Cmd + -)">−</button>
              <span style={{ fontSize: 11, color: "var(--text-muted, #64748b)", minWidth: 20, textAlign: "center" }}>{editorFontSize}</span>
              <button type="button" onClick={() => changeEditorFontSize(1)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 12, fontWeight: 700, padding: "0 7px" }} title="Increase font size (Ctrl/Cmd + =)">+</button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <span style={{ fontSize: 11, color: "var(--text-muted, #64748b)", marginLeft: 8 }}>{activeEntry?.path || "No file selected"}</span>
            </div>
          ) : (
            <div className="studio-editor-toolbar">
              <span className="studio-editor-format-shortcuts">
              <button type="button" onClick={() => insertEditorSnippet({ before: "\\textbf{", after: "}", placeholder: "bold text" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, fontWeight: 700, padding: "0 8px" }} title="Bold (Ctrl+B)">B</button>
              <button type="button" onClick={() => insertEditorSnippet({ before: "\\textit{", after: "}", placeholder: "italic text" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, fontStyle: "italic", padding: "0 8px" }} title="Italic (Ctrl+I)">I</button>
              <button type="button" onClick={() => insertEditorSnippet({ before: "\\underline{", after: "}", placeholder: "underlined text" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, textDecoration: "underline", padding: "0 8px" }} title="Underline">U</button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\section{Section Title}\n", before: "", after: "", cursorOffset: 9 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, fontWeight: 600, padding: "0 8px" }} title="Section">S1</button>
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\subsection{Subsection Title}\n", before: "", after: "", cursorOffset: 12 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, fontWeight: 600, padding: "0 8px" }} title="Subsection">S2</button>
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\subsubsection{Title}\n", before: "", after: "", cursorOffset: 15 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, fontWeight: 600, padding: "0 8px" }} title="Subsubsection">S3</button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => insertEditorSnippet({ before: "$", after: "$", placeholder: "math" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, padding: "0 8px" }} title="Inline math">$</button>
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\begin{equation}\n  E = mc^2\n  \\label{eq:key}\n\\end{equation}\n", before: "", after: "", cursorOffset: 18 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, padding: "0 8px" }} title="Equation block">eq</button>
              <button type="button" onClick={() => setLatexTool((t) => (t === "symbols" ? null : "symbols"))} aria-expanded={latexTool === "symbols"} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 14, padding: "0 8px" }} title="Symbols" aria-label="Symbols">Ω</button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\begin{itemize}\n  \\item First item\n  \\item Second item\n\\end{itemize}\n", before: "", after: "", cursorOffset: 17 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, padding: "0 8px" }} title="Bullet list">•list</button>
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\begin{enumerate}\n  \\item First item\n  \\item Second item\n\\end{enumerate}\n", before: "", after: "", cursorOffset: 18 })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, padding: "0 8px" }} title="Numbered list">1.list</button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => insertEditorSnippet({ block: "\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{figures/plot.png}\n  \\caption{Figure caption}\n  \\label{fig:plot}\n\\end{figure}\n", before: "", after: "", cursorOffset: 62 })} className="studio-btn studio-btn-ghost" style={{ height: 26, padding: "0 8px" }} title="Figure">
                <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="4" width="14" height="12" rx="1.5" /><circle cx="8" cy="8" r="1.2" /><path d="M4.5 14l4.5-4 2.6 2 1.9-1.7L15.5 14" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <button type="button" onClick={() => setLatexTool((t) => (t === "table" ? null : "table"))} aria-expanded={latexTool === "table"} className="studio-btn studio-btn-ghost" style={{ height: 26, padding: "0 8px" }} title="Table">
                <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="4" width="14" height="12" rx="1" /><path d="M3 9h14M10 4v12" strokeLinecap="round" />
                </svg>
              </button>
              <button type="button" onClick={() => insertEditorSnippet({ before: "\\cite{", after: "}", placeholder: "key" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, padding: "0 8px" }} title="Citation">cite</button>
              <button type="button" onClick={() => insertEditorSnippet({ before: "\\ref{", after: "}", placeholder: "key" })} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 10, padding: "0 8px" }} title="Reference">ref</button>
              </span>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => setFindPanelOpen((c) => !c)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 11, padding: "0 8px" }} title="Find & Replace">
                <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="9" cy="9" r="4" /><path d="M12.5 12.5L16 16" strokeLinecap="round" />
                </svg>
              </button>
              <span style={{ width: 1, height: 18, background: "var(--border-color, #334155)", margin: "0 4px" }} />
              <button type="button" onClick={() => changeEditorFontSize(-1)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 12, fontWeight: 700, padding: "0 7px" }} title="Decrease font size (Ctrl/Cmd + -)">−</button>
              <span style={{ fontSize: 11, color: "var(--text-muted, #64748b)", minWidth: 20, textAlign: "center" }}>{editorFontSize}</span>
              <button type="button" onClick={() => changeEditorFontSize(1)} className="studio-btn studio-btn-ghost" style={{ height: 26, fontSize: 12, fontWeight: 700, padding: "0 7px" }} title="Increase font size (Ctrl/Cmd + =)">+</button>
              
            </div>
          )}

          {!isCodeMode && latexTool === "symbols" ? <SymbolPalette onInsert={insertSymbol} onClose={() => setLatexTool(null)} /> : null}
          {!isCodeMode && latexTool === "table" ? <TableMaker onInsert={insertTable} onClose={() => setLatexTool(null)} /> : null}

          {/* Find/replace panel */}
          {findPanelOpen ? (
            <div className="studio-find-panel">
              <input ref={findInputRef} value={findQuery} onChange={(e) => setFindQuery(e.target.value)} placeholder="Find..." className="studio-find-input" />
              <span className="studio-find-count">{findMatches.length ? `${boundedActiveMatchIndex + 1}/${findMatches.length}` : "0/0"}</span>
              <button type="button" onClick={() => jumpToNextMatch(-1)} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10 }}>Prev</button>
              <button type="button" onClick={() => jumpToNextMatch(1)} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10 }}>Next</button>
              <button type="button" onClick={() => setReplacePanelOpen((c) => !c)} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10 }}>{replacePanelOpen ? "Hide Replace" : "Replace"}</button>
              <label style={{ fontSize: 10, color: "var(--text-muted, #64748b)", display: "flex", alignItems: "center", gap: 2 }}><input type="checkbox" checked={findCaseSensitive} onChange={(e) => setFindCaseSensitive(e.target.checked)} style={{ width: 12, height: 12 }} />Aa</label>
              <label style={{ fontSize: 10, color: "var(--text-muted, #64748b)", display: "flex", alignItems: "center", gap: 2 }}><input type="checkbox" checked={findUseRegex} onChange={(e) => setFindUseRegex(e.target.checked)} style={{ width: 12, height: 12 }} />.*</label>
              <label style={{ fontSize: 10, color: "var(--text-muted, #64748b)", display: "flex", alignItems: "center", gap: 2 }}><input type="checkbox" checked={findWholeWord} onChange={(e) => setFindWholeWord(e.target.checked)} style={{ width: 12, height: 12 }} />Word</label>
              <button type="button" onClick={() => { setFindPanelOpen(false); setReplacePanelOpen(false); }} style={{ background: "none", border: "none", color: "var(--text-muted, #64748b)", cursor: "pointer", marginLeft: "auto", fontSize: 16 }}>×</button>
              {replacePanelOpen ? (
                <>
                  <input value={replaceQuery} onChange={(e) => setReplaceQuery(e.target.value)} placeholder="Replace with..." className="studio-find-input" style={{ marginTop: 4, width: "100%" }} />
                  <button type="button" onClick={replaceCurrentMatch} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10 }}>Replace</button>
                  <button type="button" onClick={replaceAllMatches} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10 }}>All</button>
                </>
              ) : null}
              {findRegexError ? <span style={{ fontSize: 10, color: "#ef4444" }}>{findRegexError}</span> : null}
            </div>
          ) : null}

          {/* Challenge mode banner — three-pane: statement left, controls/results right, editor below */}
          {isCodeMode && activeChallenge ? (
            <div className="studio-challenge" style={{ borderBottom: "1px solid var(--border-color, #334155)", background: "var(--background-elevated, rgba(30, 41, 59, 0.5))", padding: "8px 12px", fontSize: 12, display: "flex", gap: 12, alignItems: "flex-start" }}>
              <div style={{ flex: "0 0 36%", maxHeight: 260, overflowY: "auto", paddingRight: 10, borderRight: "1px solid var(--border-color, #334155)" }}>
                <p style={{ margin: "0 0 4px", fontWeight: 700, fontSize: 11, color: "#cbd5e1" }}>Problem — {activeChallenge.slug}</p>
                <div className="challenge-markdown"><ReactMarkdown>{activeChallenge.statement_md}</ReactMarkdown></div>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, color: "var(--text-primary, #e2e8f0)" }}>{activeChallenge.slug}</span>
                  <span style={{ fontSize: 11, color: "#cbd5e1" }}>{activeChallenge.language.toUpperCase()} · {activeChallenge.test_mode === "io" ? "input/output" : activeChallenge.test_mode} grading</span>
                  <button type="button" onClick={() => void runChallengeTests()} disabled={challengeBusy} className="studio-btn studio-btn-primary" style={{ height: 24, fontSize: 11, padding: "0 10px", background: "#4ade80", color: "#000" }}>
                    {challengeBusy ? "Grading…" : "Submit for grading"}
                  </button>
                  <button type="button" onClick={() => void runChallengeTests(true)} disabled={challengeBusy} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 11, padding: "0 8px" }} title="Grade against hidden tests without recording a solve or points">
                    Practice (no points)
                  </button>
                  {activeChallenge.hints.length > 0 ? (
                    <button type="button" onClick={() => void revealHint()} disabled={hintBusy} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 11, padding: "0 8px" }} title={`Reveals the next hint (-${activeChallenge.hint_cost} points)`}>
                      {hintBusy ? "…" : `Hint (-${activeChallenge.hint_cost})`}
                    </button>
                  ) : null}
                  <button type="button" onClick={() => { setActiveChallenge(null); setChallengeResults(null); }} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 11, padding: "0 8px", marginLeft: "auto" }}>Exit challenge</button>
                </div>
                <div style={{ margin: "6px 0 0", display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center", fontSize: 11, color: "#cbd5e1" }}>
                  {myContest ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (myContest.slug && myContest.is_public) window.open(`/contest/${myContest.slug}`, "_blank");
                        else { setChallengesOpen(true); setChallengeTab("cohorts"); }
                      }}
                      style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "#60a5fa", fontSize: 11 }}
                    >
                      Contest: {myContest.name}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => { setChallengesOpen(true); setChallengeTab("leaderboard"); }}
                    style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "#60a5fa", fontSize: 11 }}
                  >
                    Leaderboard
                  </button>
                  <span>Your points: <strong style={{ color: "#e2e8f0" }}>{myPoints}</strong></span>
                </div>
                {hintText ? (
                  <p style={{ margin: "6px 0 0", fontSize: 11, color: "#f59e0b" }}>{hintText}</p>
                ) : null}
                <p style={{ margin: "4px 0 0", fontSize: 11, color: "#cbd5e1" }}>
                  Edit the starter code in the editor, then submit. Passing every hidden test awards points and ranks you on the leaderboard.
                </p>
                {challengeResults ? (
                  <div style={{ marginTop: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontWeight: 600, color: challengeResults.passed ? "#4ade80" : "#f87171" }}>
                        {challengeResults.passed
                          ? `✓ Passed all ${challengeResults.total} test${challengeResults.total === 1 ? "" : "s"}${challengeResults.firstSolve ? " — first solve, points awarded!" : " — check the leaderboard."}`
                          : `✗ ${challengeResults.results.filter((r) => r.ok).length}/${challengeResults.total} test${challengeResults.total === 1 ? "" : "s"} passing`}
                      </span>
                      <button type="button" onClick={() => setChallengeResults(null)} className="studio-btn studio-btn-ghost" style={{ height: 20, fontSize: 10, padding: "0 6px", marginLeft: "auto", color: "#cbd5e1" }}>Clear results</button>
                    </div>
                    {challengeResults.results.map((r, i) => (
                      <div key={i} style={{ marginTop: 4, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--border-color, #334155)", fontSize: 11, color: "#e2e8f0" }}>
                        <span style={{ fontWeight: 600 }}>Test {i + 1}: {r.ok ? "✓ pass" : "✗ fail"}</span>
                        {!r.ok ? (
                          <>
                            {r.input ? <div style={{ color: "#cbd5e1" }}>input: {r.input}</div> : null}
                            <ChallengeFailure result={r} language={activeChallenge.language} />
                          </>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Editor with line numbers */}
          <div className="studio-editor-with-gutter">
            {showMatchGutter ? (
              <div className="studio-match-gutter">
                <p style={{ fontSize: 10, fontWeight: 600, color: "var(--text-muted, #64748b)", marginBottom: 4 }}>Matches</p>
                {matchLines.length ? matchLines.map((group) => (
                  <button key={`match-file-${group.filePath}`} type="button" onClick={() => focusMatch(group.firstMatchIndex)} title={`${group.filePath} (${group.count})`} style={{ display: "block", width: "100%", textAlign: "left", padding: "2px 4px", fontSize: 10, color: "var(--text-secondary, #94a3b8)", background: "none", border: "none", cursor: "pointer", borderRadius: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {group.filePath} ({group.count})
                  </button>
                )) : <p style={{ fontSize: 11, color: "var(--text-muted, #64748b)" }}>None</p>}
              </div>
            ) : null}

            {/* Editor: CodeMirror provides its own line-number gutter + highlight. */}
            <div className="studio-editor-area" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onMouseLeave={() => { if (equationHoverRef.current) clearTimeout(equationHoverRef.current); setEquationTooltip(null); }} onContextMenu={openRootContextMenu}>
              <LatexEditor
                value={activeSource}
                onChange={handleEditorChange}
                onSelectionChange={handleEditorCursorChange}
                onViewReady={(view) => {
                  editorViewRef.current = view;
                  editorRef.current = view ? createEditorAdapter(() => editorViewRef.current) : null;
                }}
                onKeyDown={onEditorKeyDown}
                onMouseMove={onEditorMouseMove}
                onDragOver={onEditorDragOver}
                onDrop={onEditorDrop}
                readOnly={!activeEntry || currentAccessLevel === "read"}
                language={editorLanguageFor(activeEntry?.path ?? "", editorMode)}
                theme={resolveEditorTheme(editorTheme, uiTheme)}
                documentKey={`${activeProjectId}:${activeEntry?.path ?? ""}`}
                problems={activeProblems}
                onPaste={onEditorPaste}
                highlightRanges={currentFileFindRanges}
                // 16 px stops iPhones and iPads from zooming in on every tap.
                fontSize={isPhone || isTouch ? editorFontSize + 3 : editorFontSize}
                onFontSizeChange={setEditorFontSize}
                completionContext={completionContext}
                spellcheckEnabled={spellcheckEnabled}
                extensions={starExtension}
                className="studio-editor-codemirror"
              />
              {collabCursors.length > 0 ? (
                <div className="studio-collab-cursors">
                  {collabCursors.filter((c) => c.filePath === activePath).map((c) => {
                    const clampedPos = Math.min(Math.max(0, c.cursorPos), editorViewRef.current?.state.doc.length ?? 0);
                    const coords = editorViewRef.current?.coordsAtPos(clampedPos);
                    const rect = editorViewRef.current?.dom.getBoundingClientRect();
                    const top = coords && rect ? coords.top - rect.top : 0;
                    const left = coords && rect ? coords.left - rect.left : 0;
                    return (
                      <div key={c.userId} className="studio-collab-cursor" style={{ top, left, color: c.color }}>
                        <div className="studio-collab-cursor-label" style={{ background: c.color }}>{c.name}</div>
                        <div className="studio-collab-cursor-caret" style={{ background: c.color }} />
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {equationTooltip ? (
                <div
                  className="studio-eq-tooltip"
                  style={{ top: `${equationTooltip.top}px`, left: `${equationTooltip.left}px` }}
                  dangerouslySetInnerHTML={{ __html: equationHtml }}
                />
              ) : null}
            </div>
          </div>

          {!problemsHidden && !(isPhone && (isCodeMode || typing)) ? (
            <ProblemsPanel problems={problems} currentPath={activePath} onOpen={openProblem} onClose={() => setProblemsHidden(true)} />
          ) : null}

          {isPaper && currentAccessLevel !== "read" ? (
            <ReferencePanel
              papers={suggested?.documentKey === `${activeProjectId}:${activePath}` ? suggested.papers : []}
              toReview={toReview}
              view={referenceView}
              citing={citingDoi}
              onView={setReferenceView}
              onCite={(paper) => void citePaper(paper)}
              onDismiss={() => { setSuggested(null); setReferenceView(null); }}
              onReviewed={reviewReference}
            />
          ) : null}

          {/* Status bar */}
          <div className="studio-statusbar">
            <div className="studio-statusbar-left">
              <span>Line {cursorLine}, column {cursorColumn}</span>
              <span className="studio-hide-phone">Words: {wordCount.words}</span>
              <span className="studio-hide-phone studio-status-extra">Chars: {wordCount.chars}</span>
              {wordCount.abstractWords > 0 ? (
                <span style={wordCount.abstractWords > 250 ? { color: "#ef4444" } : {}}>Abstract: {wordCount.abstractWords}/250</span>
              ) : null}
              {!isCodeMode ? (
                <>
                  <span className="studio-hide-phone studio-status-extra" title="Flesch reading ease (higher = easier)">Reading: {readability.readingEase}/100</span>
                  <span className="studio-hide-phone studio-status-extra">Grade: {readability.gradeLevel}</span>
                  {readability.passiveCount > 0 ? (
                    <span style={{ color: "#f59e0b" }} title="Passive voice instances detected">Passive: {readability.passiveCount}</span>
                  ) : null}
                </>
              ) : null}
              <span className="studio-hide-phone">{isCodeMode ? (editorMode === "python" ? "Python" : "C++") : "LaTeX"}</span>
            </div>
            <div className="studio-statusbar-right">
              <label className="studio-hide-phone" style={{ fontSize: 11, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 6 }} title="Editor color theme">
                <span
                  style={{
                    display: "inline-block",
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    background: EDITOR_THEMES[resolveEditorTheme(editorTheme, uiTheme)].dark ? "#0f172a" : "#f8fafc",
                    border: "1px solid #64748b",
                  }}
                  aria-hidden="true"
                />
                Theme
                <select
                  value={editorTheme}
                  onChange={(e) => setEditorTheme(e.target.value as EditorThemeChoice)}
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-color)",
                    borderRadius: 6,
                    fontSize: 12,
                    padding: "1px 4px",
                    cursor: "pointer",
                  }}
                >
                  <option value="auto">Match the page</option>
                  {Object.entries(EDITOR_THEMES).map(([id, t]) => (
                    <option key={id} value={id}>{t.label}</option>
                  ))}
                </select>
              </label>
              {!isCodeMode ? <span className="studio-hide-phone studio-status-extra">Compiled: {lastCompileAt}</span> : null}
              <span className={autoSaveStatus === "saved" ? "studio-phone-only studio-status-saved" : autoSaveStatus === "unsaved" ? "studio-phone-only studio-status-unsaved" : "studio-phone-only"}>
                {autoSaveStatus === "saved" ? `Saved ${autoSaveTimestamp || ""}` : autoSaveStatus === "saving" ? "Saving..." : "Unsaved"}
              </span>
              <button type="button" className="studio-hide-phone" onClick={() => setShowShortcuts((c) => !c)} style={{ background: "none", border: "none", color: "var(--text-muted, #64748b)", cursor: "pointer", fontSize: 11 }}>
                {showShortcuts ? "Hide shortcuts" : "Shortcuts"}
              </button>
            </div>
          </div>

          {/* Keyboard shortcuts */}
          {showShortcuts ? (
            <div className="studio-shortcuts">
              <div><kbd className="studio-kbd">Ctrl+Z</kbd> Undo</div>
              <div><kbd className="studio-kbd">Ctrl+Y</kbd> Redo</div>
              <div><kbd className="studio-kbd">Ctrl+Shift+Z</kbd> Redo</div>
              {isCodeMode ? (
                <>
                  <div><kbd className="studio-kbd">Ctrl+S</kbd> Run</div>
                  <div><kbd className="studio-kbd">Ctrl+Enter</kbd> Run</div>
                  <div><kbd className="studio-kbd">Ctrl+F</kbd> Find</div>
                  <div><kbd className="studio-kbd">Ctrl+H</kbd> Replace</div>
                  <div><kbd className="studio-kbd">Ctrl+G</kbd> Next match</div>
                  <div><kbd className="studio-kbd">Ctrl+Shift+D</kbd> Duplicate</div>
                  <div><kbd className="studio-kbd">Ctrl+D</kbd> Select the next match</div>
                  <div><kbd className="studio-kbd">Ctrl+/</kbd> Comment</div>
                  <div><kbd className="studio-kbd">Tab</kbd> Indent</div>
                  <div><kbd className="studio-kbd">Esc</kbd> Close panels</div>
                </>
              ) : (
                <>
                  <div><kbd className="studio-kbd">Ctrl+B</kbd> Bold</div>
                  <div><kbd className="studio-kbd">Ctrl+I</kbd> Italic</div>
                  <div><kbd className="studio-kbd">Ctrl+S</kbd> Compile</div>
                  <div><kbd className="studio-kbd">Ctrl+Enter</kbd> Compile</div>
                  <div><kbd className="studio-kbd">Ctrl+F</kbd> Find</div>
                  <div><kbd className="studio-kbd">Ctrl+H</kbd> Replace</div>
                  <div><kbd className="studio-kbd">Ctrl+G</kbd> Next match</div>
                  <div><kbd className="studio-kbd">Ctrl+Shift+D</kbd> Duplicate</div>
                  <div><kbd className="studio-kbd">Ctrl+D</kbd> Select the next match</div>
                  <div><kbd className="studio-kbd">Ctrl+/</kbd> Comment</div>
                  <div><kbd className="studio-kbd">Tab</kbd> Indent</div>
                  <div><kbd className="studio-kbd">Esc</kbd> Close panels</div>
                  <div><kbd className="studio-kbd">Ctrl+Click</kbd> Sync PDF</div>
                </>
              )}
            </div>
          ) : null}

          {/* Command palette */}
          {paletteOpen ? (
            <CommandPalette
              query={paletteQuery}
              setQuery={setPaletteQuery}
              activeIndex={paletteIndex}
              setActiveIndex={setPaletteIndex}
              onClose={() => setPaletteOpen(false)}
              commands={[
                { label: "Compile / Run", action: () => { setPaletteOpen(false); void compileProject(); } },
                { label: "Save project", action: () => { setPaletteOpen(false); saveCurrentProject(); } },
                { label: "Download ZIP", action: () => { setPaletteOpen(false); void downloadProjectBundle(); } },
                { label: "Find / Replace", action: () => { setPaletteOpen(false); setFindPanelOpen(true); setReplacePanelOpen(true); } },
                ...(isCodeMode ? [
                  { label: "AI Explain code", action: () => { setPaletteOpen(false); void runAiWriting("explain"); } },
                  { label: "AI Fix code", action: () => { setPaletteOpen(false); void runAiWriting("fix"); } },
                  { label: "AI Add comments", action: () => { setPaletteOpen(false); void runAiWriting("comment"); } },
                ] as any[] : [
                  { label: "AI Review paper", action: () => { setPaletteOpen(false); void runAiReview(); } },
                  { label: "AI Rewrite selection", action: () => { setPaletteOpen(false); void runAiWriting("rewrite"); } },
                  { label: "AI Summarize selection", action: () => { setPaletteOpen(false); void runAiWriting("summarize"); } },
                  { label: "AI Improve grammar", action: () => { setPaletteOpen(false); void runAiWriting("improve"); } },
                ]),
                { label: "Import citation from DOI", action: () => { setPaletteOpen(false); void importCitationFromDoi(); } },
                { label: "CSV to LaTeX table", action: () => { setPaletteOpen(false); void generateLatexTableFromCsv(); } },
                { label: "Insert Section", action: () => { setPaletteOpen(false); insertEditorSnippet({ block: "\\section{Section}\n", cursorOffset: 9 }); } },
                { label: "Insert Figure", action: () => { setPaletteOpen(false); insertEditorSnippet({ block: "\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{}\n  \\caption{}\n  \\label{}\n\\end{figure}\n", cursorOffset: 62 }); } },
                { label: "Insert Table", action: () => { setPaletteOpen(false); insertEditorSnippet({ block: "\\begin{table}[htbp]\n  \\centering\n  \\caption{}\n  \\begin{tabular}{lcc}\n    \\toprule\n     &  & \\\\\n    \\midrule\n     &  & \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}\n", cursorOffset: 41 }); } },
                { label: "Version History", action: () => { setPaletteOpen(false); setHistoryOpen(true); } },
                { label: "Toggle PDF Preview", action: () => { setPaletteOpen(false); setRightPaneCollapsed(!rightPaneCollapsed); } },
                { label: "Toggle File Tree", action: () => { setPaletteOpen(false); setLeftPaneCollapsed(!leftPaneCollapsed); } },
                { label: "Back to Projects", action: () => { setPaletteOpen(false); openProjectsBoard(); } },
                { label: "Keyboard Shortcuts", action: () => { setPaletteOpen(false); setShowShortcuts(true); } },
              ]}
            />
          ) : null}

          {/* AI review result dialog */}
          {aiReviewResult ? (
            <div className="studio-history-overlay" onClick={() => setAiReviewResult(null)}>
              <div className="studio-history-panel" onClick={(e) => e.stopPropagation()}>
                <div className="studio-history-header">
                  <span>AI Peer Review {aiReviewResult.score ? `· ${aiReviewResult.score}/10` : ""}</span>
                  <button type="button" onClick={() => setAiReviewResult(null)} className="studio-terminal-close-btn">×</button>
                </div>
                <div className="studio-history-body">
                  <p style={{ fontSize: 12, color: "var(--text-secondary, #94a3b8)", marginBottom: 8 }}>{aiReviewResult.summary}</p>
                  {aiReviewResult.strengths.length ? (
                    <>
                      <p style={{ fontSize: 11, fontWeight: 700, color: "#4ade80", margin: "8px 0 4px" }}>Strengths</p>
                      {aiReviewResult.strengths.map((s, i) => <p key={i} style={{ fontSize: 12, color: "var(--text-primary, #e2e8f0)", margin: "2px 0" }}>• {s}</p>)}
                    </>
                  ) : null}
                  {aiReviewResult.weaknesses.length ? (
                    <>
                      <p style={{ fontSize: 11, fontWeight: 700, color: "#f87171", margin: "8px 0 4px" }}>Weaknesses</p>
                      {aiReviewResult.weaknesses.map((s, i) => <p key={i} style={{ fontSize: 12, color: "var(--text-primary, #e2e8f0)", margin: "2px 0" }}>• {s}</p>)}
                    </>
                  ) : null}
                  {aiReviewResult.suggestions.length ? (
                    <>
                      <p style={{ fontSize: 11, fontWeight: 700, color: "#818cf8", margin: "8px 0 4px" }}>Suggestions</p>
                      {aiReviewResult.suggestions.map((s, i) => <p key={i} style={{ fontSize: 12, color: "var(--text-primary, #e2e8f0)", margin: "2px 0" }}>• {s}</p>)}
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* Version history dialog */}
          {historyOpen ? (
            <div className="studio-history-overlay" onClick={() => setHistoryOpen(false)}>
              <div className="studio-history-panel" onClick={(e) => e.stopPropagation()}>
                <div className="studio-history-header">
                  <span>Version History</span>
                  <button type="button" onClick={() => setHistoryOpen(false)} className="studio-terminal-close-btn">×</button>
                </div>
                <div className="studio-history-body">
                  {(savedProjectSnapshots.find((p) => p.id === activeProjectId)?.revisions ?? []).length === 0 ? (
                    <p style={{ fontSize: 12, color: "var(--text-muted, #64748b)", padding: 16 }}>
                      No saved revisions yet. Revisions are captured each time you save the project.
                    </p>
                  ) : (
                    (savedProjectSnapshots.find((p) => p.id === activeProjectId)?.revisions ?? []).map((rev, i) => (
                      <div key={i} className="studio-history-item">
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12, color: "var(--text-primary, #e2e8f0)" }}>{new Date(rev.updatedAt).toLocaleString()}</div>
                          <div style={{ fontSize: 10, color: "var(--text-muted, #64748b)" }}>{rev.entries.filter((e) => e.kind === "file").length} files</div>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="studio-btn studio-btn-secondary"
                            style={{ height: 24, fontSize: 10, padding: "0 8px" }}
                            onClick={() => setDiffRevision(rev)}
                          >
                            Compare
                          </button>
                          <button
                            type="button"
                            className="studio-btn studio-btn-primary"
                            style={{ height: 24, fontSize: 10, padding: "0 8px" }}
                            onClick={() => restoreRevision(rev)}
                          >
                            Restore
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {/* Diff viewer dialog */}
          {diffRevision ? (
            <div className="studio-history-overlay" onClick={() => setDiffRevision(null)}>
              <div className="studio-history-panel studio-diff-panel" onClick={(e) => e.stopPropagation()}>
                <div className="studio-history-header">
                  <span>Changes vs. current</span>
                  <button type="button" onClick={() => setDiffRevision(null)} className="studio-terminal-close-btn">×</button>
                </div>
                <div className="studio-diff-body">
                  {(() => {
                    const currentContent = activeEntry?.content ?? "";
                    const revContent = diffRevision.entries.find((e) => e.kind === "file" && e.path === (activeEntry?.path || "main.tex"))?.content ?? "";
                    const diff = diffLines(revContent, currentContent);
                    return diff.map((line, i) => (
                      <div
                        key={i}
                        className={`studio-diff-line studio-diff-${line.type}`}
                      >
                        <span className="studio-diff-sign">{line.type === "add" ? "+" : line.type === "remove" ? "−" : " "}</span>
                        <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{line.text || " "}</pre>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            </div>
          ) : null}

          {/* Image preview dialog */}
          {imagePreview ? (
            <div className="studio-history-overlay" onClick={() => setImagePreview(null)}>
              <div className="studio-history-panel studio-figure-panel" onClick={(e) => e.stopPropagation()}>
                <div className="studio-history-header">
                  <span>Image Preview</span>
                  <button type="button" onClick={() => setImagePreview(null)} className="studio-terminal-close-btn">×</button>
                </div>
                <div className="studio-figure-body" style={{ textAlign: "center" }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imagePreview.dataUrl} alt={imagePreview.name} style={{ maxWidth: "100%", maxHeight: "60vh", borderRadius: 6 }} />
                  <div style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12, color: "var(--text-muted, #64748b)" }}>{imagePreview.name}</span>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="studio-btn studio-btn-secondary" onClick={() => { downloadImageEntry(`figures/${imagePreview.name}`); }}>
                        Download
                      </button>
                      <button type="button" className="studio-btn studio-btn-ghost" onClick={() => setImagePreview(null)}>
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {/* Generated figure dialog */}
          {figureUrl ? (
            <div className="studio-history-overlay" onClick={() => { URL.revokeObjectURL(figureUrl); setFigureUrl(""); }}>
              <div className="studio-history-panel studio-figure-panel" onClick={(e) => e.stopPropagation()}>
                <div className="studio-history-header">
                  <span>Generated Figure</span>
                  <button type="button" onClick={() => { URL.revokeObjectURL(figureUrl); setFigureUrl(""); }} className="studio-terminal-close-btn">×</button>
                </div>
                <div className="studio-figure-body">
                  <img src={figureUrl} alt="Generated figure" style={{ maxWidth: "100%", borderRadius: 6 }} />
                  <div style={{ display: "flex", gap: 8, marginTop: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="studio-btn studio-btn-primary"
                      onClick={insertFigureIntoPaper}
                    >
                      Insert into paper
                    </button>
                    <a
                      href={figureUrl}
                      download={figureName}
                      className="studio-btn studio-btn-secondary"
                      style={{ textDecoration: "none" }}
                    >
                      Download PNG
                    </a>
                    <button
                      type="button"
                      className="studio-btn studio-btn-ghost"
                      onClick={() => { URL.revokeObjectURL(figureUrl); setFigureUrl(""); }}
                    >
                      Close
                    </button>
                  </div>
                  <p style={{ fontSize: 11, color: "var(--text-muted, #64748b)", marginTop: 8 }}>
                    "Insert into paper" saves the PNG to figures/ and adds \\includegraphics to your LaTeX file.
                  </p>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* Right resize + preview pane (hidden in code mode) */}
        {!isCodeMode && (
        <>
        <div
          className={`studio-resize-handle ${activeResizer === "right" ? "studio-resize-handle-active" : ""}`}
          onPointerDown={() => { if (!rightPaneCollapsed) setActiveResizer("right"); }}
        >
          <div className="studio-resize-handle-inner" />
          <div className="studio-sync-arrows">
            <button type="button" className="studio-sync-arrow" onClick={jumpToPdfAnchor} title="Jump from PDF to editor (click a PDF spot first)" aria-label="Jump from PDF to editor">
              <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M14 10H5m5-4l-4 4 4 4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button type="button" className="studio-sync-arrow" onClick={syncToPdf} title="Jump from editor cursor to PDF" aria-label="Jump from editor cursor to PDF">
              <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 10h9m-5-4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* Preview pane */}
        <aside className="studio-preview">
          {rightPaneCollapsed ? (
            <button type="button" className="studio-collapsed-btn" onClick={() => setRightPaneCollapsed(false)}>
              <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M13 4l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {isCodeMode ? "Output" : "Preview"}
            </button>
          ) : (
            <>
              <div className="studio-preview-header">
                <span className="studio-preview-title">{isCodeMode ? "Output" : "PDF Preview"}</span>
                <div style={{ display: "flex", gap: 4 }}>
                  {compiledPdfUrl ? (
                    <>
                      <a href={compiledPdfUrl} download={compiledPdfFileName} className="studio-btn studio-btn-ghost" style={{ height: 24, fontSize: 10, padding: "0 6px", textDecoration: "none" }}>
                        <svg viewBox="0 0 20 20" style={{ width: 12, height: 12 }} fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M10 3v9m0 0l-3-3m3 3l3-3M4 14v2h12v-2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </a>
                    </>
                  ) : null}
                  <button type="button" onClick={() => setRightPaneCollapsed(true)} className="studio-btn studio-btn-ghost" style={{ width: 24, height: 24, padding: 0 }}>
                    <svg viewBox="0 0 20 20" style={{ width: 14, height: 14 }} fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M7 4l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </div>
              {isSignedIn && !isCodeMode ? (
                <label className="studio-auto-preview">
                  <input
                    type="checkbox"
                    checked={autoPreview}
                    onChange={(e) => {
                      setAutoPreview(e.target.checked);
                      try { localStorage.setItem("wiserfiles-auto-preview", e.target.checked ? "on" : "off"); } catch {}
                    }}
                  />
                  Update as I type
                </label>
              ) : null}
              <div className="studio-preview-body">
                <p role="status" aria-live="polite" style={{ padding: "4px 12px", fontSize: 10, color: "var(--text-muted, #64748b)" }}>
                  {compileBusy ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className="studio-spinner" aria-hidden="true" style={{ width: 10, height: 10 }} />
                      Compiling…
                    </span>
                  ) : compileNotice}
                </p>
                {synctexNotice ? <p style={{ padding: "0 12px 4px", fontSize: 10, color: "#f59e0b" }}>{synctexNotice}</p> : null}

                {/* Log viewer */}
                {compileMainLog ? (
                  <details style={{ margin: "4px 8px", border: "1px solid var(--border-color, #334155)", borderRadius: 6, overflow: "hidden" }}>
                    <summary style={{ cursor: "pointer", padding: "6px 10px", fontSize: 11, fontWeight: 600, color: "var(--text-secondary, #94a3b8)", background: "var(--bg-sidebar, #1a1d2b)" }}>
                      {compileMainLogFileName}
                    </summary>
                    <div style={{ padding: "4px 8px", display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        onClick={() => downloadBlob(new Blob([compileMainLog], { type: "text/plain;charset=utf-8" }), compileMainLogFileName)}
                        className="studio-btn studio-btn-ghost"
                        style={{ height: 22, fontSize: 10 }}
                      >
                        Download log
                      </button>
                    </div>
                    <pre className="studio-log-viewer">{compileMainLog}</pre>
                  </details>
                ) : null}

                {/* AI Fix suggestions */}
                {compileMainLog ? (
                  <div className="studio-ai-fixes">
                    <div style={{ padding: "8px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-primary, #e2e8f0)" }}>AI Fix Suggestions</span>
                      <button
                        type="button"
                        onClick={() => void fetchAiFixSuggestions()}
                        disabled={aiFixBusy}
                        className="studio-btn studio-btn-primary"
                        style={{ height: 24, fontSize: 10, padding: "0 8px" }}
                      >
                        {aiFixBusy ? "Analyzing..." : "Get suggestions"}
                      </button>
                    </div>
                    {aiFixSummary ? <p style={{ padding: "0 8px", fontSize: 10, color: "var(--text-secondary, #94a3b8)" }}>{aiFixSummary}</p> : null}
                    {aiFixError ? <p style={{ padding: "0 8px", fontSize: 10, color: "#ef4444" }}>{aiFixError}</p> : null}
                    {aiFixSuggestions.length ? (
                      <div style={{ maxHeight: 200, overflow: "auto" }}>
                        {aiFixSuggestions.map((suggestion, index) => (
                          <div key={`${suggestion.title}-${index}`} className="studio-ai-fix-item">
                            <p className="studio-ai-fix-title">{suggestion.title}</p>
                            <p className="studio-ai-fix-why">{suggestion.why}</p>
                            {suggestion.files?.length ? <p style={{ fontSize: 10, color: "var(--text-muted, #64748b)" }}>Files: {suggestion.files.join(", ")}</p> : null}
                            {suggestion.steps?.length ? (
                              <ol style={{ margin: "4px 0", paddingLeft: 16, fontSize: 10, color: "var(--text-secondary, #94a3b8)" }}>
                                {suggestion.steps.map((step, si) => <li key={`${index}-step-${si}`}>{step}</li>)}
                              </ol>
                            ) : null}
                            {suggestion.patch ? (
                              <>
                                <div style={{ marginTop: 4, textAlign: "right" }}>
                                  <button
                                    type="button"
                                    onClick={() => applyAiPatchToActiveFile(suggestion.patch || "")}
                                    disabled={!isValidAiPatchSnippet(suggestion.patch || "") || !activeEntry}
                                    className="studio-btn studio-btn-secondary"
                                    style={{ height: 22, fontSize: 9 }}
                                  >
                                    Apply to active file
                                  </button>
                                </div>
                                <pre className="studio-log-viewer" style={{ margin: "4px 0 0 0" }}>{suggestion.patch}</pre>
                              </>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Error logs */}
                {previewErrorLogs.length ? (
                  <div className="studio-preview-errors" style={{ padding: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: 10, fontWeight: 600, color: "#ef4444" }}>Errors</span>
                      <button type="button" onClick={() => setPreviewErrorLogs([])} className="studio-btn studio-btn-ghost" style={{ height: 20, fontSize: 9 }}>Clear</button>
                    </div>
                    {previewErrorLogs.map((entry) => <div key={entry} style={{ fontSize: 10, color: "#f87171" }}>{entry}</div>)}
                  </div>
                ) : null}

                {compiledPdfUrl ? (
                  <PdfPreview
                    url={compiledPdfUrl}
                    onPageDoubleClick={handlePdfDoubleClick}
                    onPageClick={handlePdfClick}
                    highlight={pdfHighlight}
                  />
                ) : (
                  <div className="studio-preview-empty">
                    <svg viewBox="0 0 24 24" style={{ width: 32, height: 32, opacity: 0.4 }} fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z" />
                      <path d="M14 2v6h6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <p style={{ fontSize: 13 }}>No PDF compiled</p>
                    <button type="button" onClick={() => void compileProject()} className="studio-btn studio-btn-primary">
                      Compile to preview
                    </button>
                    <p style={{ fontSize: 11, color: "var(--text-muted, #64748b)", marginTop: 10, maxWidth: 260, textAlign: "center" }}>
                      Tip: after compiling, double-click any spot in the PDF to jump to that line in your source.
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </aside>
        </>
        )}
      </section>

      {treeContextMenu ? (
        <div
          ref={treeContextMenuRef}
          className="studio-context-menu"
          style={{ left: `${treeContextMenu.x}px`, top: `${treeContextMenu.y}px` }}
          role="menu"
          tabIndex={0}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={onTreeContextMenuKeyDown}
        >
          {treeContextItems.map((item, index) => {
            const active = index === boundedTreeContextActiveIndex;
            const danger = item.tone === "danger";
            return (
              <button
                key={`${item.action}-${index}`}
                type="button"
                role="menuitem"
                onMouseEnter={() => setTreeContextActiveIndex(index)}
                onClick={() => void runTreeContextAction(item.action)}
                className={`studio-context-menu-item ${danger ? "studio-context-menu-item-danger" : ""} ${active ? "studio-intellisense-item-active" : ""}`}
              >
                <span style={{ display: "inline-flex", width: 14, height: 14 }}>{renderTreeContextIcon(item.action)}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {renderNewProjectDialog()}

      {pushProgress !== null ? (
        <div style={{ position: "fixed", top: 12, left: "50%", transform: "translateX(-50%)", zIndex: 80, display: "flex", alignItems: "center", gap: 10, background: "#111827", border: "1px solid #334155", borderRadius: 10, padding: "8px 14px", boxShadow: "0 8px 24px rgba(0,0,0,0.4)", color: "#e2e8f0", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <span style={{ whiteSpace: "nowrap" }}>Pushing to GitHub</span>
          <div style={{ width: 180, height: 6, borderRadius: 3, background: "#334155", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pushProgress}%`, background: "#4ade80", transition: "width 0.2s ease" }} />
          </div>
          <span style={{ minWidth: 36, textAlign: "right" }}>{pushProgress}%</span>
        </div>
      ) : null}

      <Dialog open={collaborateOpen} onOpenChange={setCollaborateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Collaborate</DialogTitle>
            <DialogDescription>Share this project or invite people by email.</DialogDescription>
          </DialogHeader>

          <div className="grid gap-2 rounded-lg border p-3">
            <Label>Share link</Label>
            <p className="text-xs text-muted-foreground">Anyone with the link can view and copy this project.</p>
            <Button variant="secondary" onClick={() => void copyShareLink()} disabled={shareBusy}>
              {shareBusy ? "Copying…" : "Copy share link"}
            </Button>
          </div>

          <div className="grid gap-2 rounded-lg border p-3">
            <Label htmlFor="invite-email">Invite by email</Label>
            <Input
              id="invite-email"
              type="email"
              placeholder="colleague@university.edu"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
            />
            <select
              value={inviteAccess}
              onChange={(e) => setInviteAccess(e.target.value as "read" | "write" | "admin")}
              aria-label="Access level"
              className="rounded-lg border border-[var(--border,#cbd5e1)] bg-transparent px-3 py-2 text-sm"
            >
              <option value="read">Read only — can view and compile</option>
              <option value="write">Write — can edit files</option>
              <option value="admin">Admin — full access</option>
            </select>
            <Button onClick={() => void sendInvite()} disabled={inviteBusy}>
              {inviteBusy ? "Sending…" : "Send invite"}
            </Button>
          </div>

          <div className="grid gap-2 rounded-lg border p-3">
            <Label>Collaborators</Label>
            {invitesLoading ? (
              <p className="text-xs text-muted-foreground">Loading…</p>
            ) : invites.length === 0 ? (
              <p className="text-xs text-muted-foreground">No collaborators invited yet.</p>
            ) : (
              <div className="grid gap-2">
                {invites.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{inv.shared_with_email}</p>
                      <p className="text-xs text-muted-foreground">{inv.access_level}</p>
                    </div>
                    <Button variant="destructive" size="sm" onClick={() => void revokeInvite(inv.id)}>
                      Revoke
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCollaborateOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

          {challengesDialog}

      {isPhone && isCodeMode && phoneOutput && !problemsHidden ? (
        <ProblemsPanel problems={problems} currentPath={activePath} onOpen={openProblem} onClose={() => setProblemsHidden(true)} />
      ) : null}
      {terminalOpen && isCodeMode ? (
        <div
          hidden={isPhone && !phoneOutput}
          className="studio-run-output"
          style={{
            position: "relative", flexShrink: 0, zIndex: 40,
            borderTop: "1px solid #24332c",
            background: "#0f1714",
            color: "#e4ede8",
            ...(isPhone ? { flex: "1 1 0", minHeight: 0 } : { height: termHeight, maxHeight: "70dvh" }), flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <div
            hidden={isPhone}
            onPointerDown={startTermDrag}
            title="Drag to resize terminal"
            aria-label="Drag to resize terminal"
            style={{
              height: 7, cursor: "ns-resize", flexShrink: 0,
              display: "flex", alignItems: "center", justifyContent: "center",
              userSelect: "none", touchAction: "none",
            }}
          >
            <div style={{ width: 44, height: 4, borderRadius: 2, background: "#555" }} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 14px 6px", color: "#a9bab1", fontSize: 12 }}>
            <span style={{ fontWeight: 600, color: "#e4ede8" }}>{isPhone ? "Output" : "Terminal"}</span>
            {isPhone && termAsks ? <span>Tap below to type your answer</span> : null}
            <button type="button" onClick={() => void copyTerminalOutput()} aria-label="Copy terminal output" title="Copy terminal output" style={{ background: "none", border: "1px solid #34473e", color: "#d3dfd8", cursor: "pointer", borderRadius: 6, padding: "2px 10px", fontSize: 12, marginLeft: 8 }}>Copy</button>
            <button type="button" hidden={isPhone} onClick={() => { stopTerminalSession(); setTerminalOpen(false); }} aria-label="Close terminal" style={{ marginLeft: "auto", background: "none", border: "none", color: "#999", cursor: "pointer", fontSize: 16 }}>×</button>
          </div>
          <div
            ref={termContainerRef}
            style={{ flex: 1, minHeight: 0, padding: "0 6px 6px 14px" }}
          />
        </div>
      ) : null}

      {showTouchKeys ? (
        <TouchKeys getView={() => editorViewRef.current} language={editorLanguageFor(activePath, editorMode)} onDone={isPhone ? () => setTyping(false) : undefined} />
      ) : isPhone ? (
        <nav className="studio-phonetabs" aria-label="Studio">
          {([
            ["files", "Files", "M3 6h5l1.2 1.5H17v7.5H3V6z"],
            ["code", isCodeMode ? "Code" : "Text", "M7 6l-4 4 4 4M13 6l4 4-4 4"],
            ["output", isCodeMode ? "Output" : "PDF", isCodeMode ? "M3 4h14v12H3zM6 8l2 2-2 2M10 12h4" : "M5 3h7l3 3v11H5zM8 9h4M8 12h4"],
            ["menu", "Menu", "M3 5h14M3 10h14M3 15h14"],
          ] as const).map(([tab, label, icon]) => (
            <button
              key={tab}
              type="button"
              className={tab === "menu" ? "studio-mobile-menu-btn" : undefined}
              aria-current={phoneTab === tab ? "page" : undefined}
              onClick={() => showOnPhone(tab === phoneTab && tab !== "output" ? "code" : tab)}
            >
              <svg viewBox="0 0 20 20" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
              {label}
              {tab === "output" && problems.some((p) => p.severity === "error") ? <span className="studio-phonetabs-dot" role="img" aria-label="Has mistakes to fix" /> : null}
            </button>
          ))}
        </nav>
      ) : null}

      {/* Feedback modal */}
      {feedbackOpen ? (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/60 p-4" onClick={() => { setFeedbackOpen(false); setFeedbackRating(null); setFeedbackMessage(""); }}>
          <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-[var(--shadow-float)]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-100">Send feedback</h3>
              <button type="button" onClick={() => { setFeedbackOpen(false); setFeedbackRating(null); setFeedbackMessage(""); }} className="text-slate-400 hover:text-slate-200" aria-label="Close">×</button>
            </div>
            {feedbackSent ? (
              <p className="text-sm text-slate-300 mt-3">Thanks — your feedback was recorded.</p>
            ) : (
              <>
                <p className="text-xs text-slate-400 mt-2">How was the Research Studio?</p>
                <div className="flex gap-1 mt-2">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setFeedbackRating(n)} className={`h-9 w-9 rounded-lg border text-lg ${feedbackRating === n ? "border-emerald-400 bg-emerald-400/20 text-emerald-300" : "border-slate-600 text-slate-300 hover:border-slate-400"}`}>{n}</button>
                  ))}
                </div>
                <textarea value={feedbackMessage} onChange={(e) => setFeedbackMessage(e.target.value)} placeholder="Anything we should know? (optional)" className="mt-3 h-24 w-full rounded-lg border border-slate-700 bg-slate-800 p-2 text-sm text-slate-100 outline-none focus:border-emerald-400" />
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => { setFeedbackOpen(false); setFeedbackRating(null); setFeedbackMessage(""); }} className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800">Cancel</button>
                  <button type="button" disabled={feedbackSending || (feedbackRating === null && !feedbackMessage.trim())} onClick={() => void submitFeedback("general", { rating: feedbackRating, message: feedbackMessage })} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-900 hover:bg-emerald-400 disabled:opacity-50">
                    {feedbackSending ? "Sending…" : "Send"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {/* Post-compile-failure prompt */}
      {compileFailedPrompt && !isCodeMode ? (
        <div className="fixed bottom-10 left-1/2 z-[110] w-[min(520px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 shadow-[var(--shadow-float)]">
          <div className="flex items-start gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-200">Compile didn't work — what went wrong?</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {["The error was unclear", "I couldn't get it to compile", "Something else"].map((reason) => (
                  <button key={reason} type="button" onClick={() => void submitFeedback("compile-failed", { reason })} className="rounded-full border border-slate-600 px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-400 hover:text-emerald-300">
                    {reason}
                  </button>
                ))}
              </div>
            </div>
            <button type="button" onClick={() => setCompileFailedPrompt(false)} className="text-slate-500 hover:text-slate-300" aria-label="Dismiss">×</button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
