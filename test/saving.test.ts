import "fake-indexeddb/auto";
import { expect, test, vi } from "vitest";
import type { Content } from "../project/files.ts";
import { Keep } from "../web/src/keep.ts";
import { Workspace } from "../web/src/workspace.ts";

vi.stubGlobal("BroadcastChannel", undefined);

/** The same numbers each time, so a failure can be repeated. */
function dice(seed: number) {
  return (most: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % most;
  };
}

test("random typing, switching, moving and deleting never loses or misplaces a letter", async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const roll = dice(seed);
    const name = `random ${seed}`;
    let work = new Workspace(new Keep(indexedDB, name));
    await work.start(null);
    const model = new Map<string, Map<string, Content>>([[work.about!.id, new Map(work.files)]]);
    for (let step = 0; step < 200; step++) {
      const id = work.about!.id;
      const mine = model.get(id)!;
      const paths = [...mine.keys()];
      const path = paths[roll(paths.length)];
      switch (roll(13)) {
        case 6: { // Back to an earlier version, and perhaps on again.
          const [version] = await work.keep.versions.list(id);
          if (!version) break;
          const files = await work.keep.versions.files(version);
          const { undo } = work.restore(files);
          if (roll(2)) undo();
          else model.set(id, new Map(files));
          break;
        }
        case 0: {
          const fresh = `f${roll(4)}/n${step}.js`;
          work.add(new Map([[fresh, `${step}`]]));
          mine.set(fresh, `${step}`);
          break;
        }
        case 1:
          if (path) {
            const to = `m${step}.js`;
            work.move(path, to);
            mine.set(to, mine.get(path)!);
            mine.delete(path);
          }
          break;
        case 2:
          if (path) {
            const undo = work.delete(path);
            if (roll(2)) undo();
            else mine.delete(path);
          }
          break;
        case 3:
          work.create("Another", "js");
          model.set(work.about!.id, new Map(work.files));
          break;
        case 4:
          await work.open(work.projects[roll(work.projects.length)]!.id);
          break;
        case 5: // The page is closed as soon as everything is on disk, and opened again.
          await work.keep.settled();
          work = new Workspace(new Keep(indexedDB, name));
          await work.start(id);
          break;
        default:
          if (path) {
            const text = `${String(mine.get(path))}${step} `;
            if (roll(2)) work.show(path);
            work.type(id, path, text);
            mine.set(path, text);
          }
      }
    }
    await work.keep.settled();
    const after = new Keep(indexedDB, name);
    expect((await after.projects()).map(({ id }) => id).sort()).toEqual([...model.keys()].sort());
    for (const [id, files] of model) expect(new Map([...(await after.files(id))].sort()), `seed ${seed}`).toEqual(new Map([...files].sort()));
  }
});

test("typing that arrives late can't reach another project", async () => {
  const work = new Workspace(new Keep(indexedDB, "late"));
  await work.start(null);
  const first = work.about!.id;
  work.create("Second", "page");
  work.type(first, "script.js", "wrong");
  expect(work.files.get("script.js")).not.toBe("wrong");
});

test("a failed save is kept and tried again", async () => {
  const keep = new Keep(indexedDB, "failing");
  await keep.projects();
  const real = IDBObjectStore.prototype.put;
  let fails = 2;
  IDBObjectStore.prototype.put = function (...args) {
    if (fails-- > 0) throw new DOMException("full", "QuotaExceededError");
    return real.apply(this, args);
  };
  keep.file("p", "a.js", "one");
  await vi.waitFor(() => expect(keep.problem).toMatch(/space/));
  expect(keep.saved).toBe(false);
  keep.file("p", "a.js", "two");
  await keep.settled();
  IDBObjectStore.prototype.put = real;
  expect(keep.problem).toBeNull();
  expect(await keep.files("p")).toEqual(new Map([["a.js", "two"]]));
});
