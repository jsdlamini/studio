// A star beside every citation whose paper the researcher has not reviewed.
import { RangeSetBuilder, StateEffect, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** Sent when the list of papers waiting for review changes. */
export const refreshStars = StateEffect.define<null>();

class Star extends WidgetType {
  constructor(readonly open: () => void) { super(); }
  eq() { return true; }
  toDOM() {
    const star = document.createElement("button");
    star.type = "button";
    star.className = "studio-cite-star";
    star.textContent = "★";
    star.title = "Not reviewed yet. Click to check this paper.";
    star.setAttribute("aria-label", star.title);
    star.onmousedown = (e) => e.preventDefault();
    star.onclick = this.open;
    return star;
  }
  ignoreEvent() { return true; }
}

export function citeStars(keys: () => ReadonlySet<string>, open: () => void): Extension {
  const draw = (view: EditorView): DecorationSet => {
    const found = new RangeSetBuilder<Decoration>();
    const waiting = keys();
    if (!waiting.size) return found.finish();
    const star = Decoration.widget({ widget: new Star(open), side: 1 });
    for (const { from, to } of view.visibleRanges) {
      for (const m of view.state.sliceDoc(from, to).matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^{}]*)\}/g)) {
        let at = from + m.index + m[0].length - 1 - m[1].length;
        for (const part of m[1].split(",")) {
          if (waiting.has(part.trim())) found.add(at + part.trimEnd().length, at + part.trimEnd().length, star);
          at += part.length + 1;
        }
      }
    }
    return found.finish();
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = draw(view); }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(refreshStars)))) this.decorations = draw(u.view);
      }
    },
    { decorations: (plugin) => plugin.decorations }
  );
}
