// The text of one file that several people write in at once. It uses the method from
// "The Art of the Fugue" (Weidner and Kleppmann): every letter hangs on the left or right of
// the letter it was typed beside, so two sentences typed in the same spot end up one after
// the other, never mixed.
//
// A letter each would be slow for a long file. Letters typed one after another are kept as one
// run, which is only split when something happens in the middle of it.
//
// A "letter" is one UTF-16 unit, so places here are the same as places in the editor.

/** `length` letters by one site, starting at its number `from`. */
export type Range = [site: string, from: number, length: number];
export type Beside = [site: string, number: number] | null;
export type Side = "left" | "right";

/** What changed in the text people see. */
export type Patch = { from: number; to: number; insert: string };

type Run = {
  site: string;
  from: number;
  text: string;
  gone: boolean;
  /** Only the first letter of a run can have something on its left, and only the last on its right. */
  left: Run[];
  right: Run[];
};

const before = (a: Run, b: Run) => (a.site === b.site ? a.from < b.from : a.site < b.site);

export class Text {
  private start: Run = { site: "", from: 0, text: "", gone: true, left: [], right: [] };
  /** Every run in the order of the text, cut ones included. */
  private order: Run[] = [];
  /** The runs of each site, by number. */
  private sites = new Map<string, Run[]>();
  length = 0;

  toString() {
    let text = "";
    for (const run of this.order) if (!run.gone) text += run.text;
    return text;
  }

  /** The same text, to change on its own. */
  copy(): Text {
    const twin = new Text();
    const twins = new Map<Run, Run>([[this.start, twin.start]]);
    for (const run of this.order) twins.set(run, { ...run });
    const all = (runs: Run[]) => runs.map((run) => twins.get(run)!);
    for (const [run, other] of twins) {
      other.left = all(run.left);
      other.right = all(run.right);
    }
    twin.order = all(this.order);
    for (const [site, runs] of this.sites) twin.sites.set(site, all(runs));
    twin.length = this.length;
    return twin;
  }

  /** Every letter that was ever here, in order. */
  pieces(): { site: string; from: number; text: string; gone: boolean }[] {
    return this.order.map(({ site, from, text, gone }) => ({ site, from, text, gone }));
  }

  get runs() {
    return this.order.length;
  }

  has([site, number]: [string, number]) {
    return this.find(site, number) !== null;
  }
  hasAll([site, from, length]: Range) {
    for (let next = from; next < from + length; ) {
      const run = this.find(site, next);
      if (!run) return false;
      next = run.from + run.text.length;
    }
    return true;
  }

  // Finding places

  private slot(runs: Run[], number: number) {
    let low = 0;
    let high = runs.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (runs[middle]!.from <= number) low = middle + 1;
      else high = middle;
    }
    return low; // the first run that starts after this number
  }

  private find(site: string, number: number): Run | null {
    const runs = this.sites.get(site);
    const run = runs?.[this.slot(runs, number) - 1];
    return run && number < run.from + run.text.length ? run : null;
  }

  private placeOf(run: Run) {
    let place = 0;
    for (const one of this.order) {
      if (one === run) break;
      if (!one.gone) place += one.text.length;
    }
    return place;
  }

  /** The run and letter that come just before a place in the text people see. */
  private at(place: number): { index: number; inside: number } {
    if (place === 0) return { index: -1, inside: 0 };
    let left = place;
    for (let index = 0; index < this.order.length; index++) {
      const run = this.order[index]!;
      if (run.gone) continue;
      if (left <= run.text.length) return { index, inside: left };
      left -= run.text.length;
    }
    throw new RangeError(`There is no place ${place} in a text of ${this.length}`);
  }

  /** Where a letter typed at this place has to hang. */
  spot(place: number): { at: Beside; side: Side } {
    const { index, inside } = this.at(place);
    const run = index < 0 ? this.start : this.order[index]!;
    const last = inside === run.text.length;
    const at: Beside = index < 0 ? null : [run.site, run.from + inside - 1];
    if (last && !run.right.length) return { at, side: "right" };
    // The right side is taken, so there is a next letter, with nothing on its left.
    if (!last) return { at: [run.site, run.from + inside], side: "left" };
    const next = this.order[index + 1]!;
    return { at: [next.site, next.from], side: "left" };
  }

  /** The letters between two places, by name. */
  ranges(from: number, to: number): Range[] {
    const found: Range[] = [];
    let place = 0;
    for (const run of this.order) {
      if (place >= to) break;
      if (run.gone) continue;
      const first = Math.max(0, from - place);
      const last = Math.min(run.text.length, to - place);
      if (first < last) {
        const before = found.at(-1);
        if (before && before[0] === run.site && before[1] + before[2] === run.from + first) before[2] += last - first;
        else found.push([run.site, run.from + first, last - first]);
      }
      place += run.text.length;
    }
    return found;
  }

  /** A place that stays beside its letter while others type. */
  anchor(place: number): Beside {
    if (place === 0) return null;
    const { index, inside } = this.at(place);
    const run = this.order[index]!;
    return [run.site, run.from + inside - 1];
  }
  whereIs(anchor: Beside): number | null {
    if (!anchor) return 0;
    const run = this.find(...anchor);
    if (!run) return null;
    return this.placeOf(run) + (run.gone ? 0 : anchor[1] - run.from + 1);
  }

  // Changing it

  /** Cuts a run in two, so that `number` starts the second. Nothing moves. */
  private split(run: Run, number: number): Run {
    const inside = number - run.from;
    const rest: Run = { site: run.site, from: number, text: run.text.slice(inside), gone: run.gone, left: [], right: run.right };
    run.text = run.text.slice(0, inside);
    run.right = [rest];
    this.order.splice(this.order.indexOf(run) + 1, 0, rest);
    const runs = this.sites.get(run.site)!;
    runs.splice(this.slot(runs, run.from), 0, rest);
    return rest;
  }

  type(site: string, from: number, at: Beside, side: Side, text: string): Patch {
    let beside = this.start;
    if (at) {
      const [name, number] = at;
      beside = this.find(name, number)!;
      if (side === "left" && number > beside.from) beside = this.split(beside, number);
      if (side === "right" && number < beside.from + beside.text.length - 1) this.split(beside, number + 1);
    }
    const runs = this.sites.get(site) ?? [];
    this.sites.set(site, runs);

    // Someone goes on typing where they were.
    if (side === "right" && at && !beside.gone && beside.site === site && beside.from + beside.text.length === from && !beside.right.length) {
      const place = this.placeOf(beside) + beside.text.length;
      beside.text += text;
      this.length += text.length;
      return { from: place, to: place, insert: text };
    }

    const run: Run = { site, from, text, gone: false, left: [], right: [] };
    const beings = beside[side];
    const after = beings.findIndex((other) => before(run, other));
    let index: number;
    if (after >= 0) {
      let first = beings[after]!;
      while (first.left.length) first = first.left[0]!;
      index = this.order.indexOf(first);
    } else if (side === "left") index = this.order.indexOf(beside);
    else {
      let last = beside;
      while (last.right.length) last = last.right.at(-1)!;
      index = last === this.start ? 0 : this.order.indexOf(last) + 1;
    }
    beings.splice(after >= 0 ? after : beings.length, 0, run);
    this.order.splice(index, 0, run);
    runs.splice(this.slot(runs, from), 0, run);
    this.length += text.length;
    const place = this.placeOf(run);
    return { from: place, to: place, insert: text };
  }

  /** Cuts letters. Two people can cut the same ones. */
  cut(ranges: Range[]): Patch[] {
    const patches: Patch[] = [];
    for (const [site, from, length] of ranges) {
      const end = from + length;
      for (let next = from; next < end; ) {
        let run = this.find(site, next)!;
        if (run.gone) {
          next = run.from + run.text.length;
          continue;
        }
        if (next > run.from) run = this.split(run, next);
        if (end < run.from + run.text.length) this.split(run, end);
        next = run.from + run.text.length;
        const place = this.placeOf(run);
        run.gone = true;
        this.length -= run.text.length;
        patches.push({ from: place, to: place + run.text.length, insert: "" });
      }
    }
    return patches;
  }
}
