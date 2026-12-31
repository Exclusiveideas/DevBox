import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { folderOf, nameOf, rows, wrongWith, type Files } from "../../project/files.ts";
import { search } from "../../project/search.ts";
import { Close, Down, More, Pen, Plus, Right, Trash, Upload } from "./icons.tsx";

type Props = {
  files: Files; active: string | null; finder: RefObject<HTMLInputElement | null>;
  onOpen: (path: string, line?: number, column?: number) => void;
  onNew: (path: string) => void; onMove: (from: string, to: string) => void; onDelete: (place: string) => void; onUpload: (files: File[]) => void;
};

/** A name being typed: a new file in a folder, or a new name for something. */
type Naming = { at: string; from: string | null };

export function FileList({ files, active, finder, onOpen, onNew, onMove, onDelete, onUpload }: Props) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [naming, setNaming] = useState<Naming | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const all = rows(files, closed);

  const toggle = (path: string) => {
    const next = new Set(closed);
    if (!next.delete(path)) next.add(path);
    setClosed(next);
  };
  const begin = (at: string) => {
    const next = new Set(closed);
    next.delete(at.replace(/\/$/, ""));
    setClosed(next);
    setMenu(null);
    setNaming({ at, from: null });
  };
  const keys = (event: KeyboardEvent, path: string, folder: boolean) => {
    const here = event.currentTarget as HTMLElement;
    const step = (by: number) => {
      const buttons = [...list.current!.querySelectorAll<HTMLElement>("[data-row]")];
      buttons[buttons.indexOf(here) + by]?.focus();
    };
    if (event.key === "ArrowDown") step(1);
    else if (event.key === "ArrowUp") step(-1);
    else if (event.key === "ArrowRight" && folder && closed.has(path)) toggle(path);
    else if (event.key === "ArrowLeft" && folder && !closed.has(path)) toggle(path);
    else if (event.key === "F2") setNaming({ at: folderOf(path), from: path });
    else if (event.key === "Delete" || (event.key === "Backspace" && event.metaKey)) onDelete(path);
    else return;
    event.preventDefault();
  };

  useEffect(() => {
    if (!menu) return;
    const away = (event: Event) => {
      if (event instanceof globalThis.KeyboardEvent ? event.key === "Escape" : !(event.target as Element).closest(".row-menu, .row-more")) setMenu(null);
    };
    addEventListener("pointerdown", away);
    addEventListener("keydown", away);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", away);
    };
  }, [menu]);

  const typing = (depth: number, key: string) =>
    naming && (
      <NameField key={key} depth={depth} files={files} naming={naming}
        onDone={(path) => {
          setNaming(null);
          if (path === null || path === naming.from) return;
          if (naming.from === null) onNew(path);
          else onMove(naming.from, path);
        }}
      />
    );

  return (
    <section className="files" aria-label="Files">
      <div className="files-top">
        <div className="find">
          <input ref={finder} type="search" value={words} placeholder="Find in files" aria-label="Find in files" onChange={(event) => setWords(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setWords("")} />
          {words && <button className="quiet" onClick={() => setWords("")} aria-label="Clear the search"><Close /></button>}
        </div>
        <button className="quiet" onClick={() => begin("")} title="New file"><Plus /><span className="unseen">New file</span></button>
        <button className="quiet" onClick={() => picker.current!.click()} title="Add files from this device"><Upload /><span className="unseen">Add files from this device</span></button>
        <input ref={picker} type="file" multiple hidden onChange={(event) => {
          onUpload([...event.target.files!]);
          event.target.value = "";
        }} />
      </div>
      {words.trim() ? <Results files={files} words={words} onOpen={onOpen} /> : (
        <div className="rows" ref={list}>
          {naming?.from === null && naming.at === "" && typing(0, "new")}
          {all.map(({ path, name, depth, folder }) => {
            if (naming?.from === path) return typing(depth, path);
            return (
              <div key={path + (folder ? "/" : "")}>
                <div className={`row${path === active ? " on" : ""}`} style={{ "--depth": depth } as React.CSSProperties}>
                  <button data-row className="row-name" onKeyDown={(event) => keys(event, path, folder)} aria-expanded={folder ? !closed.has(path) : undefined}
                    aria-current={path === active || undefined} onClick={() => (folder ? toggle(path) : onOpen(path))} onDoubleClick={() => !folder && setNaming({ at: folderOf(path), from: path })}>
                    {folder ? closed.has(path) ? <Right /> : <Down /> : null}
                    <span>{name}</span>
                  </button>
                  <button className="quiet row-more" aria-label={`More for ${name}`} aria-expanded={menu === path} onClick={() => setMenu(menu === path ? null : path)}><More /></button>
                </div>
                {menu === path && (
                  <div className="row-menu">
                    {folder && <button onClick={() => begin(`${path}/`)}><Plus />New file in here</button>}
                    <button onClick={() => (setMenu(null), setNaming({ at: folderOf(path), from: path }))}><Pen />Rename or move</button>
                    <button onClick={() => (setMenu(null), onDelete(path))}><Trash />Delete</button>
                  </div>
                )}
                {naming?.from === null && folder && naming.at === `${path}/` && typing(depth + 1, "new")}
              </div>
            );
          })}
          {!all.length && !naming && <p className="empty">This project has no files. <button className="link" onClick={() => begin("")}>Make the first one</button></p>}
        </div>
      )}
    </section>
  );
}

function NameField({ depth, files, naming, onDone }: { depth: number; files: Files; naming: Naming; onDone: (path: string | null) => void }) {
  const [name, setName] = useState(naming.from ?? naming.at);
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const problem = wrongWith(name.trim(), files, naming.from ?? undefined);
  const untouched = name === (naming.from ?? naming.at);
  useEffect(() => {
    const start = folderOf(name).length;
    const dot = naming.from && files.has(naming.from) ? nameOf(name).lastIndexOf(".") : -1;
    field.current!.focus();
    field.current!.setSelectionRange(start, dot > 0 ? start + dot : name.length);
  }, []);
  const finish = (path: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(path);
  };
  return (
    <div className="naming" style={{ "--depth": depth } as React.CSSProperties}>
      <input ref={field} value={name} aria-label="File name" aria-invalid={!untouched && !!problem} spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="name.js"
        onChange={(event) => setName(event.target.value)} onBlur={() => finish(problem ? null : name.trim())}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !problem) finish(name.trim());
          if (event.key === "Escape") finish(null);
        }} />
      <p>{!untouched && problem ? problem : "A / puts it in a folder"}</p>
    </div>
  );
}

function Results({ files, words, onOpen }: { files: Files; words: string; onOpen: Props["onOpen"] }) {
  const { names, hits, more } = useMemo(() => search(files, words), [files, words]);
  if (!names.length && !hits.length) return <p className="empty">Nothing in this project has “{words.trim()}”.</p>;
  return (
    <div className="rows found">
      {names.map((path) => <button key={path} className="hit" onClick={() => onOpen(path)}><b>{path}</b></button>)}
      {hits.map((hit, at) => (
        <button key={at} className="hit" onClick={() => onOpen(hit.path, hit.line, hit.column)}>
          <small>{hit.path}:{hit.line}</small>
          <code>{hit.before}<mark>{hit.match}</mark>{hit.after}</code>
        </button>
      ))}
      {more && <p className="empty">These are the first 200. Type more to narrow it down.</p>}
    </div>
  );
}

