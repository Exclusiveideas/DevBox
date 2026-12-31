import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { nameOf } from "../../project/files.ts";
import { whatRuns } from "../../project/what-runs.ts";
import { Editor, type Hand, type Jump } from "./Editor.tsx";
import { Play, Stop } from "./icons.tsx";
import { useMistake } from "./mistakes.ts";
import { Result } from "./Result.tsx";
import type { Runner } from "./run.ts";
import type { Workspace } from "./workspace.ts";

/** A small DevBox inside someone else's page. Readers can change the code and run it, and nothing they do is kept. */
export function Embed({ work, runner, name }: { work: Workspace; runner: Runner; name: string }) {
  useSyncExternalStore(work.subscribe, () => work.version);
  useSyncExternalStore(runner.subscribe, () => runner.version);
  const [jump, setJump] = useState<Jump | null>(null);
  const hand = useRef<Hand>(null);
  const about = work.about!;
  const { active } = about;
  const wrong = useMistake(work, runner, active);
  const next = whatRuns(work.files, active, runner.target);
  const content = active ? work.files.get(active) : undefined;
  const run = () => next && runner.start(next);
  const show = (path: string, line: number, column?: number) => {
    work.show(path);
    setJump({ path, line, column, id: Date.now() });
  };
  useEffect(() => {
    let timer = 0;
    const off = work.onText(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => runner.state === "live" && runner.target && runner.start(runner.target, true), 500);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  return (
    <main className="embed">
      <header>
        <div className="tabs" role="group" aria-label="Files">
          {[...work.files.keys()].map((path) => (
            <div key={path} className={`tab${path === active ? " on" : ""}`}><button title={path} aria-pressed={path === active} onClick={() => work.show(path)}>{nameOf(path)}</button></div>
          ))}
        </div>
        <button className={`run${runner.busy ? " stop" : ""}`} disabled={!runner.busy && !next} onClick={() => (runner.busy ? runner.stop() : run())}>{runner.busy ? <Stop /> : <Play />}<span>{runner.busy ? "Stop" : "Run"}</span></button>
      </header>
      <div className="code">
        {typeof content === "string"
          ? <Editor work={work} project={about.id} path={active!} wrap={false} quiet jump={jump} wrong={wrong} hand={hand} onRun={run} onSearch={() => {}} onTidy={() => {}} />
          : <p className="empty middle">{active ? `${nameOf(active)} isn't text, so there's nothing to read here.` : "Choose a file."}</p>}
        <div role="status">{wrong && <button className="wrong" onClick={() => show(active!, wrong.line, wrong.column)}><b>Line {wrong.line}</b><span>{wrong.message}</span></button>}</div>
      </div>
      <Result live={null} colours={work.colours} watching={null} onWatch={() => {}} runner={runner} files={work.files} next={next} onRun={run} onJump={show} />
      <a className="logo" href={`/c/${name}#${encodeURIComponent(about.name)}`} target="_blank" rel="noopener" aria-label={`Open ${about.name} in DevBox`}>
        <svg viewBox="0 0 62 62" aria-hidden="true"><path d="M59 17V3H3v56h56V43" /></svg><span>Open in DevBox</span>
      </a>
    </main>
  );
}
