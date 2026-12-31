import { useEffect, useRef, useState } from "react";
import { keptDays, limits } from "../../room/change.ts";
import { mostWords, reasons, type Reason, type Report } from "../../room/report.ts";
import { pack } from "../../project/zip.ts";
import { Dialog } from "./Dialogs.tsx";
import type { Workspace } from "./workspace.ts";
import { callMe, mostName, myName } from "./who.ts";

/** A link, ready to send. */
function Link({ url, label, what = "Copy the link" }: { url: string; label: string; what?: string }) {
  const [said, setSaid] = useState(what);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setSaid("Copied");
    } catch {
      field.current!.select();
      setSaid("Now copy it from here");
    }
    setTimeout(() => setSaid(what), 2500);
  };
  const html = url.startsWith("<");
  const phone = !html && "share" in navigator && matchMedia("(pointer: coarse)").matches;
  return (
    <div className="link-row">
      <input ref={field} readOnly value={url.replace(/^https?:\/\//, "")} aria-label={label} onFocus={(event) => event.target.select()} />
      <button className="run" onClick={() => void copy()} autoFocus={!html}>{said}</button>
      {phone && <button className="plain" onClick={() => void navigator.share({ url }).catch(() => {})}>Send</button>}
    </div>
  );
}

export function NameField({ onName, label = "Your name" }: { onName?: (name: string) => void; label?: string }) {
  const [name, setName] = useState(myName);
  const save = () => {
    callMe(name);
    onName?.(name.trim() || "Someone");
  };
  return (
    <label className="name-field">
      <span>{label}</span>
      <input value={name} maxLength={mostName} autoComplete="nickname" placeholder="Someone" spellCheck={false} onChange={(event) => setName(event.target.value)} onBlur={save}
        onKeyDown={(event) => event.key === "Enter" && save()} />
    </label>
  );
}

/** The HTML that shows a copy inside another page. */
const inside = (copy: string, name: string, file: string | null) =>
  `<iframe src="${copy.replace("/c/", "/e/")}${file ? `/${encodeURIComponent(file)}` : ""}" title="${name.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}" width="100%" height="460" loading="lazy" style="border:0"></iframe>`;

type Copying = { state: "no" | "busy" | "failed" | "large" | "often" } | { state: "done"; url: string };

export function Share({ work, onFollow, onClose }: { work: Workspace; onFollow: (site: string) => void; onClose: () => void }) {
  const { live } = work;
  const about = work.about!;
  const [copying, setCopying] = useState<Copying>({ state: "no" });
  const [reporting, setReporting] = useState(false);
  const [replay, setReplay] = useState<"no" | "busy" | "failed" | { url: string }>("no");
  const unfit = live ? null : work.unfit();

  const watch = async () => {
    setReplay("busy");
    try {
      const answer = await fetch(`/replays/of/${about.room}`, { method: "POST" });
      setReplay(answer.ok ? { url: `${location.origin}/w/${await answer.text()}` } : "failed");
    } catch {
      setReplay("failed");
    }
  };
  const copy = async () => {
    const zip = pack(work.files);
    if (zip.length > 6_000_000) return setCopying({ state: "large" });
    setCopying({ state: "busy" });
    try {
      const answer = await fetch("/copies", { method: "POST", headers: { "Content-Type": "application/zip" }, body: zip });
      if (!answer.ok) return setCopying({ state: answer.status === 429 ? "often" : "failed" });
      // The name goes after a #, which browsers never send to a server.
      setCopying({ state: "done", url: `${location.origin}/c/${await answer.text()}#${encodeURIComponent(about.name)}` });
    } catch {
      setCopying({ state: "failed" });
    }
  };

  if (reporting) return <Reporting name={(about.room ?? about.copy)!} onClose={onClose} />;
  return (
    <Dialog title={live ? "People in this project" : "Share this project"} onClose={onClose}>
      {live ? (
        <>
          <Link url={`${location.origin}/r/${about.room}`} label="Link to write together" />
          <p className="fine">Whoever has this link can read and change everything here, up to {limits.people} people at once. They can also watch how it was written, with what was deleted since.</p>
          <h3>Here now</h3>
          <ul className="here">
            <li><i style={{ background: "var(--ink)" }} /><NameField onName={(name) => live.rename(name)} label="You" /></li>
            {live.people.filter((site) => site !== live.site).map((site) => {
              const path = work.pathOf(live.doing.get(site)?.file ?? "");
              return (
                <li key={site}><i style={{ background: work.colours.for(site, live.people) }} /><b>{live.room.nameOf(site)}</b>
                  {path && <button className="link" onClick={() => (onClose(), onFollow(site))}>In {path}. Go there</button>}</li>
              );
            })}
          </ul>
          {live.people.length < 2 && <p className="fine">{live.status === "online" ? "Only you so far. Send the link to someone." : "You're offline, so you can't see who else is here."}</p>}
        </>
      ) : (
        <section className="way">
          <h3>Write together</h3>
          <p>Everyone with the link works in this project at the same time, up to {limits.people} people. You see each other type, and see what each other's programs print.</p>
          {unfit ? <p className="bad">{unfit}</p> : <div className="way-go"><NameField /><button className="run" onClick={() => work.share()}>Make a link</button></div>}
        </section>
      )}
      {live && (
        <section className="way">
          <h3>Watch how it was written</h3>
          <p>A replay plays every change from the start, and shows who made it. Whoever opens its link can watch, and can't change anything here.</p>
          {typeof replay === "object" ? <Link url={replay.url} label="Link to the replay" /> : (
            <button className="plain" disabled={replay === "busy"} onClick={() => void watch()}>{replay === "busy" ? "Making the link" : "Make a link to the replay"}</button>
          )}
          {typeof replay === "object" && <a href={replay.url} target="_blank">Watch it now</a>}
          {replay === "failed" && <p className="bad" role="alert">DevBox couldn't make the link. Check your internet connection and try again.</p>}
        </section>
      )}
      <section className="way">
        <h3>Send a copy</h3>
        <p>Whoever opens the link gets the project as it is now, to keep and change. Nothing they do reaches yours.</p>
        {copying.state === "done" ? (
          <>
            <Link url={copying.url} label="Link to a copy" />
            <h3>Put it in a page</h3>
            <p>Paste this into the HTML of a blog post or a lesson. Readers see this copy with the file you have open now, and can change it and run it right there.</p>
            <Link url={inside(copying.url, about.name, about.active)} label="HTML for another page" what="Copy the HTML" />
          </>
        ) : (
          <button className="plain" disabled={copying.state === "busy" || !work.files.size} onClick={() => void copy()}>{copying.state === "busy" ? "Making the link" : "Make a link to a copy"}</button>
        )}
        {copying.state === "failed" && <p className="bad" role="alert">DevBox couldn't make the link. Check your internet connection and try again.</p>}
        {copying.state === "large" && <p className="bad" role="alert">This project is too large for a link. It can have up to 6 MB as a zip file. Download it and send the file instead.</p>}
        {copying.state === "often" && <p className="bad" role="alert">You've made a lot of links in the last hour. Try again a little later.</p>}
      </section>
      <p className="fine">A shared project is private to whoever has its link, and is stored on DevBox's server. It's deleted {keptDays} days after its last change, and a copy 90 days after someone last opened it. What's in your own browser stays. <a href="/how" target="_blank">See how writing together works</a>.</p>
      {(live || about.copy) && (
        <div className="way-end">
          {live && <button className="plain" onClick={() => (onClose(), work.apart("You left. This project is your own again, and the others still have theirs."))}>Leave, and keep it for myself</button>}
          <button className="link" onClick={() => setReporting(true)}>Report this project</button>
        </div>
      )}
    </Dialog>
  );
}

export function Reporting({ name, onClose }: { name: string; onClose: () => void }) {
  const [why, setWhy] = useState<Reason | null>(null);
  const [words, setWords] = useState("");
  const [state, setState] = useState<"asking" | "sending" | "sent" | "failed" | "enough">("asking");
  const send = async () => {
    if (!why) return;
    setState("sending");
    try {
      const { ok, status } = await fetch("/api/report", { method: "POST", body: JSON.stringify({ name, why, words: words.trim() } satisfies Report) });
      setState(ok ? "sent" : status === 429 ? "enough" : "failed");
    } catch {
      setState("failed");
    }
  };
  if (state === "sent")
    return (
      <Dialog title="Thank you" onClose={onClose}>
        <p>I'll look at this project myself, and take it down if it doesn't belong here. Nobody in it learns who sent this.</p>
      </Dialog>
    );
  return (
    <Dialog title="Report this project" onClose={onClose}>
      <form className="report" onSubmit={(event) => (event.preventDefault(), void send())}>
        <fieldset>
          <legend>What's wrong with it?</legend>
          {(Object.keys(reasons) as Reason[]).map((one) => (
            <label key={one}><input type="radio" name="why" required checked={why === one} onChange={() => setWhy(one)} />{reasons[one]}</label>
          ))}
        </fieldset>
        <label className="words">Anything I should know? You can leave this empty.
          <textarea value={words} maxLength={mostWords} rows={3} onChange={(event) => setWords(event.target.value)} />
        </label>
        {state === "failed" && <p className="bad" role="alert">That didn't get through. Check your internet connection and send it again.</p>}
        {state === "enough" && <p className="bad" role="alert">You've sent a few reports already. Please try again in an hour.</p>}
        <button className="run" disabled={state === "sending"}>{state === "sending" ? "Sending" : "Send the report"}</button>
      </form>
    </Dialog>
  );
}

/** Following a link to a room. It asks for a name once, and says what others will see. */
export function Joining({ work, room, onLeave }: { work: Workspace; room: string; onLeave: () => void }) {
  const [ready, setReady] = useState(() => myName() !== "");
  const [name, setName] = useState(myName);
  useEffect(() => {
    document.title = "A shared project · DevBox";
    if (ready) void work.join(room);
  }, [ready]);
  const status = work.joining?.status;
  if (!ready)
    return (
      <main className="sorry">
        <h1>Someone shared a project with you</h1>
        <p>Everyone with the link can write in it at the same time. The others see your name, your cursor, and what your programs print.</p>
        <form className="way-go" onSubmit={(event) => {
          event.preventDefault();
          callMe(name.trim() || "Someone");
          setReady(true);
        }}>
          <label className="name-field"><span>Your name</span><input autoFocus value={name} maxLength={mostName} autoComplete="nickname" placeholder="Someone" onChange={(event) => setName(event.target.value)} /></label>
          <button className="run">Open the project</button>
        </form>
      </main>
    );
  if (status === "gone")
    return (
      <main className="sorry">
        <h1>This project isn't here any more</h1>
        <p>A shared project is deleted when nobody has changed it for {keptDays} days. If the link was cut short when it was sent, ask for it again.</p>
        <button className="run" onClick={onLeave}>Go to my own projects</button>
      </main>
    );
  if (status === "full")
    return (
      <main className="sorry">
        <h1>This project is full right now</h1>
        <p>{limits.people} people are in it, which is the most it holds. DevBox tries again every few seconds, so you can leave this page open.</p>
        <button className="run" onClick={onLeave}>Go to my own projects</button>
      </main>
    );
  if (status === "offline")
    return (
      <main className="sorry">
        <h1>Can't reach the project yet</h1>
        <p>Check your internet connection. DevBox keeps trying, and opens the project as soon as it can.</p>
        <button className="run" onClick={onLeave}>Go to my own projects</button>
      </main>
    );
  return <main className="sorry" aria-busy="true"><p className="slowly">Opening the shared project</p></main>;
}
