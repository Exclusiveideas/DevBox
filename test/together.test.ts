import "fake-indexeddb/auto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { theEnd } from "../web/src/together.ts";
import { Keep } from "../web/src/keep.ts";
import { Workspace } from "../web/src/workspace.ts";

// Several people's workspaces, against the real server.

const port = 4920;
const folder = mkdtempSync(join(tmpdir(), "devbox-"));
const server = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(port), DATA: folder }, stdio: ["ignore", "pipe", "inherit"] });

beforeAll(async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("location", { origin: `http://localhost:${port}` });
  vi.stubGlobal("localStorage", { getItem: () => "Ada" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("removeEventListener", () => {});
  await new Promise((ready) => server.stdout.once("data", ready));
});
afterAll(() => {
  server.kill();
  rmSync(folder, { recursive: true, force: true });
});

/** Keeps a copy of each file the way the editor does: by small changes. */
function follow(work: Workspace) {
  const seen = new Map<string, string>();
  work.onText(({ key, elsewhere, patches }) => {
    const known = seen.get(key);
    if (known === undefined || !elsewhere) return void seen.delete(key);
    let text = known;
    for (const { from, to, insert } of patches!) text = text.slice(0, from) + insert + text.slice(to);
    seen.set(key, text);
  });
  return seen;
}
const done = (work: Workspace) => vi.waitFor(() => expect([work.live?.status, work.live?.waiting]).toEqual(["online", 0]), 5000);
const look = (work: Workspace) => [work.about!.name, [...work.files].sort(([a], [b]) => (a < b ? -1 : 1))];

test("everyone who edits, moves, deletes, leaves and returns ends up with the same project", async () => {
  const roll = (most: number) => Math.floor(Math.random() * most);
  const people: { work: Workspace; name: string; seen: Map<string, string> }[] = [];
  const come = async (name: string, room?: string) => {
    const work = new Workspace(new Keep(indexedDB, name));
    if (room) {
      await work.join(room);
      await vi.waitFor(() => expect(work.about).not.toBeNull(), 5000);
    } else await work.start(null);
    return { work, name, seen: follow(work) };
  };
  people.push(await come("one"));
  const maker = people[0]!.work;
  maker.add(new Map([["logo.png", new Uint8Array([1, 2, 3])]]));
  const before = look(maker);
  maker.share();
  expect(look(maker)).toEqual(before);
  const room = maker.about!.room!;
  await done(maker);
  people.push(await come("two", room), await come("three", room));
  expect(look(people[1]!.work)).toEqual(before);

  for (let step = 0; step < 900; step++) {
    const person = people[roll(3)]!;
    const { work, seen } = person;
    const paths = [...work.files.keys()];
    const path = paths[roll(paths.length)];
    const what = roll(60);
    if (!path || what === 0) work.add(new Map([[`new ${roll(20)}.js`, "fresh\r\nfile"]]));
    else if (what === 1) work.move(path, `to/${roll(20)} ${step}.js`);
    else if (what === 2) {
      const undo = work.delete(path);
      if (roll(2)) undo();
    } else if (what === 3) work.rename(`Name ${step}`);
    else if (what === 5) {
      const [version] = await work.keep.versions.list(work.about!.id);
      if (!version) continue;
      const files = await work.keep.versions.files(version);
      const { undo } = work.restore(files);
      expect(look(work)[1]).toEqual([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
      if (roll(2)) undo();
    } else if (what === 4 && step % 3 === 0) {
      work.live!.drop();
      await work.keep.settled();
      work.live!.close();
      people[people.indexOf(person)] = await come(person.name, room);
    } else {
      const text = work.files.get(path)!;
      if (typeof text !== "string") continue;
      const key = work.keyOf(path);
      if (!seen.has(key)) seen.set(key, text);
      const from = roll(text.length + 1);
      const to = Math.min(text.length, from + (roll(3) ? 0 : roll(9)));
      const insert = "abc 😀 def".slice(0, roll(9));
      const next = text.slice(0, from) + insert + text.slice(to);
      const mine = seen.get(key);
      expect(mine).toBe(text);
      work.type(work.about!.id, key, next, [{ from, to, insert }]);
      expect(work.files.get(path)).toBe(next);
      seen.set(key, next);
    }
    if (!roll(6)) await new Promise((later) => setTimeout(later, roll(12)));
  }
  for (const { work } of people) await done(work);
  await vi.waitFor(() => {
    for (const { work } of people) expect(look(work)).toEqual(look(people[0]!.work));
  }, 5000);
  for (const { work, seen } of people) for (const [key, text] of seen) if (work.pathOf(key)) expect(work.files.get(work.pathOf(key)!)).toBe(text);

  // Leaving keeps everything, in this browser only.
  const { work, name } = people[2]!;
  const last = look(work);
  work.apart();
  await work.keep.settled();
  work.add(new Map([["mine.txt", "only mine"]]));
  await work.keep.settled();
  const again = new Workspace(new Keep(indexedDB, name));
  await again.start(work.about!.id);
  expect(again.live).toBeNull();
  expect(again.files.get("mine.txt")).toBe("only mine");
  expect(again.files.size).toBe((last[1] as unknown[]).length + 1);
  expect(people[0]!.work.files.has("mine.txt")).toBe(false);
  for (const one of people) one.work.live?.close();
}, 40_000);

test("work that a room refuses is kept as a project", async () => {
  const work = new Workspace(new Keep(indexedDB, "refused"));
  await work.start(null);
  work.share();
  await done(work);
  const told: string[] = [];
  work.onTold(({ text }) => told.push(text));
  // The page stops people long before this. Offline together, they can still get here.
  const path = "script.js";
  const text = "x".repeat(650_000);
  work.type(work.about!.id, work.keyOf(path), text, [{ from: 0, to: String(work.files.get(path)).length, insert: text }]);
  await vi.waitFor(() => expect(told[0]).toMatch(/my version/), 5000);
  await done(work);
  expect(String(work.files.get(path)).length).toBeLessThan(650_000);
  await work.open(work.projects.find(({ name }) => name.endsWith("my version"))!.id);
  expect(work.live).toBeNull();
  expect(work.files.get(path)).toBe(text);
});

test("a long result is cut to its end", () => {
  const entries = Array.from({ length: 50 }, (_, id) => ({ id, kind: "out" as const, text: "\u0001".repeat(9000) }));
  const end = theEnd(entries);
  expect(JSON.stringify(end).length).toBeLessThanOrEqual(60_000);
  expect(end.at(-1)!.id).toBe(49);
  expect(theEnd(entries.slice(0, 1))).toEqual(entries.slice(0, 1));
});
