import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { unifiedMergeView } from "@codemirror/merge";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { nameOf, same, type Files } from "../../project/files.ts";
import { Dialog } from "./Dialogs.tsx";
import { painted } from "./Editor.tsx";
import type { Version } from "./versions.ts";
import type { Workspace } from "./workspace.ts";

const names = (list: string[]) => (list.length > 2 ? `${nameOf(list[0]!)} and ${list.length - 1} more` : list.map(nameOf).join(" and "));

/** Which files are different in the second list. */
const changes = (before: Version["files"], after: Version["files"]) => {
  const pieces = new Map(before.map(({ path, piece }) => [path, piece]));
  const changed = after.filter(({ path, piece }) => pieces.get(path) !== piece).map(({ path }) => path);
  const still = new Set(after.map(({ path }) => path));
  return [...changed, ...before.filter(({ path }) => !still.has(path)).map(({ path }) => path)];
};

const clock = (time: number) => new Date(time).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayOf = (time: number) => {
  const start = (when: number) => new Date(when).setHours(0, 0, 0, 0);
  const days = Math.round((start(Date.now()) - start(time)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Date(time).toLocaleDateString("en", { day: "numeric", month: "long", ...(days > 300 ? { year: "numeric" } : {}) });
};
const atOf = (time: number) => {
  const day = dayOf(time);
  return `${clock(time)} ${/^\w+$/.test(day) ? day.toLowerCase() : `on ${day}`}`;
};

export function VersionsDialog({ work, onBack, onCopy, onClose }: {
  work: Workspace; onBack: (files: Files, when: string) => void; onCopy: (files: Files) => void; onClose: () => void;
}) {
  const [list, setList] = useState<Version[] | null>(null);
  const [chosen, setChosen] = useState<Version | null>(null);
  const [files, setFiles] = useState<Files | null>(null);
  const [path, setPath] = useState<string | null>(null);
  /** The project when this opened. Others may be changing it, and what you compare with should stand still. */
  const now = useRef(new Map(work.files)).current;
  const { id } = work.about!;

  useEffect(() => {
    work.keep.versions.list(id).then((all) => (setList(all), setChosen(all[0] ?? null)), () => setList([]));
  }, [id]);
  useEffect(() => {
    let here = true;
    setFiles(null);
    if (chosen) work.keep.versions.files(chosen).then((found) => here && setFiles(found), () => here && setFiles(new Map()));
    return () => void (here = false);
  }, [chosen]);

  const different = useMemo(() => (files ? [...new Set([...files.keys(), ...now.keys()])].filter((one) => !same(files.get(one), now.get(one))) : []), [files]);
  const shown = path && different.includes(path) ? path : different.includes(work.about!.active ?? "") ? work.about!.active! : (different[0] ?? null);
  const whole = files && chosen && files.size === chosen.files.length;
  const then = shown === null ? undefined : files?.get(shown);
  const today = shown === null ? undefined : now.get(shown);

  return (
    <Dialog title="Earlier versions" large onClose={onClose}>
      {!list ? <p className="slowly">Getting the versions</p> : !list.length ? (
        <p className="way">There's nothing to go back to yet. DevBox keeps a version by itself when you start changing a project, and every few minutes while you go on.</p>
      ) : (
        <div className="versions">
          <ol aria-label="Versions">
            {list.map((version, n) => {
              const older = list[n + 1];
              return (
                <li key={version.time}>
                  {(!n || dayOf(list[n - 1]!.time) !== dayOf(version.time)) && <h3>{dayOf(version.time)}</h3>}
                  <button aria-pressed={version === chosen} onClick={() => setChosen(version)}>
                    <b>{clock(version.time)}</b><span>{older ? names(changes(older.files, version.files)) : "The oldest one"}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <section aria-label="What was different">
            {!files ? <p className="slowly">Getting this version</p> : !whole ? <p>This version can't be read any more. Choose another one.</p> : !shown ? <p>This is the same as the project now.</p> : (
              <>
                <p>Going back to {atOf(chosen!.time)} would take out <del>what's crossed out</del> and bring back <ins>what's underlined</ins>.{work.live && " It changes the project for everyone in it."}</p>
                <div className="way-go">
                  <button className="run" onClick={() => onBack(files, atOf(chosen!.time))}>Go back to this version</button>
                  <button className="plain" onClick={() => onCopy(files)}>Open it as a copy</button>
                </div>
                <div className="tabs" role="group" aria-label="Files that differ">
                  {different.map((one) => (
                    <div key={one} className={`tab${one === shown ? " on" : ""}`}><button title={one} aria-pressed={one === shown} onClick={() => setPath(one)}>{nameOf(one)}{!now.has(one) ? <small> comes back</small> : !files.has(one) ? <small> goes away</small> : null}</button></div>
                  ))}
                </div>
                {typeof (then ?? "") === "string" && typeof (today ?? "") === "string"
                  ? <Difference key={`${chosen!.time} ${shown}`} path={shown} then={(then as string) ?? ""} now={(today as string) ?? ""} />
                  : <p className="empty">{nameOf(shown)} isn't text, so there's nothing to compare here.</p>}
              </>
            )}
          </section>
        </div>
      )}
      <p className="fine">Going back keeps a version of how things are now, so you can always return. Versions are kept on this device only, closer together for recent work and one a day after that. If the browser runs out of space, they go before your projects do.</p>
    </Dialog>
  );
}

/** What going back would do to one file. */
function Difference({ path, then, now }: { path: string; then: string; now: string }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const language = new Compartment();
    const editor = new EditorView({
      parent: place.current!,
      state: EditorState.create({
        doc: then,
        extensions: [
          lineNumbers(), painted, language.of([]), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping,
          unifiedMergeView({ original: now.replace(/\r\n?/g, "\n"), mergeControls: false, gutter: false, collapseUnchanged: { margin: 3, minSize: 6 }, diffConfig: { scanLimit: 1000, timeout: 300 } }),
          EditorState.phrases.of({ "$ unchanged lines": "$ lines that stay the same" }),
          EditorView.contentAttributes.of({ "aria-label": `What would change in ${path}`, tabindex: "0" }),
        ],
      }),
    });
    void LanguageDescription.matchFilename(languages, nameOf(path))?.load().then((support) => editor.dispatch({ effects: language.reconfigure(support) })).catch(() => {});
    return () => editor.destroy();
  }, []);
  return <div className="editor difference" ref={place} />;
}
