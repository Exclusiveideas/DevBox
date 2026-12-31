import type { Beside, Range, Side } from "../../room/text.ts";

// The same method as room/text.ts, written in the plainest way there is: one record for each
// letter, and the whole tree walked each time. Far too slow to use, and easy to trust.

type Letter = { site: string; number: number; text: string; gone: boolean; left: Letter[]; right: Letter[] };

export class Letters {
  private start: Letter = { site: "", number: 0, text: "", gone: true, left: [], right: [] };
  private named = new Map<string, Letter>();

  type(site: string, from: number, at: Beside, side: Side, text: string) {
    let beside = at ? this.named.get(at.join(" "))! : this.start;
    [...Array(text.length).keys()].forEach((i) => {
      const letter: Letter = { site, number: from + i, text: text[i]!, gone: false, left: [], right: [] };
      const beings = beside[i ? "right" : side];
      beings.push(letter);
      beings.sort((a, b) => (a.site === b.site ? a.number - b.number : a.site < b.site ? -1 : 1));
      this.named.set(`${site} ${from + i}`, letter);
      beside = letter;
    });
  }

  cut(ranges: Range[]) {
    for (const [site, from, length] of ranges) for (let i = 0; i < length; i++) this.named.get(`${site} ${from + i}`)!.gone = true;
  }

  toString() {
    let text = "";
    const todo: (Letter | string)[] = [this.start];
    for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
      if (typeof next === "string") text += next;
      else todo.push(...next.right.toReversed(), next.gone ? "" : next.text, ...next.left.toReversed());
    }
    return text;
  }
}
