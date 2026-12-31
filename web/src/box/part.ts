import type { Part, Wanted } from "../parts.ts";

// Taken away before any program starts.
const port = (self as unknown as { parts?: MessagePort }).parts!;
delete (self as unknown as { parts?: MessagePort }).parts;

const waiting = new Map<number, (body: ArrayBuffer | null) => void>();
let last = 0;
port.onmessage = ({ data }: MessageEvent<Part>) => {
  waiting.get(data.id)?.(data.body);
  waiting.delete(data.id);
};

/** A part of DevBox, or a Python package, by way of the page that can keep it. */
export async function part(name: string, integrity?: string): Promise<ArrayBuffer> {
  const body = await new Promise<ArrayBuffer | null>((done) => {
    waiting.set(++last, done);
    port.postMessage({ id: last, name, integrity } satisfies Wanted);
  });
  if (!body) throw new Error("A part of DevBox couldn't be downloaded. Check your internet connection, then run it again.");
  return body;
}
