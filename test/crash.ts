// Twenty people in four rooms write at random with the real server and the real browser code,
// while things go wrong. In the end every room must be the same for everyone, and hold every
// change that anyone made. People also close the page in the middle of it all and come back.
//
//   node test/crash.ts kill     the server is killed without warning, again and again
//   node test/crash.ts update   a new version takes over while the old one still runs
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveRoom, type Log, type Logged } from "../web/src/live.ts";

const mode = process.argv[2] === "update" ? "update" : "kill";
const seconds = Number(process.argv[3] ?? 20);
const base = mode === "kill" ? 4100 : 4200;
const folder = mkdtempSync(join(tmpdir(), "devbox-"));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const roll = (sides: number) => Math.floor(Math.random() * sides);

const start = (port: number) =>
  spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/main.ts"], { env: { ...process.env, DATA: folder, PORT: String(port) }, stdio: ["ignore", "ignore", "inherit"] });

// A front door, like the one in front of the real server. It can cut people off and send new visits to another version.
let target = base + 1;
const open = new Set<Socket>();
createServer((from) => {
  const to = connect(target, "127.0.0.1");
  open.add(from);
  for (const [a, b] of [[from, to], [to, from]] as const) {
    a.pipe(b);
    a.on("error", () => {});
    a.on("close", () => (b.destroy(), open.delete(from)));
  }
}).listen(base);

let server: ChildProcess = start(target);
process.on("exit", () => server.kill("SIGKILL"));
await wait(1200);

/** One browser's storage. It outlives the page. */
class Device implements Log {
  kept = new Map<string, Logged>();
  upTo = 0;
  load = () => Promise.resolve(structuredClone({ changes: [...this.kept.values()], upTo: this.upTo }));
  add(entries: Logged[], upTo = this.upTo) {
    for (const entry of entries) this.kept.set(`${entry.change.site}:${entry.change.count}`, entry);
    this.upTo = upTo;
  }
  clear() {
    this.kept.clear();
    this.upTo = 0;
  }
}

const names = Array.from({ length: 4 }, (_, i) => `testroom0000000${i}`);
let changes = 0;
let closed = 0;
let closedUnsaved = 0;
const refused: string[] = [];
function visit(name: string, device: Device, who: string, fresh = false) {
  const live = new LiveRoom(`ws://127.0.0.1:${base}/live/${name}`, who, device, fresh);
  const pass = live.room.onChange;
  live.room.onChange = (change) => (changes++, pass(change));
  live.onRefused = (why) => refused.push(why);
  return live;
}
const look = ({ room }: LiveRoom) => JSON.stringify([room.title, [...room.contents()].sort(([a], [b]) => (a < b ? -1 : 1))]);

// Someone makes each room, and the others come with the link.
const people = names.map((name, i) => {
  const device = new Device();
  const live = visit(name, device, `Person ${i}`, true);
  return { name, device, who: `Person ${i}`, live };
});
await Promise.all(people.map(({ live }) => live.opened));
for (const { live } of people) live.room.add("main.py", "print('hello')\n".repeat(200));
while (people.some(({ live }) => live.waiting || live.status !== "online")) await wait(50);
for (let i = 4; i < 20; i++) {
  const device = new Device();
  const name = names[i % 4]!;
  people.push({ name, device, who: `Person ${i}`, live: visit(name, device, `Person ${i}`) });
}

function write({ room }: LiveRoom) {
  const files = [...room.files.values()];
  const file = files[roll(files.length)];
  const what = roll(40);
  if (!file || (what === 0 && files.length < 12)) room.add(`file ${roll(9)}.js`, "new\n");
  else if (what === 1) room.move(file, `moved ${roll(9)}.js`);
  else if (what === 2) room.move(file, null);
  else if (what === 3) room.retitle(`Title ${roll(100)}`);
  else {
    const from = roll(file.text.length + 1);
    room.edit(file, [{ from, to: Math.min(file.text.length, from + (roll(3) ? 0 : roll(20))), insert: "some words here".slice(0, roll(16)) }]);
  }
}

const end = Date.now() + seconds * 1000;
const work = people.map(async (person) => {
  while (Date.now() < end) {
    if (person.live.loaded) write(person.live);
    if (!roll(40)) {
      closed++;
      if (person.live.waiting) closedUnsaved++;
      person.live.close();
      person.live = visit(person.name, person.device, person.who);
    }
    await wait(roll(200));
  }
});

let kills = 0;
let cuts = 0;
if (mode === "kill") {
  while (Date.now() < end) {
    await wait(400 + roll(800));
    if (roll(3)) {
      server.kill("SIGKILL");
      kills++;
      await wait(roll(300));
      server = start(target);
    } else {
      [...open][roll(open.size)]?.destroy();
      cuts++;
    }
  }
} else {
  await wait((seconds * 1000) / 4);
  const next = start(base + 2);
  await wait(1000);
  target = base + 2; // new visits go to the new version
  for (const socket of [...open].slice(0, 10)) socket.destroy();
  await wait((seconds * 1000) / 4);
  server.kill("SIGTERM");
  server = next;
}

await Promise.all(work);
for (let i = 0; i < 150 && people.some(({ live }) => live.waiting || live.status !== "online"); i++) await wait(100);
await wait(500);

let wrong = 0;
let kept = 0;
for (const name of names) {
  const here = people.filter((person) => person.name === name).map(({ live }) => live);
  // Someone who was never there, and someone who opens it from what their own browser kept.
  const device = new Device();
  const late = new LiveRoom(`ws://127.0.0.1:${base}/live/${name}`, "Latecomer", device, false);
  for (let i = 0; i < 100 && !late.loaded; i++) await wait(50);
  await wait(200);
  const alone = new LiveRoom("ws://127.0.0.1:1/live/none", "Alone", people.find((person) => person.name === name)!.device, false);
  await alone.opened;
  if (new Set([...here, late, alone].map(look)).size !== 1) wrong++;
  kept += [...device.kept.values()].filter(({ change }) => !(change.t === "who" && change.name === "Latecomer")).length;
  late.close();
  alone.close();
}
const unsaved = people.reduce((sum, { live, device }) => sum + live.waiting + [...device.kept.values()].filter(({ sent }) => !sent).length, 0);
console.log({ mode, changes, kept, kills, cuts, closed, closedUnsaved, wrong, unsaved, refused });
rmSync(folder, { recursive: true });
process.exit(wrong || unsaved || refused.length || kept !== changes ? 1 : 0);
