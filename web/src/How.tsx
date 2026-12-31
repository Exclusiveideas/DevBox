import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { Annotation, EditorState, Transaction } from "@codemirror/state";
import { drawSelection, EditorView, keymap } from "@codemirror/view";
import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import type { Change } from "../../room/change.ts";
import { Room, type File } from "../../room/room.ts";
import type { Patch } from "../../room/text.ts";
import { colours } from "./who.ts";

const first = "The cat sat on the mat.";
const mostLetters = 160;
const people = [{ name: "Ada", colour: colours[0]! }, { name: "Ben", colour: colours[1]! }] as const;

/** One person's page: their own room, and what they typed that hasn't crossed the cable. */
class Side {
  readonly room: Room;
  readonly file: File;
  waiting: Change[] = [];
  /** Shows what came from the other side. */
  patch: (patches: Patch[]) => void = () => {};

  constructor(name: string, before: Change[], onChange: () => void) {
    this.room = new Room(name);
    for (const change of before) this.room.apply(change);
    this.file = [...this.room.files.values()][0]!;
    this.room.onChange = (change) => {
      this.waiting.push(change);
      onChange();
    };
    this.room.onNews = (news, mine) => {
      if (!mine && news.kind === "text") this.patch(news.patches);
    };
  }
  get text() {
    return this.file.text.toString();
  }
  get letters() {
    return this.waiting.reduce((sum, one) => sum + (one.t === "type" ? one.text.length : one.t === "cut" ? one.cut.reduce((all, [, , length]) => all + length, 0) : 0), 0);
  }
}

function begin(onChange: () => void): [Side, Side] {
  const before: Change[] = [];
  const start = new Room("start");
  start.onChange = (change) => before.push(change);
  start.add("page.txt", first);
  return [new Side("Ada", before, onChange), new Side("Ben", before, onChange)];
}

const fromCable = Annotation.define<boolean>();

function Pad({ side, name, colour }: { side: Side; name: string; colour: string }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: place.current!,
      state: EditorState.create({
        doc: side.text,
        extensions: [
          history(), drawSelection(), EditorView.lineWrapping, keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.contentAttributes.of({ "aria-label": `${name}'s page` }),
          EditorState.transactionFilter.of((one) => (one.docChanged && !one.annotation(fromCable) && one.newDoc.length > Math.max(mostLetters, one.startState.doc.length) ? [] : one)),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged || update.transactions.some((one) => one.annotation(fromCable))) return;
            const edits: { from: number; to: number; insert: string }[] = [];
            update.changes.iterChanges((from, to, _from, _to, insert) => edits.push({ from, to, insert: insert.toString() }));
            side.room.edit(side.file, edits);
          }),
        ],
      }),
    });
    side.patch = (patches) =>
      editor.dispatch(...patches.map((changes) => ({ changes, sequential: true })), { annotations: [fromCable.of(true), Transaction.addToHistory.of(false)] });
    return () => {
      side.patch = () => {};
      editor.destroy();
    };
  }, [side, name]);
  return (
    <section className="pad" style={{ "--of": colour } as CSSProperties}>
      <h2><i />{name}<span>{side.letters ? `${side.letters} ${side.letters === 1 ? "letter" : "letters"} waiting to cross` : ""}</span></h2>
      <div className="editor" ref={place} />
    </section>
  );
}

function Demo() {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [sides, setSides] = useState(() => begin(draw));
  const [plugged, setPlugged] = useState(true);
  const [showing, setShowing] = useState(false);
  const [said, setSaid] = useState("");
  const [round, setRound] = useState(0);
  const [ada, ben] = sides;
  const waiting = ada.waiting.length + ben.waiting.length;

  // What waited crosses one change at a time, so that you can watch it arrive.
  useEffect(() => {
    if (!plugged || !waiting) return;
    const timer = setTimeout(() => {
      for (const [from, to] of [[ada, ben], [ben, ada]] as const)
        for (const change of from.waiting.splice(0, Math.ceil(from.waiting.length / 12))) to.room.apply(change);
      draw();
    }, 45);
    return () => clearTimeout(timer);
  });

  const turn = useCallback((on: boolean) => {
    setPlugged(on);
    setSaid(on ? "The cable is in. Both pages get what they missed." : "The cable is out. Each page goes on alone.");
  }, []);
  const again = () => {
    setSides(begin(draw));
    setRound(round + 1);
    setPlugged(true);
    setSaid("");
  };

  const running = useRef(0);
  useEffect(() => () => void running.current++, []);
  const show = async () => {
    const run = ++running.current;
    const both = begin(draw);
    setSides(both);
    setRound(round + 1);
    setShowing(true);
    const rest = (time: number) => new Promise((done) => setTimeout(done, time));
    turn(true);
    await rest(700);
    turn(false);
    await rest(900);
    // Both type after "The", each without knowing about the other.
    const words = ["sleepy ", "big black "];
    for (let n = 0; n < words[1]!.length && run === running.current; n++) {
      both.forEach((side, one) => {
        const letter = words[one]![n];
        if (!letter) return;
        const from = Math.min(4 + n, side.file.text.length);
        side.room.edit(side.file, [{ from, to: from, insert: letter }]);
        side.patch([{ from, to: from, insert: letter }]);
      });
      await rest(130);
    }
    await rest(1100);
    if (run !== running.current) return;
    turn(true);
    setShowing(false);
  };

  const same = ada.text === ben.text;
  return (
    <>
      <div className={`demo${plugged ? "" : " out"}`}>
        <Pad key={`ada ${round}`} side={ada} {...people[0]} />
        <div className="cable">
          <svg viewBox="0 0 160 90" aria-hidden="true">
            <g className="end left"><path d="M0 45H58" /><path className="plug" d="M58 31h14v28H58zM72 38h10M72 52h10" /></g>
            <g className="end right"><path d="M160 45h-58" /><path className="plug" d="M102 31H84v28h18z" /></g>
          </svg>
          <button className={plugged ? "run stop" : "run"} disabled={showing} onClick={() => turn(!plugged)}>{plugged ? "Unplug" : "Plug it in"}</button>
        </div>
        <Pad key={`ben ${round}`} side={ben} {...people[1]} />
      </div>
      <div className="demo-end">
        <p>{showing && !plugged ? "Ada and Ben both write after \"The\", and neither can see the other." : !plugged ? "Now write something in both pages, even in the same spot. Then plug the cable in." : waiting ? "Crossing the cable" : same ? "Both pages are the same." : ""}</p>
        <button className="plain" disabled={showing} onClick={() => void show()}>Show me</button>
        <button className="link" disabled={showing} onClick={again}>Start again</button>
      </div>
      <p className="unseen" role="status">{said}</p>
      <h2>What Ada's page keeps</h2>
      <p>This is the text above as DevBox stores it. The colour says who typed a letter, and the number says which of that person's changes it was. A deleted letter stays, crossed out.</p>
      <ol className="letters" aria-hidden="true">
        {ada.file.text.pieces().flatMap(({ site, from, text, gone }) =>
          [...text].map((letter, n) => (
            <li key={`${site}${from + n}`} className={gone ? "gone" : ""} style={{ "--of": people.find(({ name }) => name === site)?.colour ?? "var(--soft)" } as CSSProperties}>
              <b>{letter === " " ? "\u00a0" : letter === "\n" ? "↵" : letter}</b>{from + n}
            </li>
          )),
        )}
      </ol>
    </>
  );
}

/** Shows how two people can write in one text, with the real thing. */
export function How() {
  useEffect(() => {
    document.title = "How DevBox works";
  }, []);
  return (
    <main className="how">
      <header className="top">
        <a className="logo" href="/" aria-label="DevBox"><svg viewBox="0 0 62 62" aria-hidden="true"><path d="M59 17V3H3v56h56V43" /></svg><span>devbox</span></a>
        <a className="run" href="/">Open the editor</a>
      </header>
      <article>
        <h1>Two people, one text, and a bad connection</h1>
        <p className="lead">When you write with someone in DevBox, you both keep a whole copy. Here are two, with a cable between them. Pull it out, write in both, and plug it in again.</p>
        <Demo />
        <h2>Why nothing gets lost</h2>
        <p>If a page sent its whole text, the last one to arrive would wipe out the other. So DevBox sends single changes. Each one says which letter it was typed beside, and never "at place 14", because place 14 moves when someone else types above it.</p>
        <p>When two people type in the same spot, both words have the same neighbour. Every page then puts them in the same order, one whole word after the other. No page has to ask another, and it doesn't matter which change arrives first.</p>
        <p>A deleted letter leaves its mark because someone who is offline may still be typing beside it. The method is called <a href="https://arxiv.org/abs/2305.00583" target="_blank" rel="noreferrer">Fugue</a>, by Matthew Weidner and Martin Kleppmann.</p>
        <h2>What's real here</h2>
        <p>These two pages use the same code as the editor. Only the cable is pretend. In a shared project, your changes go to a server, which writes them to disk before it passes them on. Your browser keeps each change until the server says it has it, so you can close the page while you're offline.</p>
        <h2>And your programs?</h2>
        <p>They run in your own browser, in a frame that can't reach your files or anything else DevBox keeps. When someone in a shared project runs something, the others see what it printed, but it doesn't run on their devices.</p>
        <p>The rest is in <a href="https://github.com/Exclusiveideas/DevBox" target="_blank" rel="noreferrer">the code on GitHub</a>.</p>
      </article>
    </main>
  );
}
