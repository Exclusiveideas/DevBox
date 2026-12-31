import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";

/** Someone else in this file. What they selected goes from `anchor` to `head`, and the cursor is at `head`. */
export type Other = { site: string; name: string; colour: string; anchor: number; head: number };

export const setOthers = StateEffect.define<Other[]>();

class Cursor extends WidgetType {
  readonly other: Other;
  constructor(other: Other) {
    super();
    this.other = other;
  }
  override eq({ other }: Cursor) {
    const mine = this.other;
    return other.site === mine.site && other.name === mine.name && other.colour === mine.colour && other.head === mine.head;
  }
  override toDOM(view: EditorView) {
    const cursor = document.createElement("span");
    cursor.className = "other";
    cursor.setAttribute("aria-hidden", "true");
    cursor.style.setProperty("--of", this.other.colour);
    // On the first line there's no space above, so the name goes below.
    cursor.dataset.name = this.other.name;
    if (view.state.doc.lineAt(Math.min(this.other.head, view.state.doc.length)).number === 1) cursor.classList.add("low");
    return cursor;
  }
  override ignoreEvent() {
    return true;
  }
}

function decorate(others: Other[]): DecorationSet {
  const marks: Range<Decoration>[] = [];
  for (const other of others) {
    const [from, to] = [Math.min(other.anchor, other.head), Math.max(other.anchor, other.head)];
    if (from < to) marks.push(Decoration.mark({ class: "other-picked", attributes: { style: `--of: ${other.colour}` } }).range(from, to));
    marks.push(Decoration.widget({ widget: new Cursor(other), side: 1 }).range(other.head));
  }
  return Decoration.set(marks, true);
}

/** Draws the others' cursors, and moves them along with the text until they say where they are. */
export const others = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(shown, change) {
    for (const effect of change.effects) if (effect.is(setOthers)) return decorate(effect.value);
    return shown.map(change.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});
