import { expect, test } from "vitest";
import { isChange } from "../room/check.ts";
import type { Change } from "../room/change.ts";
import { Room } from "../room/room.ts";

function dice(seed: number) {
  return (most: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % most;
  };
}
const look = (room: Room) => ({ title: room.title, files: Object.fromEntries([...room.contents()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, content]) => [path, String(content)])) });

function people(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const room = new Room(`p${i}`);
    const made: Change[] = [];
    room.onChange = (change) => {
      expect(isChange(change)).toBe(true);
      made.push(JSON.parse(JSON.stringify(change)));
    };
    return { room, made };
  });
}
/** Gives everyone everything, in an order that differs for each. */
function meet(all: ReturnType<typeof people>) {
  for (const { room } of all) {
    let left = all.toReversed().flatMap(({ made }) => made).filter((change) => !room.knows(change));
    while (left.length) {
      const next = left.filter((change) => !(room.ready(change) && (room.apply(change), true)));
      if (next.length === left.length) throw new Error("Nothing fits");
      left = next;
    }
  }
}

test("everyone ends up with the same project after writing, moving and deleting at once", () => {
  for (let seed = 1; seed <= 150; seed++) {
    const roll = dice(seed);
    const all = people(3);
    all[0]!.room.add("index.html", "<h1>hello</h1>");
    for (let step = 0; step < 100; step++) {
      const { room } = all[roll(3)]!;
      const files = [...room.files.values()];
      const file = files[roll(files.length)];
      const path = ["a.js", "b.js", "a.js/c.js", "page/index.html"][roll(4)]!;
      const what = roll(12);
      if (what === 0 || !file) room.add(path, `new ${step}`);
      else if (what === 1) room.move(file, path);
      else if (what === 2) room.move(file, null);
      else if (what === 3) room.retitle(`Title ${roll(9)}`);
      else if (what === 4 && !roll(4)) room.fill(file, new Uint8Array([1, roll(200), 0]));
      else {
        const length = file.text.length;
        const from = roll(length + 1);
        const to = from + roll(Math.min(6, length - from) + 1);
        const before = file.text.toString();
        const second = to < length ? [{ from: length, to: length, insert: "!" }] : [];
        const insert = "xyz".slice(roll(4));
        room.edit(file, [{ from, to, insert }, ...second]);
        expect(file.text.toString()).toBe(before.slice(0, from) + insert + before.slice(to) + (second.length ? "!" : ""));
      }
      if (!roll(25)) meet(all);
    }
    meet(all);
    for (const { room } of all) expect(look(room), `seed ${seed}`).toEqual(look(all[0]!.room));
  }
});

test("a deleted file comes back with what others wrote in it", () => {
  const all = people(2);
  const file = all[0]!.room.add("note.txt", "one");
  meet(all);
  all[0]!.room.move(file, null);
  const theirs = all[1]!.room.files.get("note.txt")!;
  all[1]!.room.edit(theirs, [{ from: 3, to: 3, insert: " two" }]);
  meet(all);
  expect(all[1]!.room.size).toBe(0);
  all[0]!.room.move(file, "note.txt");
  meet(all);
  expect(look(all[1]!.room).files).toEqual({ "note.txt": "one two" });
});

test("nothing odd gets past the check", () => {
  const base = { site: "a", count: 1, time: 1 };
  for (const bad of [
    null, 5, {}, base, { ...base, t: "file", path: "../x" }, { ...base, t: "file", path: "" }, { ...base, t: "who", name: "" },
    { ...base, t: "type", on: "a:1", at: null, side: "left", text: "x" }, { ...base, t: "type", on: "a", at: null, side: "right", text: "x" },
    { ...base, t: "cut", on: "a:1", cut: [["a", 1, 0]] }, { ...base, t: "bytes", on: "a:1", data: "%%%%" }, { ...base, t: "file", path: "a", count: 0 },
    { ...base, t: "file", path: "a", site: "__proto__" },
  ]) expect(isChange(bad), JSON.stringify(bad)).toBe(false);
});
