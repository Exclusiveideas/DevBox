import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Files } from "../../project/files.ts";
import type { Target } from "../../project/what-runs.ts";
import type { Entry, Runner } from "./run.ts";

type Props = { runner: Runner; files: Files; next: Target | null; onRun: () => void; onJump: (path: string, line: number, column?: number) => void };

const label = (runner: Runner) => {
  switch (runner.state) {
    case "loading": return runner.loading ? (runner.slow ? `Downloading ${runner.loading}, only this once` : `Getting ${runner.loading} ready`) : "Starting";
    case "running": return "Running";
    case "asking": return "Waiting for you to type";
    case "live": return "Live, updates as you type";
    case "idle": break;
  }
  if (!runner.target) return "";
  if (runner.took === null) return "Stopped";
  const time = runner.took < 1000 ? `${Math.max(1, Math.round(runner.took))} ms` : `${(runner.took / 1000).toFixed(1)} seconds`;
  return runner.ok ? `Finished in ${time}` : `Stopped at an error after ${time}`;
};

/** The box from the logo. It's grey while nothing happens, and red while your code runs in it. */
export function Result({ runner, files, next, onRun, onJump }: Props) {
  const on = runner.state !== "idle";
  return (
    <section className={`result${on ? " on" : ""}`} aria-label="Result">
      <div className="result-name">
        <b>{runner.target?.path ?? "Result"}</b>
        <span role="status">{label(runner)}</span>
      </div>
      {runner.page && <PageFrame key={runner.page.id} runner={runner} html={runner.page.html} />}
      {(!runner.page || runner.entries.length > 0) && <Console runner={runner} files={files} next={next} onRun={onRun} onJump={onJump} />}
    </section>
  );
}

function PageFrame({ runner, html }: { runner: Runner; html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useLayoutEffect(() => {
    runner.pageWindow = () => frame.current?.contentWindow ?? null;
  }, []);
  return (
    <iframe ref={frame} className="page" title="Your page" src="/page.html" sandbox="allow-scripts allow-modals allow-forms allow-popups allow-pointer-lock allow-downloads"
      allow="fullscreen; autoplay" onLoad={() => {
        if (!sent.current) frame.current!.contentWindow!.postMessage(html, "*");
        sent.current = true;
      }} />
  );
}

function Console({ runner, files, next, onRun, onJump }: Props) {
  const place = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useLayoutEffect(() => {
    if (stuck.current) place.current!.scrollTop = place.current!.scrollHeight;
  });
  const { entries, state } = runner;
  return (
    <div className="console" ref={place} tabIndex={0} role="log" aria-label="What the program printed"
      onScroll={({ currentTarget: at }) => (stuck.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40)}>
      {!runner.target && (next ? <p className="empty">Press <button className="link" onClick={onRun}>Run {next.path}</button> to see what it does.</p>
        : <p className="empty">There's nothing to run yet. DevBox runs web pages, JavaScript, TypeScript, Python and SQL.</p>)}
      {entries.map((entry) => <Line key={entry.id} entry={entry} files={files} onJump={onJump} />)}
      {runner.target && state === "idle" && !entries.length && <p className="empty">It finished without printing anything.</p>}
      {state === "asking" && <Answer onSend={(line) => {
        stuck.current = true;
        runner.answer(line);
      }} />}
    </div>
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

function Line({ entry, files, onJump }: { entry: Entry; files: Files; onJump: Props["onJump"] }) {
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
function links(text: string, files: Files, onJump: Props["onJump"]) {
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
