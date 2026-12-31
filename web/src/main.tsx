import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-semi-condensed/400.css";
import "@fontsource/commit-mono/400.css";
import "@fontsource/commit-mono/400-italic.css";
import "@fontsource/commit-mono/600.css";
import "./style/base.css";
import "./style/parts.css";
import "./style/themes.css";
import { Component, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { placeOf } from "../../project/github.ts";
import { unpack } from "../../project/zip.ts";
import { App } from "./App.tsx";
import { How } from "./How.tsx";
import { Embed } from "./Embed.tsx";
import { fromGitHub, NotOpened } from "./github.ts";
import { Keep, Nowhere } from "./keep.ts";
import { readLook, useIt } from "./look.ts";
import { Reports } from "./Reports.tsx";
import { Runner } from "./run.ts";
import { Joining } from "./Share.tsx";
import { shareRuns } from "./together.ts";
import { Watch } from "./Watch.tsx";
import { Workspace } from "./workspace.ts";

useIt(readLook());
matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => useIt(readLook()));

/** If a part of the screen breaks, the files are still safe, and this says so. */
class Net extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="sorry">
        <h1>Something in DevBox broke</h1>
        <p>Your files are saved. Reload the page to carry on where you were.</p>
        <button className="run" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}

const root = createRoot(document.getElementById("root")!);
const show = (what: ReactNode) => root.render(<Net>{what}</Net>);

/** Fetches a copy that someone shared. */
async function openCopy(work: Workspace, name: string) {
  // The name, and for a copy inside another page also the file to show.
  const [title = "", file = ""] = location.hash.slice(1).split("/").map((part) => {
    try {
      return decodeURIComponent(part).trim();
    } catch {
      return "";
    }
  });
  if (!(work.keep instanceof Nowhere)) work.projects = await work.keep.projects();
  const answer = await fetch(`/copies/${name}`);
  if (answer.status === 404) return "gone";
  if (!answer.ok) throw new Error(String(answer.status));
  const { files } = unpack(new Uint8Array(await answer.arrayBuffer()));
  if (!files.size) return "gone";
  work.create(title.slice(0, 80) || "Shared project", files, { copy: name, strange: true, ...(files.has(file) ? { active: file, tabs: [file] } : {}) });
  return "open";
}

async function begin() {
  const work = new Workspace(new Keep());
  const [, kind, name] = /^\/([rc])\/([a-z0-9]{16})$/.exec(location.pathname) ?? [];
  const runner = new Runner(work);
  shareRuns(work, runner);
  const home = async () => {
    await work.start(location.pathname === "/" ? location.hash.slice(1) || null : null);
    show(<App work={work} runner={runner} />);
  };
  if (kind === "r") return show(<Way work={work} runner={runner} room={name!} onLeave={() => void home()} />);
  if (location.pathname.startsWith("/g/")) {
    const place = placeOf(location.pathname.slice(3));
    const again = async () => {
      const wait = (done: number, of: number) => show(<main className="sorry" aria-busy="true"><p className="slowly">{of ? `Getting the project from GitHub, ${done} of ${of} files` : "Getting the project from GitHub"}</p></main>);
      wait(0, 0);
      try {
        if (!place) throw new NotOpened("That link doesn't lead to a project on GitHub.");
        work.projects = await work.keep.projects();
        const { files, left, name } = await fromGitHub(place, wait);
        work.create(name, files, { strange: true });
        if (left.length) work.say({ text: `Left out ${left.length} ${left.length === 1 ? "file" : "files"} that didn't fit. A project can have up to 500 files.` });
        show(<App work={work} runner={runner} />);
      } catch (error) {
        if (!(error instanceof NotOpened)) throw error;
        show(
          <main className="sorry">
            <h1>Can't open this project from GitHub</h1>
            <p>{error.message}</p>
            <button className="run" onClick={() => void again()}>Try again</button>
            <button className="plain" onClick={() => void home()}>Go to my own projects</button>
          </main>,
        );
      }
    };
    return again();
  }
  if (kind === "c") {
    const again = async () => {
      show(<main className="sorry" aria-busy="true"><p className="slowly">Opening a copy of the project</p></main>);
      const how = await openCopy(work, name!).catch(() => "failed" as const);
      if (how === "open") return show(<App work={work} runner={runner} />);
      show(
        <main className="sorry">
          <h1>{how === "gone" ? "This copy isn't here any more" : "Can't get the copy yet"}</h1>
          <p>{how === "gone" ? "A copy is deleted when nobody has opened it for 90 days. If the link was cut short when it was sent, ask for it again." : "Check your internet connection, then try again."}</p>
          {how === "failed" && <button className="run" onClick={() => void again()}>Try again</button>}
          <button className={how === "gone" ? "run" : "plain"} onClick={() => void home()}>Go to my own projects</button>
        </main>,
      );
    };
    return again();
  }
  await home();
}

/** The way into a room, and then the room. */
function Way({ work, runner, room, onLeave }: { work: Workspace; runner: Runner; room: string; onLeave: () => void }) {
  useSyncExternalStore(work.subscribe, () => work.version);
  return work.about ? <App work={work} runner={runner} /> : <Joining work={work} room={room} onLeave={onLeave} />;
}

/** A copy, inside another page. */
async function embed(name: string) {
  show(<main className="sorry" aria-busy="true"><p className="slowly">Getting the code</p></main>);
  const work = new Workspace(new Nowhere());
  const how = await openCopy(work, name).catch(() => "failed" as const);
  if (how === "open") return show(<Embed work={work} runner={new Runner(work)} name={name} />);
  show(
    <main className="sorry">
      <p>{how === "gone" ? "This code isn't here any more. DevBox deletes a copy that nobody has opened for 90 days." : "DevBox couldn't get this code. Check your internet connection."}</p>
      {how === "failed" && <button className="run" onClick={() => void embed(name)}>Try again</button>}
    </main>,
  );
}

const embedded = /^\/e\/([a-z0-9]{16})$/.exec(location.pathname)?.[1];
const replay = /^\/w\/([a-z0-9]{16})$/.exec(location.pathname)?.[1];
if (location.pathname === "/reports") show(<Reports />);
else if (location.pathname === "/how") show(<How />);
else if (replay) show(<Watch name={replay} />);
else if (embedded) void embed(embedded);
else
  begin().catch(() =>
    show(
      <main className="sorry">
        <h1>DevBox can't open your projects</h1>
        <p>This browser won't let DevBox keep files. That happens in some private windows. Open this page in a normal window, then try again.</p>
        <button className="run" onClick={() => location.reload()}>Try again</button>
      </main>,
    ),
  );

if (!embedded) void navigator.serviceWorker?.register("/offline.js").catch(() => {}); // without it, DevBox needs the internet to open
