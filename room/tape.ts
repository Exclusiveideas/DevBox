import type { Change } from "./change.ts";
import { Room, type File } from "./room.ts";

/** A change, and when the server saved it. */
export type Saved = [at: number, change: Change];

type Step = { change: Change; at: number; time: number; who: string };
/** A stretch in which one person wrote. */
export type Stretch = { from: number; to: number; who: string };
export type Ran = { time: number; who: string; path: string; ok: boolean };

// Nobody wants to watch someone think for ten minutes. And what was typed offline arrives
// all at once, so it gets the pace of typing back.
const pause = { least: 40, most: 1200 };

/** How a room was written, to play like a film. Times are in milliseconds from the start. */
export class Tape {
  room = new Room("viewer");
  /** What was on screen when people started writing together. It's all there at once. */
  private first = 0;
  private steps: Step[] = [];
  /** How many steps have happened. */
  private done = 0;
  /** The room as it was at some steps, so that going back doesn't start from nothing. */
  private stills: { done: number; room: Room }[] = [];
  length = 0;
  /** Everyone who wrote or ran something, in the order they began. */
  people: string[] = [];
  stretches: Stretch[] = [];
  runs: Ran[] = [];

  constructor(history: Saved[]) {
    const names = new Map<string, string>();
    // A person's name comes after their first changes when they made the room.
    for (const [, change] of history) if (change.t === "who" && !names.has(change.site)) names.set(change.site, change.name);
    // Whoever made the room sent what they had first, and then their name, if they gave one.
    const [start, { site: maker }] = history[0] ?? [0, { site: "" }];
    const named = history.findIndex(([at, change]) => change.t === "who" && change.site === maker && at < start + 1000);
    const began = named >= 0 ? named : history.findLastIndex(([at, change]) => at === start && change.site === maker);
    let last = 0;
    let time = 0;
    history.forEach(([at, change], n) => {
      const who = names.get(change.site) ?? "Someone";
      if (change.t === "who") {
        names.set(change.site, change.name);
      } else if (n > began) {
        // Its length is about how long it took, so a pasted page doesn't get longer than a letter.
        time += Math.min(pause.most, Math.max(pause.least, last ? at - last : 0));
        last = at;
        if (!this.people.includes(who)) this.people.push(who);
        const before = this.stretches.at(-1);
        if (change.t === "ran") this.runs.push({ time, who, path: change.path, ok: change.ok });
        else if (before?.who === who) before.to = time;
        else this.stretches.push({ from: before ? time - pause.least : 0, to: time, who });
      }
      this.steps.push({ change, at, time, who });
    });
    this.length = time;
    this.first = began + 1;
    this.go(0);
  }

  /** Moves to a time, in either direction. */
  go(time: number) {
    let to = this.first;
    let high = this.steps.length;
    while (to < high) {
      const middle = (to + high) >> 1;
      if (this.steps[middle]!.time <= time) to = middle + 1;
      else high = middle;
    }
    const still = this.stills.findLast((one) => one.done <= to);
    if (to < this.done || (still && still.done > this.done)) {
      this.room = still ? still.room.copy("viewer") : new Room("viewer");
      this.done = still?.done ?? 0;
    }
    const between = Math.max(1000, this.steps.length / 25);
    while (this.done < to) {
      this.room.apply(this.steps[this.done++]!.change);
      if (this.done >= (this.stills.at(-1)?.done ?? 0) + between) this.stills.push({ done: this.done, room: this.room.copy("viewer") });
    }
  }

  /** When the moment on screen really was. */
  get at(): number {
    return this.steps[Math.max(0, this.done - 1)]?.at ?? 0;
  }

  /** The last thing that was written: who, in which file, and where. */
  get pen(): { who: string; file: File; from: number; to: number } | null {
    for (let n = this.done - 1; n >= this.first; n--) {
      const { change, who } = this.steps[n]!;
      if (change.t !== "type" && change.t !== "cut") continue;
      const file = this.room.file(change.on)!;
      if (file.path === null) continue;
      const [site, from, length] = change.t === "type" ? [change.site, change.count, change.text.length] : change.cut[0]!;
      const to = file.text.whereIs([site, from + length - 1]);
      if (to === null) continue;
      return { who, file, from: to, to };
    }
    return null;
  }
}
