import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as Key, type PointerEvent as Pointer } from "react";
import { endingOf, folderOf, nameOf, read, sizeOf, type Content } from "../../project/files.ts";
import type { Place } from "../../project/github.ts";
import { whatRuns, type Target } from "../../project/what-runs.ts";
import { pack, unpack } from "../../project/zip.ts";
import { LookDialog, Projects } from "./Dialogs.tsx";
import { Editor, type Hand, type Jump } from "./Editor.tsx";
import { FileList } from "./Files.tsx";
import { Share } from "./Share.tsx";
import { fromGitHub, NotOpened } from "./github.ts";
import { BoxIcon, Close, CodeIcon, Down, FilesIcon, Look as LookIcon, People as PeopleIcon, Play, Stop } from "./icons.tsx";
import { readLook, useIt, type Look } from "./look.ts";
import { Result } from "./Result.tsx";
import type { Runner } from "./run.ts";
import { useMistake } from "./mistakes.ts";
import { VersionsDialog } from "./Versions.tsx";
import type { Workspace } from "./workspace.ts";

/** The same names as in tidy.ts, which only loads when it's needed. */
const tidies = /\.([cm]?[jt]s|[jt]sx|json|html?|css|md|py|sql)$/i;

type Note = { id: number; text: string; undo?: () => void; button?: string; stay?: boolean };
type Part = "files" | "code" | "result";

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 2).join(", ")} and ${list.length - 2} more` : list.join(", "));

export function App({ work, runner }: { work: Workspace; runner: Runner }) {
  useSyncExternalStore(work.subscribe, () => work.version);
  useSyncExternalStore(runner.subscribe, () => runner.version);
  const [look, setLook] = useState<Look>(readLook);
  const [open, setOpen] = useState<"projects" | "look" | "share" | "versions" | null>(null);
  const [part, setPart] = useState<Part>("code");
  const [jump, setJump] = useState<Jump | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  /** Whose result we're looking at, or null for our own. */
  const [watching, setWatching] = useState<string | null>(null);
  const [, setTyped] = useState(0);
  const [tidying, setTidying] = useState(false);
  const hand = useRef<Hand>(null);
  const finder = useRef<HTMLInputElement>(null);

  const about = work.about!;
  const { active } = about;
  const next = whatRuns(work.files, active, runner.target);
  const running = runner.busy;
  const wrong = useMistake(work, runner, active);

  const tell = (text: string, undo?: () => void, button?: string) => setNote({ id: Date.now(), text, undo, button });
  const run = (target: Target | null = next) => {
    if (!target) return tell("There's nothing to run yet. DevBox runs web pages, JavaScript, TypeScript, Python and SQL.");
    work.trust();
    runner.start(target);
    setWatching(null);
    setPart("result");
  };
  const show = (path: string, line?: number, column?: number) => {
    work.show(path);
    setPart("code");
    if (line) setJump({ path, line, column, id: Date.now() });
  };
  const tidy = async () => {
    if (!active || !tidies.test(active) || tidying) return;
    const name = nameOf(active);
    const editor = hand.current;
    if (!editor) return;
    if (wrong) return tell(`${name} can't be tidied until line ${wrong.line} is right. ${wrong.message}.`);
    setTidying(true);
    try {
      const { tidy: ask } = await import("./tidy.ts");
      // Someone may type while it's being worked out, and then it's worked out again.
      for (let tries = 0; tries < 5; tries++) {
        const before = editor.text();
        const edits = await ask(active, before);
        if (hand.current !== editor || work.about?.active !== active) return;
        if (editor.text() !== before) continue;
        if (!edits.length) return tell(`${name} is tidy already.`);
        editor.edit(edits);
        const after = editor.text();
        return tell(`Tidied ${name}.`, () => (hand.current === editor && editor.text() === after ? editor.undo() : tell(`${name} has changed since then. Use undo in the editor, or go back to an earlier version.`)));
      }
      tell(`${name} keeps changing. Try again when nobody is typing in it.`);
    } catch (error) {
      const line = (error as { loc?: { start?: { line?: number } } }).loc?.start?.line;
      tell(error instanceof TypeError ? "What tidies this language couldn't be downloaded. Check your internet connection, then try again."
        : `${name} can't be tidied, because there's a mistake ${line ? `at line ${line}` : "in it"}.`);
    } finally {
      setTidying(false);
    }
  };
  /** Goes to where someone else is. */
  const follow = (site: string) => {
    const here = work.live?.doing.get(site);
    const path = here?.file ? work.pathOf(here.file) : null;
    if (!path) return;
    const place = work.live!.room.files.get(path)!.text.whereIs(here!.to) ?? 0;
    show(path, String(work.files.get(path)).slice(0, place).split("\n").length);
  };
  const change = (value: Look) => {
    setLook(value);
    useIt(value);
  };

  // Another project opened: what ran belongs to the last one. A page starts by itself, as it's only a picture until then.
  useEffect(() => {
    runner.reset();
    setWatching(null);
    setPart("code");
    const target = whatRuns(work.files, about.active, null);
    if (target?.kind === "page") {
      if (!about.strange) runner.start(target, true);
    }
    else if (target) runner.warm(target.kind);
  }, [about.id]);

  useEffect(() => {
    history.replaceState(null, "", about.room ? `/r/${about.room}` : `/#${about.id}`);
  }, [about.id, about.room]);
  useEffect(() => work.onTold(({ text, act, button }) => tell(text, act, button)), []);

  // Someone else ran something, and there's nothing of our own to look at.
  const results = work.live?.results;
  const seen = watching && results?.has(watching) ? watching : null;
  const newest = !runner.target && !seen ? ([...(results?.keys() ?? [])].at(-1) ?? null) : null;
  useEffect(() => {
    if (newest) setWatching(newest);
  }, [newest]);

  useEffect(() => {
    document.title = `${about.name} · DevBox`;
  }, [about.name]);

  // A page that's showing follows the typing. The Run button follows it too.
  useEffect(() => {
    let timer = 0;
    const off = work.onText(({ path }) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        setTyped((n) => n + 1);
        if (runner.state === "live" && runner.target && /^(html?|css|[cm]?[jt]s|[jt]sx|json|svg)$/.test(endingOf(path ?? ""))) runner.start(runner.target, true);
      }, 500);
    });
    void navigator.storage?.persist?.().catch(() => {});
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!note || note.stay) return;
    const timer = setTimeout(() => setNote(null), note.undo ? 9000 : 6000);
    return () => clearTimeout(timer);
  }, [note]);

  const search = () => {
    setPart("files");
    setTimeout(() => finder.current?.select(), 0);
  };
  const keys = useRef({ run, search });
  keys.current = { run, search };
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey)) return;
      const letter = event.key.toLowerCase();
      if (letter === "enter") keys.current.run();
      else if (letter === "f" && event.shiftKey) keys.current.search();
      else if (letter !== "s") return;
      event.preventDefault();
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (!work.keep.saved) event.preventDefault();
    };
    addEventListener("keydown", down);
    addEventListener("beforeunload", leave);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("beforeunload", leave);
    };
  }, []);

  const openZip = async (file: File) => {
    try {
      const { files, left } = unpack(new Uint8Array(await file.arrayBuffer()));
      if (!files.size) return tell(`There are no files in ${file.name} that DevBox can open.`);
      setOpen(null);
      work.create(file.name.replace(/\.zip$/i, ""), files);
      if (left.length) tell(`Left out ${names(left)}, which didn't fit.`);
    } catch {
      tell(`${file.name} isn't a zip file that DevBox can read.`);
    }
  };
  const openGitHub = async (place: Place) => {
    const { id } = work.about!;
    try {
      const { files, left, name } = await fromGitHub(place, (done, of) => setNote({ id: 1, text: `Getting ${place.name} from GitHub, ${done} of ${of} files`, stay: true }));
      // Whoever opened something else in the meantime isn't taken away from it.
      if (work.about?.id !== id) return tell(`${place.name} is here, but you've opened another project since. Open it again to see it.`);
      work.create(name, files, { strange: true });
      tell(left.length ? `Left out ${names(left)}, which didn't fit.` : `Opened ${name} from GitHub.`);
    } catch (error) {
      tell(error instanceof NotOpened ? error.message : "DevBox couldn't open that project.");
    }
  };
  const upload = async (chosen: File[]) => {
    if (chosen.length === 1 && /\.zip$/i.test(chosen[0]!.name)) return openZip(chosen[0]!);
    const added = new Map<string, Content>();
    const huge: string[] = [];
    for (const file of chosen) {
      if (file.size > 5_000_000) huge.push(file.name);
      else added.set(file.name.replace(/[\\/:*?"<>|]/g, "-"), read(new Uint8Array(await file.arrayBuffer())));
    }
    const replaced = [...added.keys()].filter((path) => work.files.has(path)).map((path) => [path, work.files.get(path)!] as const);
    const left = [...huge, ...work.add(added)];
    const first = [...added.keys()].find((path) => work.files.has(path));
    if (first) work.show(first);
    if (left.length) tell(`${names(left)} didn't fit. ${work.live ? "When you write together, a picture can be up to 400 KB and a text up to 300,000 letters." : "A file can be up to 5 MB."}`);
    else if (replaced.length) tell(`Replaced ${names(replaced.map(([path]) => path))}.`, () => work.add(new Map(replaced)));
  };
  const uploadNow = useRef(upload);
  uploadNow.current = upload;
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      event.stopPropagation();
      void uploadNow.current([...event.dataTransfer.files]);
    };
    addEventListener("dragover", over);
    addEventListener("drop", drop, true);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("drop", drop, true);
    };
  }, []);

  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([pack(work.files)], { type: "application/zip" }));
    link.download = `${about.name.replace(/[\\/:*?"<>|]/g, "-")}.zip`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  };

  const content = active ? work.files.get(active) : undefined;
  const label = running ? "Stop" : next ? `Run ${nameOf(next.path)}` : "Run";

  return (
    <div className="app" data-part={part} style={{ "--files": `${look.files}px`, "--result": `${look.result}%` } as React.CSSProperties}>
      <header className="top">
        <button className="logo" onClick={() => setOpen("projects")} aria-label="DevBox: your projects">
          <svg viewBox="0 0 62 62" aria-hidden="true"><path d="M59 17V3H3v56h56V43" /></svg><span>devbox</span>
        </button>
        <ProjectName key={about.id} name={about.name} onName={(name) => work.rename(name)} />
        <button className="plain switch" onClick={() => setOpen("projects")}>Projects<Down /></button>
        <button className="plain" onClick={download}>Download</button>
        <button className="quiet" onClick={() => setOpen("look")} title="Look and keys"><LookIcon /><span className="unseen">Look and keys</span></button>
        <SaveState work={work} onVersions={() => setOpen("versions")} />
        {work.live && <Faces work={work} onFollow={follow} />}
        <button className="plain share" onClick={() => setOpen("share")}><PeopleIcon /><span>Share</span>{work.live && work.live.people.length > 1 && <b aria-label="people here">{work.live.people.length}</b>}</button>
        <button className={`run${running ? " stop" : ""}`} onClick={() => (running ? runner.stop() : run())} disabled={!running && !next}>
          {running ? <Stop /> : <Play />}<span>{label}</span>
        </button>
      </header>
      <FileList key={about.id} files={work.files} active={active} finder={finder} onOpen={show} onUpload={(files) => void upload(files)}
        onNew={(path) => (work.add(new Map([[path, ""]])), show(path))}
        onMove={(from, to) => work.move(from, to)}
        onDelete={(place) => tell(`Deleted ${place}.`, work.delete(place))} />
      <Divider label="Width of the file list" value={look.files} from={140} to={480} onValue={(files) => change({ ...look, files })} measure={(x) => x} />
      <main className="code">
        <div className="code-top">
          <Tabs tabs={about.tabs} active={active} onShow={(path) => work.show(path)} onClose={(path) => work.close(path)} />
          {active && typeof content === "string" && tidies.test(active) && <button className="tidy" onClick={() => void tidy()} disabled={tidying} title="Tidy the lines and spaces in this file">{tidying ? "Tidying" : "Tidy"}</button>}
        </div>
        {typeof content === "string" ? (
          <Editor key={`${about.id} ${work.era}`} work={work} project={about.id} path={active!} wrap={look.wrap} jump={jump} wrong={wrong} hand={hand} onRun={() => run()} onSearch={search} onTidy={() => void tidy()} />
        ) : content ? <Picture path={active!} content={content} /> : <p className="empty middle">{work.live && !work.live.loaded ? "Getting the project" : "Choose a file on the left to open it."}</p>}
        <div role="status">{wrong && typeof content === "string" && <button className="wrong" onClick={() => show(active!, wrong.line, wrong.column)}><b>Line {wrong.line}</b><span>{wrong.message}</span></button>}</div>
      </main>
      <Divider label="Width of the result" value={look.result} from={20} to={70} onValue={(result) => change({ ...look, result })} measure={(x) => ((innerWidth - x) / innerWidth) * 100} flip />
      <Result live={work.live} colours={work.colours} watching={seen} onWatch={setWatching} runner={runner} files={work.files} next={next} onRun={() => run()} onJump={show} />
      <nav className="parts" aria-label="Parts of the screen">
        {([["files", "Files", FilesIcon], ["code", "Code", CodeIcon], ["result", "Result", BoxIcon]] as const).map(([id, name, Icon]) => (
          <button key={id} aria-current={part === id || undefined} onClick={() => setPart(id)}><Icon />{name}{id === "result" && runner.state !== "idle" && <i aria-label="running" />}</button>
        ))}
      </nav>
      {note && (
        <div className="note" role="status" key={note.id}>
          <span>{note.text}</span>
          {note.undo && <button onClick={() => (setNote(null), note.undo!())}>{note.button ?? "Undo"}</button>}
          <button className="quiet" onClick={() => setNote(null)} aria-label="Close this message"><Close /></button>
        </div>
      )}
      {open === "projects" && <Projects work={work} onGitHub={(place) => void openGitHub(place)} onVersions={() => setOpen("versions")} onDownload={download} onClose={() => setOpen(null)} onZip={(file) => void openZip(file)} onOpen={(act) => (setOpen(null), act())} />}
      {open === "share" && <Share work={work} onFollow={follow} onClose={() => setOpen(null)} />}
      {open === "versions" && (
        <VersionsDialog work={work} onClose={() => setOpen(null)}
          onCopy={(files) => (setOpen(null), work.create(about.name, files))}
          onBack={(files, when) => {
            setOpen(null);
            const { left, undo } = work.restore(files);
            tell(left.length ? `Went back to ${when}, without ${names(left)}, which didn't fit.` : `Went back to ${when}.`, undo);
          }} />
      )}
      {open === "look" && <LookDialog look={look} onLook={change} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ProjectName({ name, onName }: { name: string; onName: (name: string) => void }) {
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  return (
    <input className="project-name" value={value} aria-label="Name of this project" title="Rename this project" maxLength={80} spellCheck={false} size={Math.max(4, value.length)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => (value.trim() ? onName(value) : setValue(name))}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setValue(name);
      }} />
  );
}

function SaveState({ work, onVersions }: { work: Workspace; onVersions: () => void }) {
  const { problem, saved } = work.keep;
  if (problem) return <span className="saved bad" role="alert">{problem}. Download your project now.</span>;
  const { live } = work;
  if (live?.status === "offline") return <span className="saved off" role="status">Offline. What you change is sent when you're back</span>;
  if (live?.status === "full") return <span className="saved off" role="status">8 people are here already. What you change is sent when one leaves</span>;
  if (live?.status === "online") return <button className={`saved${live.waiting ? " busy" : ""}`} title="Earlier versions" onClick={onVersions}>{live.waiting ? "Sending" : "Everyone has this version"}</button>;
  return <button className={`saved${saved ? "" : " busy"}`} title="Earlier versions" onClick={onVersions}>{saved ? "Saved in this browser" : "Saving"}</button>;
}

/** Everyone else who is here. Press one to go where they are. */
function Faces({ work, onFollow }: { work: Workspace; onFollow: (site: string) => void }) {
  const { room, people, site: mine, doing } = work.live!;
  const others = people.filter((site) => site !== mine);
  if (!others.length) return null;
  return (
    <div className="faces" role="group" aria-label="People here">
      {others.map((site) => {
        const name = room.nameOf(site);
        const path = work.pathOf(doing.get(site)?.file ?? "");
        return (
          <button key={site} style={{ background: work.colours.for(site, people) }} title={path ? `${name} is in ${path}. Go there` : name} aria-label={path ? `${name} is in ${path}. Go there` : name} disabled={!path}
            onClick={() => onFollow(site)}>{[...name][0]!.toUpperCase()}</button>
        );
      })}
    </div>
  );
}

function Tabs({ tabs, active, onShow, onClose }: { tabs: string[]; active: string | null; onShow: (path: string) => void; onClose: (path: string) => void }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => void place.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [active]);
  if (!tabs.length) return null;
  const same = (path: string) => tabs.filter((tab) => nameOf(tab) === nameOf(path)).length > 1;
  return (
    <div className="tabs" ref={place}>
      {tabs.map((path) => (
        <div key={path} className={`tab${path === active ? " on" : ""}`} onAuxClick={(event) => event.button === 1 && onClose(path)}>
          <button onClick={() => onShow(path)} aria-current={path === active || undefined} title={path}>{same(path) && <small>{folderOf(path)}</small>}{nameOf(path)}</button>
          <button className="quiet" onClick={() => onClose(path)} aria-label={`Close ${path}`}><Close /></button>
        </div>
      ))}
    </div>
  );
}

function Picture({ path, content }: { path: string; content: Uint8Array }) {
  const [url, setUrl] = useState("");
  const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", ico: "image/x-icon" }[endingOf(path)];
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([content as Uint8Array<ArrayBuffer>], { type }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [content]);
  const size = `${Math.max(1, Math.round(sizeOf(content) / 1000)).toLocaleString("en")} KB`;
  return type ? <figure className="picture">{url && <img src={url} alt={path} />}<figcaption>{size}</figcaption></figure>
    : <p className="empty middle">{nameOf(path)} isn't text, so it can't be edited here. It's {size}.</p>;
}

function Divider({ label, value, from, to, onValue, measure, flip = false }: { label: string; value: number; from: number; to: number; onValue: (value: number) => void; measure: (x: number) => number; flip?: boolean }) {
  const set = (to_: number) => onValue(Math.round(Math.min(to, Math.max(from, to_))));
  const move = (event: Pointer<HTMLDivElement>) => event.currentTarget.hasPointerCapture(event.pointerId) && set(measure(event.clientX));
  const step = (event: Key) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    set(value + by * (flip ? -1 : 1) * ((to - from) / 25));
  };
  return (
    <div className="divider" role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} aria-valuemin={from} aria-valuemax={to} tabIndex={0} onKeyDown={step}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        document.body.classList.add("dragging");
      }}
      onPointerMove={move} onLostPointerCapture={() => document.body.classList.remove("dragging")} />
  );
}
