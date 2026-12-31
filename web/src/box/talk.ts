import type { Say } from "../../../project/say.ts";

// A program can print faster than a page can draw. The first lines of each moment go
// straight out, so nothing waits behind a sleep. After that, only the latest are kept.

const post = self.postMessage.bind(self) as (say: Say) => void;
const now = performance.now.bind(performance);
const later = self.setTimeout.bind(self);

const moment = 100;
const free = 50;
const most = 20_000;
const lines = 1000;

let began = 0;
let sent = 0;
let held: { kind: "out" | "err" | "warn"; text: string } | null = null;
let left = 0;
let waiting = false;

export function say(what: Say) {
  if (what.kind !== "out" && what.kind !== "err" && what.kind !== "warn") {
    flush();
    return post(what);
  }
  const time = now();
  if (time - began > moment) {
    flush();
    began = time;
    sent = 0;
  }
  if (sent++ < free && what.text.length < most) return post(what);
  if (held && held.kind !== what.kind) flush();
  held ??= { kind: what.kind, text: "" };
  held.text += what.text;
  if (held.text.length > most * 2) {
    const cut = held.text.indexOf("\n", held.text.length - most) + 1 || held.text.length - most;
    left += held.text.length - (held.text.length - cut);
    held.text = held.text.slice(cut);
  }
  if (!waiting) {
    waiting = true;
    later(() => {
      waiting = false;
      flush();
    }, moment);
  }
}

export function flush() {
  // Very short lines take as long to draw as long ones.
  let cut = held?.text.length ?? 0;
  for (let n = 0; n <= lines && cut > 0; n++) cut = held!.text.lastIndexOf("\n", cut - 1);
  if (held && cut > 0) {
    left += cut + 1;
    held.text = held.text.slice(cut + 1);
  }
  if (left) post({ kind: "note", text: `The program printed too fast, so ${left.toLocaleString("en")} characters were left out here.` });
  left = 0;
  if (held) post(held);
  held = null;
}

/**
 * Waits for the visitor to type a line. A worker can only stand still for a network
 * request, so the line travels by way of the server, which forgets it at once.
 */
export function ask(address: string): string {
  const at = `${address}/${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  say({ kind: "ask", at });
  // The server may be away for a moment, as when a new version of it starts.
  for (let misses = 0; misses < 20; ) {
    const request = new XMLHttpRequest();
    request.open("GET", at, false);
    try {
      request.send();
      if (request.status === 200) return request.responseText;
      if (request.status === 204) continue;
    } catch {
      // counted below
    }
    misses++;
    for (const from = now(); now() - from < 1000; );
  }
  throw new Error("DevBox couldn't pass on what you typed. Check your internet connection, then run it again.");
}
