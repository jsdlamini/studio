"use client";

// CodeMirror 6 editor for Research Studio. Supports LaTeX, Python, and C++,
// selectable color themes, and find-match highlighting. The parent reaches the
// EditorView through onViewReady.
import { useEffect, useRef, type Ref } from "react";
import {
  EditorState,
  Compartment,
  Prec,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  EditorView,
  Decoration,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  tooltips,
  type DecorationSet,
} from "@codemirror/view";
import { closeBrackets, closeBracketsKeymap, autocompletion } from "@codemirror/autocomplete";
import { forEachDiagnostic, lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { loadSpellcheckExtension } from "@/lib/spellcheck";
import type { EditorLanguage, EditorCompletionContext } from "@/lib/latex-completion";
import { completionSourceFor, editingKeys, indentFor } from "@/lib/editor-support";
import type { Problem } from "@/lib/problems";
import {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
} from "@codemirror/commands";
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  indentOnInput,
  indentUnit,
} from "@codemirror/language";
import { stex } from "@codemirror/legacy-modes/mode/stex";
import { python } from "@codemirror/legacy-modes/mode/python";
import { cpp } from "@codemirror/legacy-modes/mode/clike";
import { tags } from "@lezer/highlight";
import { highlightSelectionMatches, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";

export type { EditorLanguage, EditorCompletionContext };

export type EditorFindRange = { from: number; to: number };

export type LatexEditorProps = {
  value: string;
  onChange: (value: string) => void;
  /** Which document this is. Each one keeps its own undo history and cursor. */
  documentKey?: string;
  /** Mistakes to mark in the text, with their line numbers. */
  problems?: Pick<Problem, "line" | "severity" | "message" | "tip">[];
  onPaste?: (event: ClipboardEvent) => void;
  readOnly?: boolean;
  className?: string;
  language?: EditorLanguage;
  theme?: EditorThemeId;
  highlightRanges?: EditorFindRange[];
  extensions?: Extension[];
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;
  onViewReady?: (view: EditorView | null) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onMouseMove?: (event: MouseEvent) => void;
  onSelectionChange?: (cursor: number) => void;
  onDragOver?: (event: DragEvent) => void;
  onDrop?: (event: DragEvent) => void;
  completionContext?: EditorCompletionContext;
  spellcheckEnabled?: boolean;
};

const languages: Record<EditorLanguage, Extension> = {
  latex: StreamLanguage.define({
    ...stex,
    languageData: { ...stex.languageData, closeBrackets: { brackets: ["(", "[", "{", "$"] } },
  }),
  python: StreamLanguage.define(python),
  cpp: StreamLanguage.define(cpp),
};

// ── Selectable color themes (VSCode-style) ────────────────────────────────
type ThemeColors = {
  dark?: boolean;
  background: string;
  foreground: string;
  caret: string;
  selection: string;
  gutterBackground: string;
  gutterForeground: string;
  activeLine: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  func: string;
  type: string;
  operator: string;
  bracket: string;
  property: string;
  atom: string;
  meta: string;
};

function buildTheme(c: ThemeColors): Extension {
  return [
    EditorView.theme({
      "&": { backgroundColor: c.background, color: c.foreground, height: "100%" },
      ".cm-content": { caretColor: c.caret },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: c.caret, borderLeftWidth: "2px", marginLeft: "-1px" },
      ".cm-selectionMatch": { backgroundColor: c.selection },
      ".cm-tooltip": {
        backgroundColor: c.gutterBackground, color: c.foreground,
        border: `1px solid ${c.gutterForeground}66`, borderRadius: "8px", overflow: "hidden",
        boxShadow: "var(--shadow-float)",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", fontSize: "13px", maxHeight: "15em" },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "4px 10px", lineHeight: "1.4" },
      ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: c.selection, color: c.foreground },
      ".cm-completionDetail": { fontFamily: "var(--font-body)", fontStyle: "normal", fontSize: "12px", color: c.gutterForeground, marginLeft: "12px" },
      ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700", color: c.caret },
      ".cm-diagnostic": { padding: "8px 12px", fontFamily: "var(--font-body)", fontSize: "13px", lineHeight: "1.5", maxWidth: "420px", whiteSpace: "pre-wrap" },
      "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        { backgroundColor: c.selection },
      ".cm-gutters": {
        backgroundColor: c.gutterBackground,
        color: c.gutterForeground,
        border: "none",
      },
      ".cm-activeLine": { backgroundColor: c.activeLine },
      ".cm-activeLineGutter": { backgroundColor: c.activeLine, color: c.foreground },
      ".cm-matchingBracket": { backgroundColor: c.selection, outline: `1px solid ${c.bracket}` },
      ".cm-nonmatchingBracket": { outline: "1px solid rgba(239, 68, 68, 0.7)" },
    }, { dark: c.dark }),
    syntaxHighlighting(
      HighlightStyle.define([
        { tag: tags.comment, color: c.comment },
        { tag: tags.keyword, color: c.keyword },
        { tag: tags.string, color: c.string },
        { tag: tags.number, color: c.number },
        { tag: tags.function(tags.variableName), color: c.func },
        { tag: tags.typeName, color: c.type },
        { tag: tags.definition(tags.variableName), color: c.func },
        { tag: tags.operator, color: c.operator },
        { tag: tags.bracket, color: c.bracket },
        { tag: tags.brace, color: c.bracket },
        { tag: tags.squareBracket, color: c.bracket },
        { tag: tags.paren, color: c.bracket },
        { tag: tags.propertyName, color: c.property },
        { tag: tags.atom, color: c.atom },
        { tag: tags.meta, color: c.meta },
        { tag: tags.contentSeparator, color: c.bracket },
      ])
    ),
  ];
}

export type EditorThemeId = "studio-light" | "studio-dark" | "dark" | "light" | "one-dark" | "monokai" | "solarized-dark" | "nord" | "dracula" | "github";

export const EDITOR_THEMES: Record<
  EditorThemeId,
  { label: string; dark: boolean; extension: Extension }
> = {
  "studio-light": {
    label: "Studio Light",
    dark: false,
    extension: buildTheme({
      background: "#ffffff", foreground: "#17231d", caret: "#0b6e52",
      selection: "rgba(14,124,95,0.18)", gutterBackground: "#f7faf8",
      gutterForeground: "#66766d", activeLine: "rgba(14,124,95,0.06)",
      comment: "#5f7168", keyword: "#0b6e52", string: "#a3421a",
      number: "#7a3db8", func: "#1e5fb3", type: "#0f6f84",
      operator: "#4a5b52", bracket: "#4a5b52", property: "#1e5fb3",
      atom: "#7a3db8", meta: "#8a4b00",
    }),
  },
  "studio-dark": {
    label: "Studio Dark",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#0f1714", foreground: "#e4ede8", caret: "#ffc24b",
      selection: "rgba(95,211,168,0.24)", gutterBackground: "#131d19",
      gutterForeground: "#82958b", activeLine: "rgba(255,255,255,0.045)",
      comment: "#8a9c93", keyword: "#5fd3a8", string: "#ffc27a",
      number: "#c9a7ff", func: "#8cc8ff", type: "#7fdde8",
      operator: "#b9c8c0", bracket: "#b9c8c0", property: "#8cc8ff",
      atom: "#c9a7ff", meta: "#f2b45c",
    }),
  },
  dark: {
    label: "Dark",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#0d0f17", foreground: "#e2e8f0", caret: "#4ade80",
      selection: "rgba(74,222,128,0.22)", gutterBackground: "#131620",
      gutterForeground: "#64748b", activeLine: "rgba(255,255,255,0.03)",
      comment: "#64748b", keyword: "#67e8f9", string: "#f472b6",
      number: "#b5cea8", func: "#67e8f9", type: "#67e8f9",
      operator: "#fbbf24", bracket: "#fbbf24", property: "#4ade80",
      atom: "#f472b6", meta: "#67e8f9",
    }),
  },
  light: {
    label: "Light",
    dark: false,
    extension: buildTheme({
      background: "#ffffff", foreground: "#1a1a1a", caret: "#0f766e",
      selection: "rgba(15,118,110,0.18)", gutterBackground: "#f1f5f9",
      gutterForeground: "#64748b", activeLine: "rgba(0,0,0,0.03)",
      comment: "#6a9955", keyword: "#0000ff", string: "#a31515",
      number: "#098658", func: "#795e26", type: "#267f99",
      operator: "#000000", bracket: "#000000", property: "#0451a5",
      atom: "#a31515", meta: "#008080",
    }),
  },
  "one-dark": {
    label: "One Dark",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#282c34", foreground: "#abb2bf", caret: "#528bff",
      selection: "rgba(96,175,255,0.3)", gutterBackground: "#21252b",
      gutterForeground: "#636d83", activeLine: "rgba(255,255,255,0.05)",
      comment: "#7f848e", keyword: "#c678dd", string: "#98c379",
      number: "#d19a66", func: "#61afef", type: "#e5c07b",
      operator: "#56b6c2", bracket: "#abb2bf", property: "#e06c75",
      atom: "#56b6c2", meta: "#e5c07b",
    }),
  },
  monokai: {
    label: "Monokai",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#272822", foreground: "#f8f8f2", caret: "#f8f8f0",
      selection: "rgba(73,72,62,0.9)", gutterBackground: "#1e1f1c",
      gutterForeground: "#75715e", activeLine: "rgba(255,255,255,0.05)",
      comment: "#75715e", keyword: "#f92672", string: "#e6db74",
      number: "#ae81ff", func: "#a6e22e", type: "#66d9ef",
      operator: "#f92672", bracket: "#f8f8f2", property: "#66d9ef",
      atom: "#ae81ff", meta: "#fd971f",
    }),
  },
  "solarized-dark": {
    label: "Solarized Dark",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#002b36", foreground: "#839496", caret: "#268bd2",
      selection: "rgba(38,139,210,0.3)", gutterBackground: "#073642",
      gutterForeground: "#586e75", activeLine: "rgba(255,255,255,0.02)",
      comment: "#586e75", keyword: "#859900", string: "#2aa198",
      number: "#d33682", func: "#268bd2", type: "#b58900",
      operator: "#839496", bracket: "#93a1a1", property: "#2aa198",
      atom: "#6c71c4", meta: "#b58900",
    }),
  },
  nord: {
    label: "Nord",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#2e3440", foreground: "#d8dee9", caret: "#88c0d0",
      selection: "rgba(136,192,208,0.25)", gutterBackground: "#272c36",
      gutterForeground: "#4c566a", activeLine: "rgba(255,255,255,0.03)",
      comment: "#616e88", keyword: "#81a1c1", string: "#a3be8c",
      number: "#b48ead", func: "#88c0d0", type: "#8fbcbb",
      operator: "#81a1c1", bracket: "#d8dee9", property: "#d08770",
      atom: "#b48ead", meta: "#ebcb8b",
    }),
  },
  dracula: {
    label: "Dracula",
    dark: true,
    extension: buildTheme({
      dark: true,
      background: "#282a36", foreground: "#f8f8f2", caret: "#f8f8f2",
      selection: "rgba(68,71,90,0.9)", gutterBackground: "#21222c",
      gutterForeground: "#6272a4", activeLine: "rgba(255,255,255,0.05)",
      comment: "#6272a4", keyword: "#ff79c6", string: "#f1fa8c",
      number: "#bd93f9", func: "#50fa7b", type: "#8be9fd",
      operator: "#ff79c6", bracket: "#f8f8f2", property: "#8be9fd",
      atom: "#bd93f9", meta: "#ffb86c",
    }),
  },
  github: {
    label: "GitHub Light",
    dark: false,
    extension: buildTheme({
      background: "#ffffff", foreground: "#24292f", caret: "#0969da",
      selection: "rgba(9,105,218,0.15)", gutterBackground: "#f6f8fa",
      gutterForeground: "#57606a", activeLine: "rgba(0,0,0,0.03)",
      comment: "#6e7781", keyword: "#cf222e", string: "#0a3069",
      number: "#0550ae", func: "#8250df", type: "#953800",
      operator: "#24292f", bracket: "#24292f", property: "#0550ae",
      atom: "#0a3069", meta: "#116329",
    }),
  },
};

/** "auto" follows the light or dark look of the page. */
export type EditorThemeChoice = EditorThemeId | "auto";
export const resolveEditorTheme = (choice: EditorThemeChoice, page: "light" | "dark"): EditorThemeId =>
  choice === "auto" ? (page === "dark" ? "studio-dark" : "studio-light") : choice;

// ── Find-match highlighting (all occurrences in the current file) ──────────
const setFindHighlights = StateEffect.define<EditorFindRange[]>();
const findHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setFindHighlights)) {
        deco = Decoration.set(
          effect.value.map((r) =>
            Decoration.mark({ class: "cm-find-match" }).range(r.from, r.to)
          )
        );
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The smallest single change that turns `from` into `to`. */
export function textChange(before: string, after: string): { from: number; to: number; insert: string } {
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1;
  let to = before.length;
  let end = after.length;
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to -= 1;
    end -= 1;
  }
  return { from, to, insert: after.slice(from, end) };
}

const clipRanges = (ranges: EditorFindRange[], length: number) => ranges.filter((r) => r.from < r.to && r.to <= length);

const readOnlyCompartment = new Compartment();
const languageCompartment = new Compartment();
const autocompleteCompartment = new Compartment();
const themeCompartment = new Compartment();
const spellcheckCompartment = new Compartment();

function buildAutocompleteExtension(
  language: EditorLanguage,
  getData: () => EditorCompletionContext | undefined
): Extension {
  return [
    indentUnit.of(indentFor(language)),
    autocompletion({
      override: [completionSourceFor(language, getData)],
      defaultKeymap: false,
      maxRenderedOptions: 40,
      icons: false,
    }),
  ];
}

/** Turns problems with line numbers into marks under the text of that line. */
function toDiagnostics(state: EditorState, problems: LatexEditorProps["problems"]): Diagnostic[] {
  return (problems ?? [])
    .filter((p) => p.line)
    .map((p): Diagnostic => {
      const line = state.doc.line(Math.min(Math.max(1, p.line!), state.doc.lines));
      const from = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);
      return { from: Math.min(from, line.to), to: line.to, severity: p.severity, message: p.tip || p.message };
    })
    .sort((a, b) => a.from - b.from);
}

// ── Font-size controls (buttons, Shift +/-, Shift/Ctrl/Cmd + wheel) ──────────
const FONT_SIZE_MIN = 9;
const FONT_SIZE_MAX = 32;

function clampFontSize(size: number): number {
  return Math.max(FONT_SIZE_MIN, Math.min(FONT_SIZE_MAX, Math.round(size)));
}

function fontSizeKeyDelta(event: KeyboardEvent): number {
  const mod = event.ctrlKey || event.metaKey;
  if (!mod) return 0;
  if (event.code === "Equal" || event.code === "NumpadAdd") return 1;
  if (event.code === "Minus" || event.code === "NumpadSubtract") return -1;
  return 0;
}

export function LatexEditor({
  value,
  onChange,
  documentKey = "",
  problems,
  onPaste,
  readOnly = false,
  className,
  language = "latex",
  theme = "dark",
  highlightRanges = [],
  extensions = [],
  fontSize = 13,
  onFontSizeChange,
  onViewReady,
  onKeyDown,
  onMouseMove,
  onSelectionChange,
  onDragOver,
  onDrop,
  completionContext,
  spellcheckEnabled = false,
}: LatexEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onViewReadyRef = useRef(onViewReady);
  onViewReadyRef.current = onViewReady;
  const onKeyDownRef = useRef(onKeyDown);
  onKeyDownRef.current = onKeyDown;
  const onMouseMoveRef = useRef(onMouseMove);
  onMouseMoveRef.current = onMouseMove;
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;
  const onDragOverRef = useRef(onDragOver);
  onDragOverRef.current = onDragOver;
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const completionContextRef = useRef<EditorCompletionContext | undefined>(undefined);
  completionContextRef.current = completionContext;
  const onPasteRef = useRef(onPaste);
  onPasteRef.current = onPaste;
  const languageRef = useRef(language);
  languageRef.current = language;
  const buildStateRef = useRef<((doc: string, saved?: unknown) => EditorState) | null>(null);
  const documentKeyRef = useRef(documentKey);
  // Undo history and cursor of the documents that are not on screen.
  const savedStatesRef = useRef(new Map<string, { doc: string; json: unknown; scrollTop: number }>());
  const highlightRangesRef = useRef(highlightRanges);
  highlightRangesRef.current = highlightRanges;
  const spellcheckRef = useRef<Extension>([]);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const onFontSizeChangeRef = useRef(onFontSizeChange);
  onFontSizeChangeRef.current = onFontSizeChange;

  buildStateRef.current = (doc, saved) => {
    const themeExtension =
      EDITOR_THEMES[theme]?.extension ?? EDITOR_THEMES.dark.extension;
    const extensionsForState = [
        languageCompartment.of(languages[language]),
        themeCompartment.of(themeExtension),
        findHighlightField,
        lineNumbers(),
        lintGutter(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        highlightSpecialChars(),
        highlightSelectionMatches({ minSelectionLength: 2 }),
        // Needed for Ctrl/Cmd+D to edit several places at once.
        EditorState.allowMultipleSelections.of(true),
        drawSelection(),
        dropCursor(),
        rectangularSelection(),
        tooltips({ parent: document.body }),
        history(),
        Prec.high(keymap.of(editingKeys(() => languageRef.current))),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
        // VSCode-style multi-cursor: Ctrl/Cmd+D selects the next occurrence,
        // Ctrl/Cmd+Shift+L selects all matches.
        keymap.of([
          { key: "Mod-d", run: selectNextOccurrence },
          { key: "Mod-Shift-l", run: selectSelectionMatches },
        ]),
        bracketMatching(),
        indentOnInput(),
        closeBrackets(),
        autocompleteCompartment.of(
          buildAutocompleteExtension(language, () => completionContextRef.current)
        ),
        EditorView.lineWrapping,
        readOnlyCompartment.of(EditorState.readOnly.of(readOnly)),
        spellcheckCompartment.of(spellcheckRef.current),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
            // A mark goes away once its line is edited.
            let stale = false;
            const keep: Diagnostic[] = [];
            forEachDiagnostic(update.state, (d, from, to) => {
              if (update.changes.touchesRange(update.changes.invertedDesc.mapPos(from), update.changes.invertedDesc.mapPos(to))) stale = true;
              else keep.push({ ...d, from, to });
            });
            if (stale) queueMicrotask(() => {
              const v = viewRef.current;
              if (v?.state.doc.eq(update.state.doc)) v.dispatch(setDiagnostics(v.state, keep));
            });
          }
          if (update.selectionSet || update.docChanged) {
            onSelectionChangeRef.current?.(update.state.selection.main.head);
          }
        }),
        // The studio's own shortcuts come first, otherwise the editor's
        // defaults swallow keys such as Ctrl+Enter and Ctrl+I.
        Prec.highest(EditorView.domEventHandlers({
          keydown: (event) => {
            const delta = fontSizeKeyDelta(event);
            if (delta) {
              event.preventDefault();
              onFontSizeChangeRef.current?.(clampFontSize(fontSizeRef.current + delta));
              return true;
            }
            onKeyDownRef.current?.(event);
            return event.defaultPrevented;
          },
          wheel: (event) => {
            const mod = event.ctrlKey || event.metaKey;
            if (mod) {
              event.preventDefault();
              const delta = event.deltaY < 0 ? 1 : -1;
              onFontSizeChangeRef.current?.(clampFontSize(fontSizeRef.current + delta));
              return true;
            }
            return false;
          },
          mousemove: (event) => {
            onMouseMoveRef.current?.(event);
            return false;
          },
          paste: (event) => {
            onPasteRef.current?.(event);
            return event.defaultPrevented;
          },
          dragover: (event) => {
            onDragOverRef.current?.(event);
            return false;
          },
          drop: (event) => {
            onDropRef.current?.(event);
            return event.defaultPrevented;
          },
        })),
        ...extensions,
    ];
    return saved
      ? EditorState.fromJSON(saved, { extensions: extensionsForState }, { history: historyField })
      : EditorState.create({ doc, extensions: extensionsForState });
  };

  useEffect(() => {
    const state = buildStateRef.current!(value);
    const view = new EditorView({ state, parent: containerRef.current! });
    viewRef.current = view;
    onViewReadyRef.current?.(view);
    return () => {
      onViewReadyRef.current?.(null);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lazy-load the spell checker (typo-js + dictionary) only for LaTeX and only
  // when explicitly enabled. Python/C++ never load it.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!spellcheckEnabled || language !== "latex") {
      spellcheckRef.current = [];
      view.dispatch({ effects: spellcheckCompartment.reconfigure([]) });
      return;
    }
    let cancelled = false;
    void loadSpellcheckExtension()
      .then((ext) => {
        if (cancelled) return;
        spellcheckRef.current = ext;
        viewRef.current?.dispatch({ effects: spellcheckCompartment.reconfigure(ext) });
      })
      .catch(() => {
        /* spell check is optional */
      });
    return () => {
      cancelled = true;
    };
  }, [spellcheckEnabled, language]);

  // Another document was opened: give it its own undo history, so undo can
  // never bring one file's text into another.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || documentKeyRef.current === documentKey) return;
    const saved = savedStatesRef.current;
    saved.set(documentKeyRef.current, {
      doc: view.state.doc.toString(),
      json: view.state.toJSON({ history: historyField }),
      scrollTop: view.scrollDOM.scrollTop,
    });
    if (saved.size > 30) saved.delete(saved.keys().next().value!);
    documentKeyRef.current = documentKey;
    const known = saved.get(documentKey);
    const reuse = known?.doc === value ? known : undefined;
    view.setState(buildStateRef.current!(value, reuse?.json));
    view.dispatch({ effects: setFindHighlights.of(clipRanges(highlightRangesRef.current, value.length)) });
    view.requestMeasure({ read: () => null, write: () => { view.scrollDOM.scrollTop = reuse?.scrollTop ?? 0; } });
    onSelectionChangeRef.current?.(view.state.selection.main.head);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [documentKey]);

  // Text changed from outside (AI edit, collaborator, toolbar button): replace
  // only the part that differs, so the cursor and scroll position stay put.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    view.dispatch({ changes: textChange(current, value) });
  }, [value]);

  // Mark the lines that the last run or compile complained about.
  useEffect(() => {
    const view = viewRef.current;
    if (view) view.dispatch(setDiagnostics(view.state, toDiagnostics(view.state, problems)));
  }, [problems, documentKey]);

  // Toggle read-only without recreating the editor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyCompartment.reconfigure(
        EditorState.readOnly.of(readOnly)
      ),
    });
  }, [readOnly]);

  // Swap language (LaTeX ↔ Python ↔ C++).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        languageCompartment.reconfigure(languages[language]),
        autocompleteCompartment.reconfigure(
          buildAutocompleteExtension(language, () => completionContextRef.current)
        ),
      ],
    });
  }, [language]);

  // Swap color theme.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const themeExtension =
      EDITOR_THEMES[theme]?.extension ?? EDITOR_THEMES.dark.extension;
    view.dispatch({
      effects: themeCompartment.reconfigure(themeExtension),
    });
  }, [theme]);

  // Update find-match highlights.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setFindHighlights.of(clipRanges(highlightRanges, view.state.doc.length)) });
  }, [highlightRanges]);

  const lineHeight = Math.round(fontSize * 1.6);
  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        ["--editor-font-size" as string]: `${fontSize}px`,
        ["--editor-line-height" as string]: `${lineHeight}px`,
      }}
    />
  );
}
