// Shows which words in the text have a comment or a suggested change, and
// offers to add one to the words that are selected.
import { EditorState, StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, showTooltip, type DecorationSet, type Tooltip } from "@codemirror/view";

export type Mark = { id: number; from: number; to: number; kind: "comment" | "change"; title: string; active: boolean };

export const setMarks = StateEffect.define<Mark[]>();
/** Sent when the button over a selection should come or go. */
export const offerComments = StateEffect.define<boolean>();

type Marks = { list: Mark[]; shown: DecorationSet };
const draw = (list: Mark[]): Marks => ({
  list,
  shown: Decoration.set(
    list.filter((m) => m.from < m.to).map((m) =>
      Decoration.mark({
        class: `studio-note studio-note-${m.kind}${m.active ? " studio-note-active" : ""}`,
        attributes: { "data-note": String(m.id), title: m.title },
      }).range(m.from, m.to)
    ),
    true
  ),
});

const marksField = StateField.define<Marks>({
  create: () => draw([]),
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) return draw(e.value.filter((m) => m.to <= tr.state.doc.length));
    if (!tr.docChanged) return marks;
    // Text typed at either end of the words does not become part of them.
    return {
      list: marks.list.map((m) => {
        const from = tr.changes.mapPos(m.from, 1);
        return { ...m, from, to: Math.max(from, tr.changes.mapPos(m.to, -1)) };
      }),
      shown: marks.shown.map(tr.changes),
    };
  },
  provide: (f) => EditorView.decorations.from(f, (m) => m.shown),
});

export const marksIn = (state: EditorState): Mark[] => state.field(marksField, false)?.list ?? [];

export function commentMarks({ onOpen, onAdd, offered }: { onOpen: (id: number) => void; onAdd: () => void; offered: () => boolean }): Extension {
  const button = (state: EditorState): Tooltip | null => {
    const { from, to, head } = state.selection.main;
    if (from === to || !offered() || !state.sliceDoc(from, to).trim()) return null;
    return {
      pos: head,
      above: head === from,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "studio-note-add";
        const add = document.createElement("button");
        add.type = "button";
        add.textContent = "Comment or suggest";
        // Keeps the selection while the button is pressed.
        add.onmousedown = (e) => e.preventDefault();
        add.onclick = onAdd;
        dom.append(add);
        return { dom };
      },
    };
  };
  return [
    marksField,
    StateField.define<Tooltip | null>({
      create: button,
      update: (now, tr) => (tr.selection || tr.docChanged || tr.effects.some((e) => e.is(offerComments)) ? button(tr.state) : now),
      provide: (f) => showTooltip.from(f),
    }),
    EditorView.domEventHandlers({
      click: (event) => {
        const id = (event.target as HTMLElement).closest?.("[data-note]")?.getAttribute("data-note");
        if (id) onOpen(Number(id));
        return false;
      },
    }),
  ];
}
