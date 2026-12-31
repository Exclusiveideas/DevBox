import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Files } from "../../project/files.ts";
import type { Entry } from "../../project/say.ts";
import type { Target } from "../../project/what-runs.ts";
import type { Result as Shown } from "../../room/message.ts";
import type { LiveRoom } from "./live.ts";
import type { Runner } from "./run.ts";
import type { Colours } from "./who.ts";

type Props = { live: LiveRoom | null; colours: Colours; watching: string | null; onWatch: (site: string | null) => void } & Mine;
type Mine = { runner: Runner; files: Files; next: Target | null; onRun: () => void; onJump: (path: string, line: number, column?: number) => void };

const label = (runner: Runner) => {
  switch (runner.state) {
    case "loading": return runner.loading ? (runner.slow ? `Downloading ${runner.loading}, only this once` : `Getting ${runner.loading} ready`) : "Starting";
    case "running": return "Running";
    case "asking": return "Waiting for you to type";
    case "live": return "Live, updates as you type";
    case "idle": break;
  }
  if (!runner.target) return "";
  return runner.took === null ? "Stopped" : ending(runner.ok, runner.took);
};
const ending = (ok: boolean, took: number) => {
  const time = took < 1000 ? `${Math.max(1, Math.round(took))} ms` : `${(took / 1000).toFixed(1)} seconds`;
  return ok ? `Finished in ${time}` : `Stopped at an error after ${time}`;
};
const theirs = ({ kind, state, ok, took }: Shown, name: string) =>
  kind === "page" ? "" : state === "running" ? "Running" : state === "asking" ? `Waiting for ${name} to type` : state === "stopped" ? "Stopped" : ending(ok, took);

/** The box from the logo. It's grey while nothing happens, and red while your code runs in it. */
export function Result({ live, colours, watching, onWatch, ...mine }: Props) {
  const { runner, files, next, onRun, onJump } = mine;
  const other = watching ? live!.results.get(watching)! : null;
  const name = watching ? live!.room.nameOf(watching) : "";
  const on = other ? other.state === "running" || other.state === "asking" : runner.state !== "idle";
  return (
    <section className={`result${on ? " on" : ""}`} aria-label="Result">
      <div className="result-name">
        <b>{other ? other.path : (runner.target?.path ?? "Result")}</b>
        <span role="status">{other ? theirs(other, name) : label(runner)}</span>
      </div>
      {live && live.results.size > 0 && (
        <div className="whose" role="group" aria-label="Whose result">
          <button aria-pressed={!watching} onClick={() => onWatch(null)}>Mine</button>
          {[...live.results].map(([site, { path }]) => (
            <button key={site} aria-pressed={site === watching} onClick={() => onWatch(site)}><i style={{ background: colours.for(site, live.people) }} />{live.room.nameOf(site)}<small>{path}</small></button>
          ))}
        </div>
      )}
      {other && (
        <Lines entries={other.entries} files={files} onJump={onJump}>
          {other.kind === "page" ? <p className="empty">{name} has {other.path} open. A page runs on each person's own device. {next?.kind === "page" && <button className="link" onClick={onRun}>Run {next.path} here</button>}</p>
            : other.state === "ended" && !other.entries.length ? <p className="empty">It finished without printing anything.</p> : null}
        </Lines>
      )}
      {/* A page goes on running while you look at someone else's result. */}
      {runner.page && <PageFrame key={runner.page.id} runner={runner} html={runner.page.html} hidden={!!other} />}
      {!other && (!runner.page || runner.entries.length > 0) && <Console {...mine} />}
    </section>
  );
}

function PageFrame({ runner, html, hidden }: { runner: Runner; html: string; hidden: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useLayoutEffect(() => {
    runner.pageWindow = () => frame.current?.contentWindow ?? null;
  }, []);
  return (
    <iframe ref={frame} className="page" hidden={hidden} title="Your page" src="/page.html" sandbox="allow-scripts allow-modals allow-forms allow-popups allow-pointer-lock allow-downloads"
      allow="fullscreen; autoplay" onLoad={() => {
        if (!sent.current) frame.current!.contentWindow!.postMessage(html, "*");
        sent.current = true;
      }} />
  );
}

/** What was printed. It follows the newest line, until someone scrolls up to read. */
function Lines({ entries, files, onJump, children }: { entries: Entry[]; files: Files; onJump: Mine["onJump"]; children?: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => {
    if (stuck.current) place.current!.scrollTop = place.current!.scrollHeight;
  });
  return (
    <div className="console" ref={place} tabIndex={0} role="log" aria-label="What the program printed"
      onScroll={({ currentTarget: at }) => (stuck.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40)}>
      {entries.map((entry) => <Line key={entry.id} entry={entry} files={files} onJump={onJump} />)}
      {children}
    </div>
  );
}

function Console({ runner, files, next, onRun, onJump }: Mine) {
  const { entries, state } = runner;
  return (
    <Lines entries={entries} files={files} onJump={onJump}>
      {!runner.target && (next ? <p className="empty">Press <button className="link" onClick={onRun}>Run {next.path}</button> to see what it does.</p>
        : <p className="empty">There's nothing to run yet. DevBox runs web pages, JavaScript, TypeScript, Python and SQL.</p>)}
      {runner.target && state === "idle" && !entries.length && <p className="empty">It finished without printing anything.</p>}
      {runner.silent && (
        <p className="empty">{entries.length ? "It's still running, but it hasn't printed anything for a while." : "It's still running, and hasn't printed anything yet."} If it's in a loop that never ends, <button className="link" onClick={() => runner.stop()}>stop it</button>.</p>
      )}
      {state === "asking" && <Answer onSend={(line) => runner.answer(line)} />}
    </Lines>
  );
}

function Answer({ onSend }: { onSend: (line: string) => void }) {
  const [line, setLine] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => void field.current!.focus(), []);
  return (
    <form className="answer" onSubmit={(event) => (event.preventDefault(), onSend(line))}>
      <input ref={field} value={line} onChange={(event) => setLine(event.target.value)} aria-label="Type a line for the program" placeholder="Type here, then press Enter"
        maxLength={9000} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="send" />
    </form>
  );
}

function Line({ entry, files, onJump }: { entry: Entry; files: Files; onJump: Mine["onJump"] }) {
  if (entry.kind === "table")
    return (
      <div className="table">
        <table>
          <thead><tr>{entry.columns.map((name, at) => <th key={at} scope="col">{name}</th>)}</tr></thead>
          <tbody>{entry.rows.map((row, at) => <tr key={at}>{row.map((cell, n) => <td key={n} className={/^-?[\d.,]+$/.test(cell) ? "number" : undefined}>{cell}</td>)}</tr>)}</tbody>
        </table>
        <p>{entry.rows.length ? entry.more ? `The first ${entry.rows.length} of ${(entry.rows.length + entry.more).toLocaleString("en")} rows` : "" : "No rows"}</p>
      </div>
    );
  return <pre className={entry.kind}>{entry.kind === "err" || entry.kind === "warn" ? links(entry.text, files, onJump) : entry.text}</pre>;
}

/** Makes "main.py", line 3 and main.js:3:5 into links to that line. */
function links(text: string, files: Files, onJump: Mine["onJump"]) {
  const parts: React.ReactNode[] = [];
  let from = 0;
  for (const found of text.matchAll(/(?:File "([^"\n]+)", line (\d+)|([^\s"'()@:]+(?: [^\s"'()@:]+)*):(\d+)(?::(\d+))?)/g)) {
    let path = found[1] ?? found[3]!;
    let start = found.index;
    // "at main.js:3:5" has words in front, which could also be part of a name.
    while (!files.has(path) && path.includes(" ")) {
      const cut = path.indexOf(" ") + 1;
      path = path.slice(cut);
      if (!found[1]) start += cut;
    }
    if (!files.has(path)) continue;
    const line = Number(found[2] ?? found[4]);
    parts.push(text.slice(from, start), <button key={start} className="link" onClick={() => onJump(path, line, found[5] ? Number(found[5]) : undefined)}>{text.slice(start, found.index + found[0].length)}</button>);
    from = found.index + found[0].length;
  }
  parts.push(text.slice(from));
  return parts;
}
