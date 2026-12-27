// Typing help for the code editor: what to suggest, how to indent, and what
// Enter and Tab do in LaTeX, Python and C++.
import {
  acceptCompletion,
  closeCompletion,
  completionKeymap,
  completionStatus,
  currentCompletions,
  insertCompletionText,
  selectedCompletion,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { indentLess, indentMore, insertNewlineAndIndent } from "@codemirror/commands";
import { getIndentUnit, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";
import { LATEX_COMMANDS, LATEX_ENVIRONMENTS, LATEX_SYMBOLS } from "./latex-commands";
import { latexCompletionSource, type EditorCompletionContext, type EditorLanguage } from "./latex-completion";

export const indentFor = (language: EditorLanguage) => (language === "latex" ? "  " : "    ");

// ── LaTeX ──────────────────────────────────────────────────────────────────

/** Environments opened before `pos` and not closed yet, innermost last. */
export function openEnvironments(source: string): string[] {
  const open: string[] = [];
  for (const m of source.replace(/(^|[^\\])%.*$/gm, "$1").matchAll(/\\(begin|end)\{([^}\n]+)\}/g)) {
    if (m[1] === "begin") open.push(m[2]);
    else if (open.includes(m[2])) open.length = open.lastIndexOf(m[2]);
  }
  return open;
}

const LATEX_OPTIONS: Completion[] = [
  ...LATEX_COMMANDS.flatMap((c, i) => {
    const template = `\\${c.insert.replace("|", "${}")}`;
    const option = { detail: c.detail, type: c.label.startsWith("begin") ? "class" : "function", boost: 40 - i / 2 };
    return [
      snippetCompletion(template, { label: `\\${c.label}`, ...option }),
      ...(c.aliases ?? []).map((alias) =>
        snippetCompletion(template, { label: `\\${alias}`, displayLabel: `\\${c.label}`, ...option })
      ),
    ];
  }),
  ...LATEX_SYMBOLS.flatMap((group) =>
    group.items
      .filter((s) => !LATEX_COMMANDS.some((c) => `\\${c.label}` === s.tex))
      .map((s): Completion => ({ label: s.tex, detail: `${s.char}  ${s.name}`, type: "constant", boost: -10 }))
  ),
];

function latexSource(getData: () => EditorCompletionContext | undefined): CompletionSource {
  return (context) => {
    const fromProject = latexCompletionSource(context, getData());
    if (fromProject) return fromProject;
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    if (/(^|[^\\])%/.test(before)) return null;

    const env = /\\(begin|end)\{([\w*]*)$/.exec(before);
    if (env) {
      const open = openEnvironments(context.state.sliceDoc(0, line.from + env.index));
      const names = env[1] === "end" ? [...new Set(open.reverse())] : LATEX_ENVIRONMENTS;
      return {
        from: context.pos - env[2].length,
        options: names.map((name, i): Completion => ({
          label: name,
          type: "class",
          boost: 50 - i,
          apply: (view, _c, from, to) => {
            const closed = view.state.sliceDoc(to, to + 1) === "}" ? 1 : 0;
            view.dispatch({ ...insertCompletionText(view.state, `${name}}`, from, to + closed), userEvent: "input.complete" });
            if (env[1] === "begin") closeEnvironment(view);
          },
        })),
        validFor: /^[\w*]*$/,
      };
    }

    const command = context.matchBefore(/\\[a-zA-Z]*$/);
    if (!command || /\\\\$/.test(before)) return null;
    const own = [...context.state.sliceDoc().matchAll(/\\(?:re)?newcommand\*?\{?(\\[A-Za-z]+)\}?(\[\d\])?/g)].map(
      (m): Completion => snippetCompletion(m[2] ? `${m[1]}{\${}}` : m[1], { label: m[1], detail: "Your command", type: "variable", boost: 60 })
    );
    return { from: command.from, options: [...own, ...LATEX_OPTIONS], validFor: /^\\[a-zA-Z]*$/ };
  };
}

/** Enter after \begin{name}: adds the closing \end{name} if it is missing. */
function closeEnvironment(view: EditorView): boolean {
  const { state } = view;
  const { from, empty } = state.selection.main;
  if (!empty) return false;
  const line = state.doc.lineAt(from);
  const m = /^(\s*).*\\begin\{([^}\n]+)\}((?:\[[^\]\n]*\]|\{[^}\n]*\})*)\s*$/.exec(state.sliceDoc(line.from, from));
  if (!m || state.sliceDoc(from, line.to).trim()) return false;
  const [, pad, name] = m;
  const count = (kind: string) =>
    state.sliceDoc().split(`\\${kind}{${name}}`).length - 1;
  if (count("begin") <= count("end")) return false;
  const item = /^(itemize|enumerate|description)$/.test(name) ? (name === "description" ? "\\item[] " : "\\item ") : "";
  const flat = name === "document" || name === "verbatim" || name === "lstlisting";
  const inner = `\n${pad}${flat ? "" : "  "}${item}`;
  view.dispatch({
    changes: { from, to: line.to, insert: `${inner}\n${pad}\\end{${name}}` },
    selection: { anchor: from + inner.length - (name === "description" ? 2 : 0) },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

/** Enter in a list: starts the next \item, or leaves the list if it is empty. */
function continueList(view: EditorView): boolean {
  const { state } = view;
  const { from, empty } = state.selection.main;
  if (!empty) return false;
  const line = state.doc.lineAt(from);
  if (state.sliceDoc(from, line.to).trim()) return false;
  const m = /^(\s*)\\item(\[[^\]]*\])?(.*)$/.exec(state.sliceDoc(line.from, from));
  if (!m) return false;
  if (!m[3].trim() && !(m[2] && m[2] !== "[]")) {
    const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    const closing = next && /^\s*\\end\{/.test(next.text);
    view.dispatch(
      closing
        ? { changes: { from: line.from, to: next.from }, selection: { anchor: line.from + next.length }, userEvent: "delete" }
        : { changes: { from: line.from, to: line.to, insert: m[1] }, userEvent: "delete" }
    );
    return true;
  }
  const insert = `\n${m[1]}\\item${m[2] ? "[]" : ""} `;
  view.dispatch({
    changes: { from, to: line.to, insert },
    selection: { anchor: from + insert.length - (m[2] ? 2 : 0) },
    scrollIntoView: true,
    userEvent: "input",
  });
  return true;
}

// ── Python and C++ ─────────────────────────────────────────────────────────

const words = (text: string, type: string, detail?: string): Completion[] =>
  text.trim().split(/\s+/).map((label) => ({ label, type, ...(detail ? { detail } : {}) }));

const snippet = (label: string, detail: string, template: string) =>
  snippetCompletion(template, { label, detail, type: "snippet", boost: 20 });

const PYTHON_OPTIONS: Completion[] = [
  snippet("for", "loop", "for ${i} in range(${n}):\n\t${}"),
  snippet("while", "loop", "while ${condition}:\n\t${}"),
  snippet("if", "decision", "if ${condition}:\n\t${}"),
  snippet("elif", "decision", "elif ${condition}:\n\t${}"),
  snippet("def", "function", "def ${name}(${}):\n\t"),
  snippet("class", "class", "class ${Name}:\n\tdef __init__(self${}):\n\t\t"),
  snippet("try", "handle an error", "try:\n\t${}\nexcept ${Exception} as error:\n\tprint(error)"),
  snippet("with open", "read a file", "with open(${\"data.txt\"}) as file:\n\t${for line in file:}"),
  ...words("and as assert async await break continue del else: except finally: from global import in is lambda nonlocal not or pass raise return yield", "keyword"),
  ...words("True False None self", "constant"),
  ...words("print input int float str bool list dict set tuple len range sum min max abs round sorted reversed enumerate zip map filter open type isinstance any all chr ord", "function"),
  ...words("ValueError TypeError IndexError KeyError ZeroDivisionError FileNotFoundError", "type"),
];

const PYTHON_MODULES: Record<string, Completion[]> = {
  math: words("sqrt pow floor ceil pi e sin cos tan log log10 exp factorial gcd hypot radians degrees inf", "function"),
  random: words("randint random choice shuffle sample uniform seed", "function"),
  np: words("array zeros ones arange linspace mean std sum min max sqrt dot reshape random where", "function"),
  plt: words("plot scatter bar hist xlabel ylabel title legend grid figure subplots savefig show tight_layout", "function"),
  pd: words("read_csv DataFrame Series concat merge to_datetime", "function"),
};
const PYTHON_METHODS = words(
  "append extend insert remove pop sort reverse index count clear copy keys values items get update split join strip lower upper replace find startswith endswith isdigit isalpha format read readlines write close",
  "method"
);

const STD_NAMES: [string, string, string][] = [
  ["cout", "variable", "print, iostream"], ["cin", "variable", "read, iostream"], ["cerr", "variable", "print errors"], ["endl", "constant", "new line"],
  ["string", "type", "text, string"], ["vector", "type", "list, vector"], ["map", "type", "pairs, map"], ["unordered_map", "type", "pairs"],
  ["set", "type", "unique values, set"], ["pair", "type", "two values"], ["queue", "type", "queue"], ["stack", "type", "stack"], ["array", "type", "array"],
  ["getline", "function", "read a line"], ["to_string", "function", "number to text"], ["stoi", "function", "text to int"], ["stod", "function", "text to double"],
  ["sort", "function", "algorithm"], ["max", "function", "algorithm"], ["min", "function", "algorithm"], ["swap", "function", "swap two values"], ["reverse", "function", "algorithm"], ["find", "function", "algorithm"],
  ["setprecision", "function", "iomanip"], ["fixed", "constant", "iomanip"], ["setw", "function", "iomanip"],
  ["unique_ptr", "type", "memory"], ["make_unique", "function", "memory"], ["ifstream", "type", "read files, fstream"], ["ofstream", "type", "write files, fstream"],
];
const CPP_OPTIONS: Completion[] = [
  snippet("for", "loop", "for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}"),
  snippet("foreach", "loop over a list", "for (const auto& ${item} : ${items}) {\n\t${}\n}"),
  snippet("while", "loop", "while (${condition}) {\n\t${}\n}"),
  snippet("do", "loop", "do {\n\t${}\n} while (${condition});"),
  snippet("if", "decision", "if (${condition}) {\n\t${}\n}"),
  snippet("else", "decision", "else {\n\t${}\n}"),
  snippet("switch", "decision", "switch (${value}) {\n\tcase ${1}:\n\t\t${}\n\t\tbreak;\n\tdefault:\n\t\tbreak;\n}"),
  snippet("main", "whole program", "int main() {\n\t${}\n\treturn 0;\n}"),
  snippet("class", "class", "class ${Name} {\npublic:\n\t${Name}() {}\n\nprivate:\n\t${}\n};"),
  snippet("struct", "record", "struct ${Name} {\n\t${}\n};"),
  snippet("#include", "header", "#include <${iostream}>"),
  ...words("int double float char bool void auto long short unsigned size_t", "type"),
  ...words("return break continue const using namespace new delete public private protected virtual override static template typename try catch throw this sizeof case default enum", "keyword"),
  ...words("true false nullptr", "constant"),
];
const CPP_METHODS = words(
  "push_back pop_back size empty begin end front back clear insert erase at find count substr length append c_str push pop top emplace_back resize first second fail ignore",
  "method"
);
const CPP_HEADERS = words("iostream string vector map set algorithm cmath iomanip fstream sstream cstdlib ctime queue stack array memory unordered_map", "text");

/** Names already used in the file, so students can reuse them without typos. */
function namesInFile(context: CompletionContext, from: number): Completion[] {
  const { doc } = context.state;
  const near = doc.sliceString(Math.max(0, context.pos - 60_000), context.pos + 60_000);
  const offset = Math.max(0, context.pos - 60_000);
  const code = near.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/.*|#(?!\s*include|\s*define).*|\/\*[\s\S]*?\*\//g, (s) => " ".repeat(s.length));
  const names = new Set<string>();
  for (const m of code.matchAll(/[A-Za-z_]\w+/g)) if (m.index + offset !== from) names.add(m[0]);
  return [...names].slice(0, 400).map((label) => ({ label, type: "variable", boost: 5 }));
}

function codeSource(language: "python" | "cpp"): CompletionSource {
  return (context): CompletionResult | null => {
    if (/string|comment/.test(syntaxTree(context.state).resolveInner(context.pos, -1).name)) return null;
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const dedupe = (options: Completion[]) => {
      const seen = new Set<string>();
      return options.filter((o) => !seen.has(o.label) && seen.add(o.label));
    };

    if (language === "cpp" && /^\s*#\s*include\s*<\w*$/.test(before)) {
      const from = context.pos - /\w*$/.exec(before)![0].length;
      return { from, options: CPP_HEADERS, validFor: /^\w*$/ };
    }

    const member = /(\w+|\)|\])(?:\.|->)(\w*)$/.exec(before);
    if (member && !/^\d/.test(member[1])) {
      const options = language === "python" ? PYTHON_MODULES[member[1]] ?? PYTHON_METHODS : CPP_METHODS;
      return { from: context.pos - member[2].length, options, validFor: /^\w*$/ };
    }

    const word = language === "cpp" ? context.matchBefore(/#\w*$|(?:std::)?\w*$/) : context.matchBefore(/[A-Za-z_]\w*$/);
    if (!word || (!context.explicit && word.text.length < 2) || /^\d/.test(word.text)) return null;
    // Naming something new: suggestions would only get in the way.
    if (language === "python" && /\b(?:def|class|for)\s+\w*$/.test(before)) return null;

    if (language === "python") {
      return { from: word.from, options: dedupe([...PYTHON_OPTIONS, ...namesInFile(context, word.from)]), validFor: /^\w*$/ };
    }
    const short = /using\s+namespace\s+std\s*;/.test(context.state.sliceDoc(0, Math.min(context.state.doc.length, 5000)));
    const std = STD_NAMES.flatMap(([name, type, detail]): Completion[] => {
      if (short && !word.text.startsWith("std::")) return [{ label: name, type, detail }];
      const full = { label: `std::${name}`, type, detail };
      return word.text.startsWith("std") ? [full] : [{ ...full, label: name, displayLabel: `std::${name}`, apply: `std::${name}` }];
    });
    return {
      from: word.from,
      options: dedupe([...CPP_OPTIONS, ...std, ...namesInFile(context, word.from).filter((o) => o.label !== "std")]),
      validFor: /^#?[\w:]*$/,
    };
  };
}

export function completionSourceFor(
  language: EditorLanguage,
  getData: () => EditorCompletionContext | undefined
): CompletionSource {
  return language === "latex" ? latexSource(getData) : codeSource(language);
}

// ── Keys ───────────────────────────────────────────────────────────────────

/** True when what is typed is already a whole word, so Enter means "new line". */
function wordIsComplete(state: EditorState): boolean {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  const typed = /\\?#?[\w:]*$/.exec(line.text.slice(0, head - line.from))?.[0] ?? "";
  const chosen = selectedCompletion(state);
  if (chosen?.type === "snippet" && chosen.label === typed) return false;
  return Boolean(typed) && currentCompletions(state).some((o) => o.label === typed && o.type !== "snippet" && !o.apply);
}

/** Accepts a suggestion, moves to the next indent stop, or indents the lines. */
export function pressTab(view: EditorView): boolean {
  if (acceptCompletion(view)) return true;
  const { state } = view;
  if (state.readOnly) return false;
  const ranges = state.selection.ranges;
  const inText = ranges.every((r) => r.empty && state.sliceDoc(state.doc.lineAt(r.head).from, r.head).trim());
  if (!inText) return indentMore(view);
  const unit = getIndentUnit(state);
  view.dispatch(
    state.changeByRange((range) => {
      const column = range.head - state.doc.lineAt(range.head).from;
      const insert = " ".repeat(unit - (column % unit));
      return { changes: { from: range.head, insert }, range: range.extend(range.head + insert.length, range.head + insert.length) };
    }),
    { scrollIntoView: true, userEvent: "input.indent" }
  );
  return true;
}

export function editingKeys(getLanguage: () => EditorLanguage): KeyBinding[] {
  return [
    ...completionKeymap.filter((k) => k.key !== "Enter"),
    {
      key: "Enter",
      run: (view) => {
        if (completionStatus(view.state) === "active") {
          if (!wordIsComplete(view.state) && acceptCompletion(view)) return true;
          closeCompletion(view);
        }
        if (view.state.readOnly) return false;
        if (getLanguage() === "latex" && (closeEnvironment(view) || continueList(view))) return true;
        return insertNewlineAndIndent(view);
      },
    },
    {
      key: "Tab",
      run: pressTab,
      shift: indentLess,
    },
  ];
}
