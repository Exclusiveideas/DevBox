import { expect, test } from "vitest";
import type { Change } from "../room/change.ts";
import { Room } from "../room/room.ts";
import { Tape, type Saved } from "../room/tape.ts";

/** Two people write for a while, and every moment is written down. */
function record() {
  const history: Saved[] = [];
  const seen: { at: number; look: string }[] = [];
  let at = 1_000_000;
  const [ada, ben] = [new Room("ada"), new Room("ben")];
  const look = (room: Room) => JSON.stringify([...room.contents()]);
  for (const [me, other] of [[ada, ben], [ben, ada]] as const)
    me.onChange = (change: Change) => {
      other.apply(change);
      history.push([at, change]);
      seen.push({ at, look: look(me) });
    };
  ada.retitle("Snake");
  ada.add("main.py", "print('one')\n");
  ada.who("Ada");
  ben.who("Ben");
  let seed = 7;
  const roll = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
  for (let i = 0; i < 4000; i++) {
    at += roll(20) ? roll(300) : 600_000;
    const me = roll(2) ? ada : ben;
    const files = [...me.files.values()];
    const file = files[roll(files.length)];
    const what = roll(60);
    if (!file || what === 0) me.add(`f${i}.js`, "x");
    else if (what === 1) me.move(file, null);
    else if (what < 4) me.ran(file.path!, roll(2) === 0);
    else {
      const from = roll(file.text.length + 1);
      me.edit(file, [{ from, to: Math.min(file.text.length, from + roll(3)), insert: "ab".slice(0, roll(3)) }]);
    }
  }
  return { history, seen, ada, look };
}

test("a replay shows each moment as it was, in any order", () => {
  const { history, seen, ada, look } = record();
  const tape = new Tape(history);
  expect(tape.people.toSorted()).toEqual(["Ada", "Ben"]);
  expect([...tape.room.contents()]).toEqual([["main.py", "print('one')\n"]]);
  expect(tape.room.title).toBe("Snake");
  const looks = new Set(seen.map((one) => one.look));
  const once = new Map<number, string>();
  for (const part of [0.5, 0.2, 0.9, 0.1, 0.75, 0.3, 0.9, 0.5, 0.2, 0.75]) {
    tape.go(tape.length * part);
    expect(look(tape.room)).toBe(once.get(part) ?? look(tape.room));
    once.set(part, look(tape.room));
    expect(looks.has(look(tape.room))).toBe(true);
    const { pen } = tape;
    if (pen) expect(pen.to).toBeLessThanOrEqual(pen.file.text.length);
  }
  tape.go(tape.length);
  expect(look(tape.room)).toBe(look(ada));
  // Long pauses are cut, so ten minutes of thinking takes a second.
  expect(tape.length).toBeLessThan(4000 * 1200);
  expect(tape.runs.every(({ time }) => time <= tape.length)).toBe(true);
  expect(tape.stretches.every(({ from, to }, n, all) => from <= to && (n === 0 || all[n - 1]!.who !== all[n]!.who))).toBe(true);
});

test("someone without a name is in the replay too", () => {
  const history: Saved[] = [];
  let at = 5000;
  const room = new Room("ada");
  room.onChange = (change) => history.push([at, change]);
  const file = room.add("a.js", "one");
  at += 4000;
  room.edit(file, [{ from: 3, to: 3, insert: "!" }]);
  const ben = new Room("ben");
  for (const [, change] of history) ben.apply(change);
  ben.onChange = room.onChange;
  at += 60_000;
  ben.who("Ben");
  ben.edit(ben.files.get("a.js")!, [{ from: 4, to: 4, insert: "?" }]);
  const tape = new Tape(history);
  expect(tape.room.content(tape.room.files.get("a.js")!)).toBe("one");
  expect(tape.people).toEqual(["Someone", "Ben"]);
  expect(tape.stretches.map(({ who }) => who)).toEqual(["Someone", "Ben"]);
});

test("a room where nobody wrote anything has nothing to play", () => {
  expect(new Tape([]).length).toBe(0);
});
