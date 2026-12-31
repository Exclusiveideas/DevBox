import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { nameOf } from "../../project/files.ts";
import { isChange } from "../../room/check.ts";
import { Tape, type Saved } from "../../room/tape.ts";
import { Close, Pause, Play } from "./icons.tsx";
import { Keep } from "./keep.ts";
import { Reader, type Pen } from "./Reader.tsx";
import { Reporting } from "./Share.tsx";
import { colours } from "./who.ts";
import { Workspace } from "./workspace.ts";

const speeds = [1, 2, 4, 8, 16];
const clock = (time: number) => `${Math.floor(time / 60_000)}:${String(Math.floor(time / 1000) % 60).padStart(2, "0")}`;

/** Follows a link to a replay. */
export function Watch({ name }: { name: string }) {
  const [tape, setTape] = useState<Tape | null>(null);
  const [trouble, setTrouble] = useState<"gone" | "failed" | "often" | null>(null);
  const load = useCallback(async () => {
    setTrouble(null);
    try {
      const answer = await fetch(`/replays/${name}`);
      if (!answer.ok) return setTrouble(answer.status === 404 ? "gone" : answer.status === 429 ? "often" : "failed");
      const history = (await answer.json()) as Saved[];
      if (!history.every(([, change]) => isChange(change))) return setTrouble("failed");
      setTape(new Tape(history));
    } catch {
      setTrouble("failed");
    }
  }, [name]);
  useEffect(() => {
    document.title = "Replay · DevBox";
    void load();
  }, [load]);
  if (tape) return <Player tape={tape} name={name} />;
  if (!trouble) return <main className="sorry" aria-busy="true"><p className="slowly">Getting the replay</p></main>;
  return (
    <main className="sorry">
      <h1>{trouble === "gone" ? "This replay isn't here any more" : trouble === "often" ? "That's a lot of replays" : "Can't get the replay yet"}</h1>
      <p>{trouble === "gone" ? "It goes when its project does, 30 days after the last change. If the link was cut short when it was sent, ask for it again."
        : trouble === "often" ? "Give it an hour, then open this link again." : "Check your internet connection, then try again."}</p>
      {trouble === "failed" ? <button className="run" onClick={() => void load()}>Try again</button> : <a className="run" href="/">Open DevBox</a>}
    </main>
  );
}

function Player({ tape, name }: { tape: Tape; name: string }) {
  const [reporting, setReporting] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(() => tape.length > 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches);
  // As fast as it takes to be over in about a minute.
  const [speed, setSpeed] = useState(() => speeds.find((one) => tape.length / one <= 75_000) ?? speeds.at(-1)!);
  /** A file that was chosen by hand, by its key. Otherwise we look where the writer is. */
  const [chosen, setChosen] = useState<string | null>(null);
  const now = useRef(0);

  const go = useCallback((to: number) => {
    now.current = Math.min(tape.length, Math.max(0, to));
    tape.go(now.current);
    setTime(now.current);
    if (now.current >= tape.length) setPlaying(false);
  }, [tape]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(at) {
      // After a while in another tab, go on from where it was.
      go(now.current + Math.min(100, at - last) * speed);
      last = at;
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, go]);

  const toggle = () => {
    if (!playing && now.current >= tape.length) go(0);
    setPlaying(!playing);
  };
  const keys = useRef(toggle);
  keys.current = toggle;
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key !== " " || (event.target as Element).closest("button, a, select, dialog")) return;
      event.preventDefault();
      keys.current();
    };
    addEventListener("keydown", down);
    return () => removeEventListener("keydown", down);
  }, []);

  const colourOf = useMemo(() => new Map(tape.people.map((who, n) => [who, colours[n % colours.length]!])), [tape]);
  const { room, pen } = tape;
  const title = room.title || "Shared project";
  useEffect(() => {
    document.title = `Replay of ${title} · DevBox`;
  }, [title]);

  const picked = chosen === null ? null : room.file(chosen);
  const file = (picked?.path != null ? picked : null) ?? pen?.file ?? room.files.get("index.html") ?? [...room.files.values()][0] ?? null;
  const content = file ? room.content(file) : "";
  const mark: Pen | null = pen && pen.file === file && time > 0 ? { name: pen.who, colour: colourOf.get(pen.who) ?? colours[0]!, at: pen.to } : null;
  const ran = tape.runs.findLast((run) => run.time <= time);
  const day = new Date(tape.at).toLocaleString("en", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false });

  const copy = async () => {
    setPlaying(false);
    const work = new Workspace(new Keep());
    work.projects = await work.keep.projects();
    work.create(title, room.contents(), { strange: true });
    await work.keep.settled();
    location.href = `/#${work.about!.id}`;
  };
  const share = (at: number) => `${tape.length ? (at / tape.length) * 100 : 0}%`;

  return (
    <main className="watch">
      <header className="top">
        <a className="logo" href="/" aria-label="DevBox"><svg viewBox="0 0 62 62" aria-hidden="true"><path d="M59 17V3H3v56h56V43" /></svg><span>devbox</span></a>
        <h1>{title}</h1>
        <ul className="writers" aria-label="Who wrote it">
          {tape.people.map((who) => <li key={who} className={playing && pen?.who === who ? "on" : ""}><i style={{ background: colourOf.get(who) }} />{who}</li>)}
        </ul>
        <button className="link" onClick={() => (setPlaying(false), setReporting(true))}>Report</button>
        <button className="plain" onClick={() => void copy()}>Open a copy<span className="wide">from here</span></button>
      </header>
      <div className="tabs" role="group" aria-label="Files">
        {[...room.files.values()].map((one) => (
          <div key={one.id} className={`tab${one === file ? " on" : ""}`}><button title={one.path!} aria-pressed={one === file} onClick={() => setChosen(one.id)}>{nameOf(one.path!)}</button></div>
        ))}
        {chosen !== null && <button className="plain follow" onClick={() => setChosen(null)}><Close />Follow the writer</button>}
      </div>
      <div className="code">
        {!file ? <p className="empty middle">There are no files at this moment.</p>
          : typeof content === "string" ? <Reader key={file.id} path={file.path!} text={content} pen={mark} /> : <p className="empty middle">{nameOf(file.path!)} isn't text, so there's nothing to read here.</p>}
      </div>
      <footer className="deck">
        <button className="run" onClick={toggle} disabled={!tape.length}>{playing ? <Pause /> : <Play />}<span>{playing ? "Pause" : time >= tape.length && tape.length ? "Play again" : "Play"}</span></button>
        <div className="reel">
          <p>
            <span>{clock(time)} of {clock(tape.length)}</span>
            <span>{ran && time - ran.time < 4000 * speed ? <b>{ran.who} ran {ran.path}{ran.ok ? "" : ", and it stopped at an error"}</b> : day}</span>
          </p>
          <div className="strip">
            {tape.stretches.map((one, n) => <i key={n} style={{ left: share(one.from), width: share(Math.max(one.to - one.from, tape.length / 400)), background: colourOf.get(one.who) }} />)}
            <input type="range" min={0} max={Math.max(1, tape.length)} step={Math.max(50, Math.round(tape.length / 500))} value={time} aria-label="Moment in the replay" aria-valuetext={`${clock(time)}, ${day}`}
              style={{ "--at": share(time) } as CSSProperties} onChange={(event) => go(Number(event.target.value))} />
          </div>
          <div className="runs">
            {tape.runs.slice(0, 300).map((run, n) => (
              <button key={n} className={run.ok ? "" : "failed"} style={{ left: share(run.time) }} title={`${run.who} ran ${run.path}`} aria-label={`Go to ${clock(run.time)}, where ${run.who} ran ${run.path}`} onClick={() => go(run.time)}><Play /></button>
            ))}
          </div>
        </div>
        <label className="speed"><span className="unseen">Speed</span>
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>{speeds.map((one) => <option key={one} value={one}>{one}×</option>)}</select>
        </label>
      </footer>
      {reporting && <Reporting name={name} onClose={() => setReporting(false)} />}
    </main>
  );
}
