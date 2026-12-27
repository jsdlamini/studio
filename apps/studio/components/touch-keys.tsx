"use client";

// A row of keys above the phone keyboard, for the characters that code and
// LaTeX need all the time and phone keyboards hide two taps away.
import { insertBracket } from "@codemirror/autocomplete";
import { cursorCharLeft, cursorCharRight, redo, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type { PointerEvent } from "react";
import type { EditorLanguage } from "@/lib/latex-completion";
import { pressTab } from "@/lib/editor-support";
import css from "./editor-tools.module.css";

const KEYS: Record<EditorLanguage, string[]> = {
  python: ["(", ")", ":", "\"", "=", "[", "]", "_", "#", "+", "-", "*", "/", "%", "<", ">", "{", "}", "'", "."],
  cpp: ["{", "}", "(", ")", ";", "<", ">", "\"", "=", "[", "]", "#", "+", "-", "*", "/", "&", "|", "!", "_", ":"],
  latex: ["\\", "{", "}", "$", "_", "^", "&", "[", "]", "%", "=", "+", "-", "~"],
};

export function TouchKeys({ getView, language, onDone }: { getView: () => EditorView | null; language: EditorLanguage; onDone?: () => void }) {
  // Keep the keyboard open: a normal tap would take the focus away.
  const hold = (event: PointerEvent | React.MouseEvent) => event.preventDefault();
  const act = (command: (view: EditorView) => unknown) => () => {
    const view = getView();
    if (!view || view.state.readOnly) return;
    command(view);
    view.focus();
  };
  const type = (text: string) =>
    act((view) => {
      const pair = insertBracket(view.state, text);
      view.dispatch(pair ?? view.state.update(view.state.replaceSelection(text), { userEvent: "input.type", scrollIntoView: true }));
    });
  const key = (label: string, name: string, run: () => void, wide = false) => (
    <button key={name} type="button" className={wide ? `${css.key} ${css.keyWide}` : css.key} aria-label={name} onPointerDown={hold} onMouseDown={hold} onClick={run}>
      {label}
    </button>
  );
  return (
    <div className={css.keys} role="toolbar" aria-label="Extra keys">
      <div className={css.keyScroll}>
        {key("Tab", "Tab", act(pressTab), true)}
        {KEYS[language].map((k) => key(k, k, type(k)))}
        {key("←", "Move left", act(cursorCharLeft))}
        {key("→", "Move right", act(cursorCharRight))}
        {key("Undo", "Undo", act(undo), true)}
        {key("Redo", "Redo", act(redo), true)}
      </div>
      {onDone ? <button type="button" className={css.keyDone} onClick={() => { getView()?.contentDOM.blur(); onDone(); }}>Done</button> : null}
    </div>
  );
}
