import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Compartment, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef } from "react";
import { nameOf } from "../../project/files.ts";
import { painted } from "./Editor.tsx";
import { others, setOthers } from "./others.ts";

/** Where someone is writing. */
export type Pen = { name: string; colour: string; at: number };

/** Shows a text that changes by itself, and keeps the place where someone writes in view. */
export function Reader({ path, text, pen }: { path: string; text: string; pen: Pen | null }) {
  const place = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const language = useRef(new Compartment());

  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: place.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(), painted, drawSelection(), others, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, language.current.of([]),
          EditorView.contentAttributes.of({ "aria-label": `The text of ${path}`, tabindex: "0" }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
  }, []);

  useEffect(() => {
    const found = LanguageDescription.matchFilename(languages, nameOf(path));
    void found?.load().then((support) => view.current?.dispatch({ effects: language.current.reconfigure(support) })).catch(() => {});
  }, [path]);

  const { name, colour, at } = pen ?? {};
  useLayoutEffect(() => {
    const editor = view.current!;
    const old = editor.state.doc.toString();
    // Only what differs, so that the rest keeps its place and colours.
    let from = 0;
    const most = Math.min(old.length, text.length);
    while (from < most && old.charCodeAt(from) === text.charCodeAt(from)) from++;
    let end = 0;
    while (end < most - from && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
    const moved = at === undefined ? null : Math.min(at, text.length);
    editor.dispatch({
      changes: old === text ? undefined : { from, to: old.length - end, insert: text.slice(from, text.length - end) },
      effects: [
        setOthers.of(moved === null ? [] : [{ site: "pen", name: name!, colour: colour!, anchor: moved, head: moved }]),
        ...(moved === null ? [] : [EditorView.scrollIntoView(moved, { y: "nearest", yMargin: 80 })]),
      ],
    });
  }, [text, name, colour, at]);

  return <div className="editor" ref={place} />;
}
