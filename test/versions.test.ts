import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { difference } from "../project/difference.ts";
import { examples } from "../project/examples.ts";
import { templates } from "../project/templates.ts";
import { wrongIn } from "../project/wrong.ts";
import { Keep } from "../web/src/keep.ts";
import { worthKeeping, type Version } from "../web/src/versions.ts";
import { Workspace } from "../web/src/workspace.ts";

vi.stubGlobal("BroadcastChannel", undefined);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T10:00:00") }));
afterEach(() => void vi.useRealTimers());
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

const versionsOf = async (work: Workspace) => {
  const list = await work.keep.versions.list(work.about!.id);
  return Promise.all(list.map(async (version) => Object.fromEntries(await work.keep.versions.files(version))));
};

test("a version is kept when work starts, and every five minutes while it goes on", async () => {
  const work = new Workspace(new Keep(indexedDB, "often"));
  work.create("Mine", new Map([["a.js", "0"]]));
  const { id } = work.about!;
  for (let minute = 1; minute <= 12; minute++) {
    later(1);
    work.type(id, "a.js", String(minute));
  }
  expect((await versionsOf(work)).map((files) => files["a.js"])).toEqual(["10", "5", "0"]);
  later(3); // a pause
  work.type(id, "a.js", "back");
  expect((await versionsOf(work))[0]).toEqual({ "a.js": "12" });
});

test("going back brings back files, takes out newer ones, and can be undone", async () => {
  const work = new Workspace(new Keep(indexedDB, "back"));
  const picture = new Uint8Array([1, 2, 0, 3]);
  work.create("Mine", new Map<string, string | Uint8Array>([["a.js", "one"], ["b.css", "b"], ["c.png", picture]]));
  const { id } = work.about!;
  work.type(id, "a.js", "two");
  work.delete("b.css");
  work.add(new Map([["new.js", "new"]]));
  const now = new Map(work.files);
  const [newest, oldest] = await work.keep.versions.list(id);
  expect(Object.fromEntries(await work.keep.versions.files(newest!))).toEqual({ "a.js": "two", "b.css": "b", "c.png": picture });
  const { undo } = work.restore(await work.keep.versions.files(oldest!));
  await work.keep.settled();
  expect(Object.fromEntries(await work.keep.files(id))).toEqual({ "a.js": "one", "b.css": "b", "c.png": picture });
  expect((await versionsOf(work))[0]).toEqual(Object.fromEntries(now));
  undo();
  await work.keep.settled();
  expect(await work.keep.files(id)).toEqual(now);
});

test("a deleted project takes its versions along, and leaves the others'", async () => {
  const work = new Workspace(new Keep(indexedDB, "gone"));
  const make = async (name: string) => {
    work.create(name, new Map([["a.js", name]]));
    work.type(work.about!.id, "a.js", "changed");
    return work.about!.id;
  };
  const [first, second] = [await make("one"), await make("two")];
  await work.remove(first);
  expect(await work.keep.versions.list(first)).toEqual([]);
  expect(await work.keep.versions.list(second)).toHaveLength(1);
});

test("recent versions are close together, older ones far apart, and files that nobody needs go", () => {
  const now = Date.now();
  const every = (minutes: number, count: number): Version[] =>
    Array.from({ length: count }, (_, n) => ({ project: "p", time: now - n * minutes * 60_000, files: [{ path: "a", piece: String(n), size: 10 }] }));
  const kept = worthKeeping(every(5, 5000), now);
  expect(kept.slice(0, 20)).toEqual(every(5, 20));
  expect(kept.length).toBeLessThanOrEqual(100);
  expect((now - kept.at(-1)!.time) / 86_400_000).toBeGreaterThan(14);
  // Kept once, they stay kept, so that no version vanishes while an equal one stays.
  expect(worthKeeping(kept, now)).toEqual(kept);
  const large = every(5, 10).map((version) => ({ ...version, files: [{ ...version.files[0]!, size: 15_000_000 }] }));
  expect(worthKeeping(large, now)).toHaveLength(2);
});

test("the difference between two texts turns one into the other, and never splits an emoji", () => {
  for (const [old, text] of [["", "a"], ["abc", "abXc"], ["aaa", "aa"], ["😀", "😁"], ["x😀y", "x😀😀y"], ["🙀", "😀"], ["same", "same"]] as const) {
    const edit = difference(old, text);
    expect(edit ? old.slice(0, edit.from) + edit.insert + old.slice(edit.to) : old).toBe(text);
    if (edit) for (const part of [edit.insert, old.slice(0, edit.from)]) expect(part.isWellFormed()).toBe(true);
  }
});

test("no project that DevBox starts with has a mistake", () => {
  for (const { files } of [...examples, ...templates])
    for (const [path, content] of Object.entries(files)) expect(wrongIn(path, String(content)), path).toBeNull();
});

test("a mistake is found where it is", () => {
  const at = (path: string, text: string) => {
    const wrong = wrongIn(path, text);
    return wrong && `${wrong.line}:${wrong.column} ${wrong.message}`;
  };
  expect(at("a.js", "let a = 1;\nfoo(;\n")).toBe("2:5 ; isn't expected here");
  expect(at("a.js", "function a() {\n")).toMatch(/^2:1 The file ends/);
  expect(at("a.ts", "let a: = 3")).toMatch(/^1:/);
  expect(at("a.ts", "type A = { b: string };\nlet a: A = { b: '' } satisfies A;")).toBeNull();
  expect(at("a.js", "import a from 'a';\nawait a();\n")).toBeNull();
  expect(at("a.cjs", "const a = require('a');\nif (a) return;\n")).toBeNull();
  expect(at("a.json", '{\n  "a": 1,\n}')).toMatch(/^3:1/);
  expect(at("a.css", "a { b: c;\nd { e: '}' }")).toBe("1:3 This { is never closed");
  expect(at("a.css", "a::before { content: '{'; } /* { */")).toBeNull();
  expect(at("notes.txt", "{ (")).toBeNull();
});
