import { expect, test } from "vitest";
import { Text, type Beside, type Patch, type Range, type Side } from "../room/text.ts";
import { Letters } from "./help/letters.ts";

function dice(seed: number) {
  return (most: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 8) % most;
  };
}

type Edit = { site: string; from: number; at: Beside; side: Side; text: string } | { site: string; cut: Range[] };

/** One person, with their own copy, and the text as their editor shows it. */
class Person {
  text = new Text();
  shown = "";
  counted = 1;
  heard = new Map<string, number>(); // how much of each person's list they have
  mine: Edit[] = [];
  site: string;
  constructor(site: string) {
    this.site = site;
  }
  private show(patches: Patch[]) {
    for (const { from, to, insert } of patches) this.shown = this.shown.slice(0, from) + insert + this.shown.slice(to);
  }
  take(edit: Edit) {
    this.show("cut" in edit ? this.text.cut(edit.cut) : [this.text.type(edit.site, edit.from, edit.at, edit.side, edit.text)]);
  }
  write(place: number, cut: number, text: string) {
    const edits: Edit[] = [];
    if (cut) edits.push({ site: this.site, cut: this.text.ranges(place, place + cut) });
    if (text) edits.push({ site: this.site, from: this.counted, ...this.text.spot(place), text });
    // The cut and the new letters are worked out together, as they are for one paste.
    for (const edit of edits) this.take(edit);
    this.counted += text.length;
    this.mine.push(...edits);
  }
}

test("people who write at once end up with the same text, whatever order it arrives in", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const roll = dice(seed);
    const people = ["a", "b", "c", "d"].slice(0, 2 + roll(3)).map((site) => new Person(site));
    const simple = new Letters();
    const known: Edit[] = [];
    // An edit can only arrive after everything its writer had seen.
    const seen = new Map<Edit, Map<string, number>>();
    const deliver = (to: Person, from: Person, most: number) => {
      if (to === from) return;
      for (let i = to.heard.get(from.site) ?? 0; i < from.mine.length && most-- > 0; i++) {
        const edit = from.mine[i]!;
        for (const [site, count] of seen.get(edit)!) if (site !== to.site && (to.heard.get(site) ?? 0) < count) return;
        to.take(edit);
        to.heard.set(from.site, i + 1);
      }
    };
    for (let step = 0; step < 120; step++) {
      const one = people[roll(people.length)]!;
      if (roll(3)) {
        const length = one.shown.length;
        const place = roll(4) ? roll(length + 1) : length;
        const cut = roll(3) ? 0 : roll(Math.min(12, length - place) + 1);
        const text = cut && roll(2) ? "" : "abcdefghijklmnopqrstuvwxyz0123456789".slice(roll(20)).slice(0, roll(4) ? 1 : 1 + roll(12));
        const expected = one.shown.slice(0, place) + text + one.shown.slice(place + cut);
        const already = one.mine.length;
        one.write(place, cut, text);
        expect(one.shown).toBe(expected);
        for (const edit of one.mine.slice(already)) {
          seen.set(edit, new Map(one.heard));
          known.push(edit);
        }
      } else deliver(one, people[roll(people.length)]!, roll(6));
      expect(one.text.toString()).toBe(one.shown);
      expect(one.text.length).toBe(one.shown.length);
    }
    for (let round = 0; round < 400; round++) for (const to of people) for (const from of people) deliver(to, from, 9999);
    for (const edit of known) "cut" in edit ? simple.cut(edit.cut) : simple.type(edit.site, edit.from, edit.at, edit.side, edit.text);
    for (const one of people) expect(one.shown, `seed ${seed}`).toBe(simple.toString());
  }
});

test("two sentences typed in the same spot aren't mixed", () => {
  const [a, b] = [new Person("a"), new Person("b")];
  a.write(0, 0, "()");
  for (const edit of a.mine) b.take(edit);
  const already = a.mine.length;
  [..."hello"].forEach((letter, i) => a.write(1 + i, 0, letter));
  [..."there"].forEach((letter, i) => b.write(1 + i, 0, letter));
  for (const edit of a.mine.slice(already)) b.take(edit);
  for (const edit of b.mine) a.take(edit);
  expect(a.shown).toBe("(hellothere)");
  expect(b.shown).toBe(a.shown);
});

test("a cursor stays beside its letter", () => {
  const one = new Person("a");
  one.write(0, 0, "one three");
  const anchor = one.text.anchor(4);
  one.write(0, 0, "zero ");
  expect(one.text.whereIs(anchor)).toBe(9);
  one.write(7, 4, "");
  expect(one.text.whereIs(anchor)).toBe(7);
});

test("a long file stays quick", () => {
  const roll = dice(7);
  const one = new Person("a");
  one.write(0, 0, "const line = 1;\n".repeat(10_000));
  const text = one.text;
  let number = one.counted;
  const began = performance.now();
  for (let i = 0; i < 5000; i++) {
    let place = roll(text.length);
    for (const letter of "word") {
      const { at, side } = text.spot(place++);
      text.type("a", number++, at, side, letter);
    }
    text.cut(text.ranges(place, place + 3));
  }
  const each = (performance.now() - began) / 25_000;
  console.log(`${each.toFixed(3)} ms for each change, with ${text.runs} runs`);
  expect(each).toBeLessThan(2);
});
