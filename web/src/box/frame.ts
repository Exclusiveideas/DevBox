import type { Start } from "../../../project/say.ts";
import source from "./worker.ts?worker&url";

// This page is sandboxed: it has no address of its own, so a program in here can't reach
// saved projects or cookies. It only starts workers, stops them, and passes messages on.

type Order = { run: number; start: Start } | { stop: true } | { warm: Start["kind"] };

// A page without an address can't start a module worker, so a tiny plain one imports the
// real one, and keeps what arrives before that has loaded.
const starter = URL.createObjectURL(new Blob([`
  self.early = [];
  self.onmessage = (event) => early.push(event);
  import(${JSON.stringify(new URL(source, location.href).href)}).catch(() => {
    postMessage({ kind: "err", text: "A part of DevBox couldn't be downloaded. Check your internet connection, then run it again.\\n" });
    postMessage({ kind: "end", ok: false });
  });
`], { type: "text/javascript" }));
const make = () => new Worker(starter);

let running: Worker | null = null;
let spare: { kind: Start["kind"]; worker: Worker } | null = null;

addEventListener("message", ({ data, source: from }: MessageEvent<Order>) => {
  if (from !== parent) return;
  if ("warm" in data) {
    if (spare?.kind === data.warm) return;
    spare?.worker.terminate();
    spare = { kind: data.warm, worker: make() };
    spare.worker.postMessage(data);
    return;
  }
  running?.terminate();
  running = null;
  if ("stop" in data) return;
  const { run, start } = data;
  const worker = (running = spare?.kind === start.kind ? spare.worker : make());
  if (spare?.worker === worker) spare = null;
  worker.onmessage = ({ data: say }) => parent.postMessage({ run, say }, "*");
  worker.onerror = (event) => {
    event.preventDefault();
    parent.postMessage({ run, say: { kind: "err", text: `${event.message || "This browser couldn't start the program."}\n` } }, "*");
    parent.postMessage({ run, say: { kind: "end", ok: false } }, "*");
  };
  worker.postMessage(start);
});

parent.postMessage({ ready: true }, "*");
