import { useEffect, useRef, useState, type ReactNode } from "react";
import { examples } from "../../project/examples.ts";
import { placeOf, type Place } from "../../project/github.ts";
import { templates, type Template } from "../../project/templates.ts";
import { Branch, Clock, Close, Copy, Download, Trash, Upload } from "./icons.tsx";
import { themes, type Look } from "./look.ts";
import type { Workspace } from "./workspace.ts";

export function Dialog({ title, large, onClose, children }: { title: string; large?: boolean; onClose: () => void; children: ReactNode }) {
  const place = useRef<HTMLDialogElement>(null);
  useEffect(() => void place.current!.showModal(), []);
  return (
    <dialog ref={place} className={large ? "large" : undefined} aria-label={title} onClose={onClose} onClick={(event) => event.target === place.current && place.current!.close()}>
      <div className="dialog">
        <header><h2>{title}</h2><button className="quiet" onClick={() => place.current!.close()} aria-label="Close"><Close /></button></header>
        {children}
      </div>
    </dialog>
  );
}

const day = 86_400_000;
function ago(time: number): string {
  const days = Math.floor(new Date().setHours(0, 0, 0, 0) / day) - Math.floor(new Date(time).setHours(0, 0, 0, 0) / day);
  if (days <= 0) return "Opened today";
  if (days === 1) return "Opened yesterday";
  return `Opened ${new Date(time).toLocaleDateString("en", { day: "numeric", month: "long", ...(days > 300 ? { year: "numeric" } : {}) })}`;
}

export function Projects({ work, onOpen, onZip, onGitHub, onDownload, onVersions, onClose }: { work: Workspace; onVersions: () => void; onGitHub: (place: Place) => void; onDownload: () => void; onOpen: (act: () => void) => void; onZip: (file: File) => void; onClose: () => void }) {
  const [sure, setSure] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const place = link === null ? null : placeOf(link);
  const picker = useRef<HTMLInputElement>(null);
  const list = (some: Template[]) => (
    <div className="templates">
      {some.map(({ id, name, about }) => (
        <button key={id} onClick={() => onOpen(() => work.create(id === "empty" ? "Untitled" : name, id))}><b>{name}</b><span>{about}</span></button>
      ))}
    </div>
  );
  return (
    <Dialog title="Projects" onClose={onClose}>
      <h3>Start from a project</h3>
      {list(examples)}
      <h3>Start in a language</h3>
      {list(templates)}
      <div className="zips">
        <button className="plain" onClick={() => picker.current!.click()}><Upload />Open a zip file</button>
        <button className="plain" aria-expanded={link !== null} onClick={() => setLink(link === null ? "" : null)}><Branch />Open from GitHub</button>
        <button className="plain" onClick={onDownload}><Download />Download this project</button>
        <button className="plain" onClick={() => onOpen(() => work.duplicate())}><Copy />Copy this project</button>
        <button className="plain" onClick={onVersions}><Clock />Earlier versions</button>
      </div>
      {link !== null && (
        <form className="way-go" onSubmit={(event) => (event.preventDefault(), place && onOpen(() => onGitHub(place)))}>
          <label className="name-field from"><span>A public project, or one folder of it</span>
            <input autoFocus value={link} placeholder="github.com/owner/project" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(event) => setLink(event.target.value)} />
          </label>
          <button className="run" disabled={!place}>Open</button>
        </form>
      )}
      <input ref={picker} type="file" accept=".zip,application/zip" hidden onChange={(event) => event.target.files![0] && onZip(event.target.files![0])} />
      <h3>Your projects</h3>
      <ul className="projects">
        {work.projects.map((project) => (
          <li key={project.id} className={project.id === work.about?.id ? "on" : ""}>
            {sure === project.id ? (
              <>
                <span className="sure">{project.room ? `Take ${project.name} off this device? The others keep it.` : `Delete ${project.name} for good?`}</span>
                <button className="danger" autoFocus onClick={() => (setSure(null), void work.remove(project.id))}>Delete</button>
                <button className="plain" onClick={() => setSure(null)}>Keep it</button>
              </>
            ) : (
              <>
                <button className="project" onClick={() => onOpen(() => void work.open(project.id))}><b>{project.name}</b><span>{project.id === work.about?.id ? "Open now" : ago(project.opened)}{project.room && ", shared"}</span></button>
                <button className="quiet" onClick={() => setSure(project.id)} aria-label={`Delete ${project.name}`}><Trash /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="fine">Projects are kept in this browser, on this device. If you clear the browser's data they're gone, so download a zip of anything you want to keep.</p>
    </Dialog>
  );
}

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const key = (name: string) => (mac ? name.replace("Ctrl", "⌘").replace("Shift", "⇧").replace("Alt", "⌥").replaceAll("+", " ") : name);

export function LookDialog({ look, onLook, onClose }: { look: Look; onLook: (look: Look) => void; onClose: () => void }) {
  return (
    <Dialog title="Look and keys" onClose={onClose}>
      <h3>Colours</h3>
      <div className="themes" role="radiogroup" aria-label="Colours">
        {[{ id: "auto", name: "Like my device" }, ...themes].map(({ id, name }) => (
          <button key={id} role="radio" aria-checked={look.theme === id} data-theme={id === "auto" ? undefined : id} onClick={() => onLook({ ...look, theme: id })}>
            <i aria-hidden="true"><b>if</b> <em>"on"</em></i>{name}
          </button>
        ))}
      </div>
      <h3>Text</h3>
      <div className="settings">
        <div className="stepper">
          <span>Size of the code</span>
          <button className="plain" aria-label="Smaller" disabled={look.size <= 11} onClick={() => onLook({ ...look, size: look.size - 1 })}>−</button>
          <output>{look.size}</output>
          <button className="plain" aria-label="Larger" disabled={look.size >= 24} onClick={() => onLook({ ...look, size: look.size + 1 })}>+</button>
        </div>
        <label><input type="checkbox" checked={look.wrap} onChange={(event) => onLook({ ...look, wrap: event.target.checked })} />Continue long lines on the next line</label>
      </div>
      <h3>Keys</h3>
      <dl className="keys">
        {([["Run", "Ctrl+Enter"], ["Tidy this file", "Shift+Alt+F"], ["Find in this file", "Ctrl+F"], ["Find in all files", "Ctrl+Shift+F"], ["Turn a line into a comment", "Ctrl+/"], ["Select the next match", "Ctrl+D"], ["Leave the editor", "Esc, then Tab"]] as const).map(([what, keys]) => (
          <div key={what}><dt>{what}</dt><dd>{key(keys)}</dd></div>
        ))}
      </dl>
      <p className="fine">DevBox saves while you type, so there's no key for saving. <a href="https://github.com/Exclusiveideas/DevBox" target="_blank" rel="noreferrer">See its code on GitHub</a>, or <a href="/how" target="_blank">how it works</a>.</p>
    </Dialog>
  );
}
