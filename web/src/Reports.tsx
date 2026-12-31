import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Files } from "../../project/files.ts";
import { unpack } from "../../project/zip.ts";
import { isChange } from "../../room/check.ts";
import { reasons, type Reported, type Seen } from "../../room/report.ts";
import { Room } from "../../room/room.ts";

// The key only lasts as long as this tab.
const kept = () => sessionStorage.getItem("key") ?? "";

const ask = (key: string, path = "", act?: "keep" | "remove") =>
  fetch(`/api/reports${path}`, { headers: { Authorization: `Bearer ${key}` }, ...(act && { method: "POST", body: JSON.stringify({ act }) }) });

const troubles: Record<number, string> = {
  401: "That isn't the key.",
  429: "Too many wrong keys. Try again in an hour.",
  503: "No key has been set. Add a setting called REPORTS_KEY, with at least 12 letters or numbers, to this project on the deploy platform.",
};

/** For whoever runs this site: what people reported, and what to do about it. */
export function Reports() {
  const [key, setKey] = useState(kept);
  const [all, setAll] = useState<Reported[] | null>(null);
  const [trouble, setTrouble] = useState("");

  const load = useCallback(async (tried: string) => {
    try {
      const answer = await ask(tried);
      if (!answer.ok) {
        sessionStorage.removeItem("key");
        setAll(null);
        return setTrouble(troubles[answer.status] ?? "Something went wrong. Try again.");
      }
      sessionStorage.setItem("key", tried);
      setTrouble("");
      setAll((await answer.json()) as Reported[]);
    } catch {
      setTrouble("DevBox can't reach the server. Check your internet connection.");
    }
  }, []);
  useEffect(() => {
    document.title = "Reports · DevBox";
    if (kept()) void load(kept());
  }, [load]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void load(key);
  };

  return (
    <main className="reports">
      <h1>Reports</h1>
      {trouble && <p className="bad" role="alert">{trouble}</p>}
      {!all ? (
        <form className="way-go" onSubmit={submit}>
          <label className="name-field"><span>Your key</span><input type="password" value={key} autoComplete="current-password" onChange={(event) => setKey(event.target.value)} /></label>
          <button className="run">Open</button>
        </form>
      ) : all.length ? all.map((one) => <One key={one.name} reported={one} secret={key} onDone={() => void load(key)} />) : <p>There's nothing to look at.</p>}
    </main>
  );
}

function One({ reported: { name, reports }, secret, onDone }: { reported: Reported; secret: string; onDone: () => void }) {
  const [files, setFiles] = useState<Files | null>(null);
  const [sure, setSure] = useState(false);
  const [trouble, setTrouble] = useState(false);

  const look = async () => {
    try {
      const answer = await ask(secret, `/${name}`);
      if (!answer.ok) return setTrouble(true);
      const seen = (await answer.json()) as Seen;
      if ("zip" in seen) return setFiles(unpack(Uint8Array.from(atob(seen.zip), (letter) => letter.charCodeAt(0))).files);
      const room = new Room("owner");
      for (const change of seen.changes) if (isChange(change)) room.apply(change);
      setFiles(room.contents());
    } catch {
      setTrouble(true);
    }
  };
  const act = async (what: "keep" | "remove") => {
    try {
      if ((await ask(secret, `/${name}`, what)).ok) return onDone();
    } catch {
      // Said below.
    }
    setTrouble(true);
  };

  return (
    <article>
      <h2>{reports.length === 1 ? "1 report" : `${reports.length} reports`}</h2>
      <ul>{reports.map(({ why, words, at }, n) => <li key={n}><b>{reasons[why]}</b> <time>{new Date(at).toLocaleString("en")}</time>{words && <p>{words}</p>}</li>)}</ul>
      {files && [...files].map(([path, content]) => (
        <details key={path}><summary>{path}</summary><pre>{typeof content === "string" ? content : `Not text, ${content.length.toLocaleString("en")} bytes`}</pre></details>
      ))}
      {trouble && <p className="bad" role="alert">That didn't work. Try again.</p>}
      <div className="way-end">
        {!files && <button className="run" onClick={() => void look()}>Look at the files</button>}
        <button className="plain" onClick={() => void act("keep")}>Leave it up</button>
        {sure ? <button className="danger" onClick={() => void act("remove")}>Delete it for good</button> : <button className="plain" onClick={() => setSure(true)}>Take it down</button>}
      </div>
    </article>
  );
}
