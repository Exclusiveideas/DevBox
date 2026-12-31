import type { Start } from "../../../project/say.ts";

// This page is sandboxed: it has no address of its own, so a program in here can't reach
// saved projects or cookies. It only starts workers, stops them, and passes messages on.

type Order = { code: string } | { run: number; start: Start } | { stop: true } | { warm: Start["kind"] } | { check: unknown };

// A page without an address can't start a module worker, so a tiny plain one imports the
// real one, and keeps what arrives before that has loaded.
let starter = "";
const address = (code: string) => URL.createObjectURL(new Blob([code], { type: "text/javascript" }));

function make() {
  const worker = new Worker(starter);
  const { port1, port2 } = new MessageChannel();
  worker.postMessage(null, [port1]);
  parent.postMessage({ parts: port2 }, "*", [port2]);
  return worker;
}

let running: Worker | null = null;
let spare: { kind: Start["kind"]; worker: Worker } | null = null;
/** A file to look over, until there's an answer. */
let check: unknown = null;

// The spare Python looks a file over while it waits for a program.
function look() {
  if (!check || spare?.kind !== "py") return;
  spare.worker.onmessage = ({ data }) => {
    if (!data?.checked) return;
    check = null;
    parent.postMessage(data, "*");
  };
  spare.worker.postMessage({ check });
}

addEventListener("message", ({ data, source: from }: MessageEvent<Order>) => {
  if (from !== parent) return;
  if ("code" in data) {
    starter = address(`
      self.early = [];
      self.onmessage = ({ ports }) => {
        self.parts = ports[0];
        self.onmessage = (event) => early.push(event);
        import(${JSON.stringify(address(data.code))}).catch((error) => {
          postMessage({ kind: "err", text: "This browser couldn't start the program. " + error + "\\n" });
          postMessage({ kind: "end", ok: false });
        });
      };
    `);
    return;
  }
  if ("warm" in data) {
    if (spare?.kind === data.warm) return;
    spare?.worker.terminate();
    spare = { kind: data.warm, worker: make() };
    spare.worker.postMessage(data);
    look();
    return;
  }
  if ("check" in data) {
    check = data.check;
    look();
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
