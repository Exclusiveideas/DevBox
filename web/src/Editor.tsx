import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useLayoutEffect, useRef } from "react";
import { endingOf, nameOf } from "../../project/files.ts";
import type { Workspace } from "./workspace.ts";

const elsewhere = Annotation.define<boolean>();
const language = new Compartment();
const wrapping = new Compartment();

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], color: "var(--s-word)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "var(--s-text)" },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: "var(--s-number)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName)), t.macroName], color: "var(--s-name)" },
  { tag: [t.typeName, t.className, t.namespace, t.attributeName, t.self], color: "var(--s-type)" },
  { tag: [t.tagName, t.heading, t.labelName], color: "var(--s-tag)" },
  { tag: [t.comment, t.meta, t.processingInstruction], color: "var(--s-note)" },
  { tag: [t.link, t.url], textDecoration: "underline" },
  { tag: t.heading, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.invalid, color: "var(--bad)" },
]);

const words = {
  Find: "Find in this file", Replace: "Replace with", next: "Next", previous: "Previous", all: "Select all",
  "match case": "Match case", regexp: "Pattern", "by word": "Whole words", replace: "Replace", "replace all": "Replace all", close: "Close search",
};

export type Jump = { path: string; line: number; column?: number; id: number };

type Props = {
  work: Workspace; project: string; path: string; wrap: boolean; jump: Jump | null;
  onRun: () => void; onSearch: () => void;
};

/**
 * Each file has its own text, cursor and undo history. The path is part of that state, so
 * whatever is typed always goes to the file it was typed in, however fast people switch.
 */
export function Editor({ work, project, path, wrap, jump, onRun, onSearch }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const states = useRef(new Map<string, { state: EditorState; top: number }>());
  const now = useRef({ path, wrap, onRun, onSearch });
  now.current = { path, wrap, onRun, onSearch };

  const make = (at: string): EditorState => {
    const owner: Extension = EditorView.updateListener.of((update) => {
      if (update.docChanged && !update.transactions.some((one) => one.annotation(elsewhere))) work.type(project, at, update.state.doc.toString());
    });
    return EditorState.create({
      doc: String(work.files.get(at) ?? ""),
      extensions: [
        owner,
        keymap.of([
          { key: "Mod-Enter", run: () => (now.current.onRun(), true) },
          { key: "Mod-s", run: () => true },
          { key: "Mod-Shift-f", run: () => (now.current.onSearch(), true) },
        ]),
        lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter({ openText: "⌄", closedText: "›" }), drawSelection(), dropCursor(),
        EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), indentUnit.of(endingOf(at) === "py" ? "    " : "  "), indentOnInput(),
        syntaxHighlighting(colours), bracketMatching(), closeBrackets(), autocompletion(), rectangularSelection(), highlightActiveLine(), highlightSelectionMatches(),
        search({ top: true }), EditorState.phrases.of(words),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
        EditorView.contentAttributes.of({ "aria-label": `The text of ${at}`, spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
        language.of([]), wrapping.of(now.current.wrap ? EditorView.lineWrapping : []),
      ],
    });
  };

  const colour = (at: string) => {
    const found = LanguageDescription.matchFilename(languages, nameOf(at));
    void found?.load().then((support) => {
      const editor = view.current;
      if (editor && now.current.path === at) editor.dispatch({ effects: language.reconfigure(support) });
    }).catch(() => {}); // offline: the text is plain, and still works
  };

  useLayoutEffect(() => {
    const editor = new EditorView({ parent: place.current!, state: EditorState.create() });
    view.current = editor;
    const off = work.onText((at, other) => {
      if (!other) return;
      const text = work.files.get(at);
      if (at !== now.current.path) return void states.current.delete(at);
      if (typeof text !== "string" || text === editor.state.doc.toString()) return;
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, annotations: elsewhere.of(true) });
    });
    return () => {
      off();
      editor.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const editor = view.current!;
    const known = states.current.get(path);
    const fresh = known && known.state.doc.toString() === work.files.get(path) ? known : null;
    editor.setState(fresh?.state ?? make(path));
    editor.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
    editor.scrollDOM.scrollTop = fresh?.top ?? 0;
    if (!fresh) colour(path);
    if (matchMedia("(hover: hover)").matches) editor.focus();
    return () => void states.current.set(path, { state: editor.state, top: editor.scrollDOM.scrollTop });
  }, [path, project]);

  useEffect(() => {
    view.current!.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap]);

  useEffect(() => {
    if (!jump || jump.path !== path) return;
    const editor = view.current!;
    const line = editor.state.doc.line(Math.min(Math.max(1, jump.line), editor.state.doc.lines));
    const at = Math.min(line.to, line.from + Math.max(0, (jump.column ?? 1) - 1));
    editor.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
    editor.focus();
  }, [jump, path]);

  return <div className="editor" ref={place} />;
}
