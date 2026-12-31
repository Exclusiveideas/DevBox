import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, undo } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { endingOf, nameOf } from "../../project/files.ts";
import type { Wrong } from "../../project/wrong.ts";
import { mistakes, setMistake } from "./mistakes.ts";
import { others, setOthers, type Other } from "./others.ts";
import type { Edit } from "./tidy.ts";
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

export const painted = syntaxHighlighting(colours);

const words = {
  Find: "Find in this file", Replace: "Replace with", next: "Next", previous: "Previous", all: "Select all",
  "match case": "Match case", regexp: "Pattern", "by word": "Whole words", replace: "Replace", "replace all": "Replace all", close: "Close search",
};

export type Jump = { path: string; line: number; column?: number; id: number };

/** Lets a button outside the editor change the text, as if it were typed. */
export type Hand = { text: () => string; edit: (edits: Edit[]) => void; undo: () => void };

type Props = {
  wrong: Wrong | null; hand: RefObject<Hand | null>; onTidy: () => void;
  work: Workspace; project: string; path: string; wrap: boolean; /** Doesn't take the keyboard, as other things are on the page too. */ quiet?: boolean; jump: Jump | null;
  onRun: () => void; onSearch: () => void;
};

/**
 * Each file has its own text, cursor and undo history. The file's key is part of that state,
 * so whatever is typed always goes to the file it was typed in, however fast people switch.
 */
export function Editor({ work, project, path, wrap, quiet, jump, wrong, hand, onRun, onSearch, onTidy }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const states = useRef(new Map<string, { state: EditorState; top: number }>());
  const key = work.keyOf(path);
  const now = useRef({ path, key, wrap, onRun, onSearch, onTidy });
  now.current = { path, key, wrap, onRun, onSearch, onTidy };

  /** Tells the others where the cursor is. */
  const point = () => {
    const { live } = work;
    const file = live?.room.file(now.current.key);
    const { state } = view.current!;
    if (!file || file.text.length !== state.doc.length) return;
    const { anchor, head } = state.selection.main;
    live!.here({ file: file.id, from: file.text.anchor(anchor), to: file.text.anchor(head) });
  };

  /** Everyone else who is in this file, and where. */
  const draw = () => {
    const { live } = work;
    const file = live?.room.file(now.current.key);
    const here: Other[] = [];
    if (live && file)
      for (const [site, { file: at, from, to }] of live.doing) {
        if (at !== file.id) continue;
        const [anchor, head] = [file.text.whereIs(from), file.text.whereIs(to)];
        if (anchor === null || head === null || Math.max(anchor, head) > view.current!.state.doc.length) continue;
        here.push({ site, name: live.room.nameOf(site), colour: work.colours.for(site, live.people), anchor, head });
      }
    view.current!.dispatch({ effects: setOthers.of(here) });
  };

  const make = (at: string, id: string): EditorState => {
    const owner: Extension = [
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((one) => one.annotation(elsewhere))) {
          const edits: { from: number; to: number; insert: string }[] = [];
          update.changes.iterChanges((from, to, _from, _to, insert) => edits.push({ from, to, insert: insert.toString() }));
          work.type(project, id, update.state.doc.toString(), edits);
        }
        if (update.selectionSet || update.docChanged) point();
      }),
      EditorState.transactionFilter.of((one) =>
        one.docChanged && !one.annotation(elsewhere) && one.newDoc.length > one.startState.doc.length && !work.fits(one.newDoc.length) ? [] : one),
      others,
    ];
    return EditorState.create({
      doc: String(work.files.get(at) ?? ""),
      extensions: [
        owner, mistakes,
        keymap.of([
          { key: "Mod-Enter", run: () => (now.current.onRun(), true) },
          { key: "Shift-Alt-f", run: () => (now.current.onTidy(), true) },
          { key: "Mod-s", run: () => true },
          { key: "Mod-Shift-f", run: () => (now.current.onSearch(), true) },
        ]),
        lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), foldGutter({ openText: "⌄", closedText: "›" }), drawSelection(), dropCursor(),
        EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2), indentUnit.of(endingOf(at) === "py" ? "    " : "  "), indentOnInput(),
        painted, bracketMatching(), closeBrackets(), autocompletion(), rectangularSelection(), highlightActiveLine(), highlightSelectionMatches(),
        search({ top: true }), EditorState.phrases.of(words),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab]),
        EditorView.contentAttributes.of(() => ({ "aria-label": `The text of ${now.current.path}`, spellcheck: "false", autocapitalize: "off", autocorrect: "off" })),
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
    hand.current = {
      text: () => editor.state.doc.toString(),
      edit: (edits) => editor.dispatch({ changes: edits, userEvent: "input.tidy", annotations: isolateHistory.of("full"), scrollIntoView: true }),
      undo: () => void undo(editor),
    };
    const off = work.onText(({ path: at, key: id, elsewhere: other, patches }) => {
      if (!other) return;
      const text = at === null ? undefined : work.files.get(at);
      const change = (doc: number): TransactionSpec[] => [
        ...(patches?.map((patch) => ({ changes: patch, sequential: true })) ?? (typeof text === "string" ? [{ changes: { from: 0, to: doc, insert: text } }] : [])),
        // Undo takes back what you did, never what someone else did.
        { annotations: [elsewhere.of(true), Transaction.addToHistory.of(!patches)] },
      ];
      if (id !== now.current.key) {
        const known = states.current.get(id);
        if (known && patches) known.state = known.state.update(...change(0)).state;
        else states.current.delete(id);
        return;
      }
      if (!patches && (typeof text !== "string" || text === editor.state.doc.toString())) return;
      editor.dispatch(...change(editor.state.doc.length));
      // The two should never differ. If they ever do, what's kept is right.
      if (typeof text === "string" && text.length !== editor.state.doc.length)
        editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, annotations: elsewhere.of(true) });
    });
    work.onHere = draw;
    return () => {
      off();
      hand.current = null;
      work.onHere = () => {};
      work.live?.here({ file: null, from: null, to: null });
      editor.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const editor = view.current!;
    const known = states.current.get(key);
    const fresh = known && known.state.doc.toString() === work.files.get(path) ? known : null;
    editor.setState(fresh?.state ?? make(path, key));
    editor.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
    editor.scrollDOM.scrollTop = fresh?.top ?? 0;
    if (!fresh) colour(path);
    if (!quiet && matchMedia("(hover: hover)").matches) editor.focus();
    draw();
    point();
    return () => void states.current.set(key, { state: editor.state, top: editor.scrollDOM.scrollTop });
  }, [key, project]);

  // Someone moved the file, and its new name can mean another language.
  const named = useRef(path);
  useEffect(() => {
    if (named.current !== path) colour(path);
    named.current = path;
  }, [path]);

  useEffect(() => {
    view.current!.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap]);

  useEffect(() => view.current!.dispatch({ effects: setMistake.of(wrong) }), [wrong, key]);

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
