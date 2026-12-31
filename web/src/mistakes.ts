import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { useEffect, useState } from "react";
import { endingOf } from "../../project/files.ts";
import { whatRuns } from "../../project/what-runs.ts";
import { wrongIn, type Wrong } from "../../project/wrong.ts";
import type { Runner } from "./run.ts";
import type { Workspace } from "./workspace.ts";

/** Nobody wants to hear about a line they're in the middle of. */
const patience = 900;
/** But once it's right again, the mark should go at once. */
const relief = 150;

/** The first mistake in the open file. */
export function useMistake(work: Workspace, runner: Runner, path: string | null): Wrong | null {
  const [found, setFound] = useState<{ key: string; wrong: Wrong } | null>(null);
  const key = `${work.about?.id} ${work.era} ${path}`;
  useEffect(() => {
    if (!path) return;
    let timer = 0;
    let wrong: Wrong | null = null;
    const set = (next: Wrong | null) => {
      wrong = next;
      setFound(next && { key, wrong: next });
    };
    const look = () => {
      const text = work.files.get(path);
      if (typeof text !== "string") return;
      if (endingOf(path) !== "py") return set(wrongIn(path, text));
      if (text.length < 200_000 && whatRuns(work.files, path, null)?.kind === "py") runner.check(path, text);
    };
    runner.onPython = (at, source, next) => at === path && work.files.get(path) === source && set(next);
    timer = window.setTimeout(look, relief);
    const off = work.onText(({ path: at }) => {
      if (at !== path) return;
      clearTimeout(timer);
      timer = window.setTimeout(look, wrong ? relief : patience);
    });
    return () => {
      off();
      clearTimeout(timer);
      runner.onPython = () => {};
    };
  }, [key]);
  return found?.key === key ? found.wrong : null;
}

export const setMistake = StateEffect.define<Wrong | null>();

const line = Decoration.line({ class: "wrong-line" });
const spot = Decoration.mark({ class: "wrong-spot" });

/** Underlines the place. */
export const mistakes = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, change) {
    let next = marks.map(change.changes);
    for (const effect of change.effects) {
      if (!effect.is(setMistake)) continue;
      const wrong = effect.value;
      const { doc } = change.state;
      if (!wrong || wrong.line > doc.lines) {
        next = Decoration.none;
        continue;
      }
      const at = doc.line(wrong.line);
      let from = Math.min(at.to, at.from + wrong.column - 1);
      // At the end of a line there's nothing to underline, so the last letter stands in.
      if (from === at.to && from > at.from) from--;
      const word = /^\w+/.exec(doc.sliceString(from, Math.min(at.to, from + 40)))?.[0].length ?? 1;
      const to = Math.min(at.to, from + word);
      next = Decoration.set([line.range(at.from), ...(to > from ? [spot.range(from, to)] : [])]);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
