import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { WebSocket } from "ws";
import { afterEach, expect, test } from "vitest";
import { Room } from "../room/room.ts";
import { Reports } from "../server/reports.ts";
import { Rooms } from "../server/rooms.ts";
import { Store } from "../server/store.ts";

const name = "aaaaaaaaaaaaaaaa";
const key = "a-long-enough-key";
const good = { name, why: "hurtful", words: "main.py" };
let done: () => void = () => {};
afterEach(() => done());

async function begin(secret: string | undefined = key) {
  const store = new Store(":memory:");
  const rooms = new Rooms(store);
  const closed: number[] = [];
  const socket = { OPEN: 1, readyState: 1, send: () => {}, close: (code: number) => closed.push(code) } as unknown as WebSocket;
  const person = rooms.enter(name, "ada", socket, 0)!;
  const ada = new Room("ada");
  ada.onChange = (c) => rooms.arrive(name, person, [c]);
  ada.add("main.py", "print(1)");
  rooms.save();
  const reports = new Reports(store, rooms, secret, () => "someone");
  const http = createServer((req, res) => void reports.answer(req, res));
  await new Promise<void>((ready) => http.listen(0, ready));
  done = () => http.close();
  const site = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(site + path, { method: "POST", body: JSON.stringify(body), headers: { origin: site, ...headers } });
  const mine = { authorization: `Bearer ${key}` };
  const get = (path: string, headers: Record<string, string> = mine) => fetch(site + path, { headers });
  return { store, rooms, ada, closed, reports, post, get, mine };
}

test("a report reaches the owner, and only the owner", async () => {
  const { post, get } = await begin();
  expect((await post("/api/report", good)).status).toBe(204);
  expect(await (await get("/api/reports")).json()).toMatchObject([{ name, reports: [{ why: "hurtful", words: "main.py" }] }]);
  expect(await (await get(`/api/reports/${name}`)).json()).toMatchObject({ changes: [{ t: "file" }, { t: "type" }] });
  expect(await (await get("/api/waiting", {})).json()).toEqual({ waiting: 1 });
  for (const path of ["/api/reports", `/api/reports/${name}`]) expect((await get(path, {})).status).toBe(401);
  expect((await post(`/api/reports/${name}`, { act: "remove" })).status).toBe(401);
});

test("a room that is taken down stays down", async () => {
  const { store, rooms, ada, closed, post, mine } = await begin();
  await post("/api/report", good);
  ada.add("late.py", ""); // still on its way when the board goes
  expect((await post(`/api/reports/${name}`, { act: "remove" }, mine)).status).toBe(204);
  rooms.save();
  expect(closed).toEqual([4003]);
  expect([store.has(name), store.removed(name), store.reports()]).toEqual([false, true, []]);
});

test("a room that is left up keeps everything but its reports", async () => {
  const { store, post, mine } = await begin();
  await post("/api/report", good);
  await post(`/api/reports/${name}`, { act: "keep" }, mine);
  expect([store.has(name), store.removed(name), store.reports()]).toEqual([true, false, []]);
});

test("nonsense, other sites and too many reports are refused", async () => {
  const { store, reports, post } = await begin();
  for (const bad of [null, {}, { ...good, name: "x" }, { ...good, why: "toString" }, { ...good, words: "a".repeat(501) }, { ...good, words: "a".repeat(9000) }])
    expect((await post("/api/report", bad)).status).toBe(400);
  expect((await post("/api/report", { ...good, name: "bbbbbbbbbbbbbbbb" })).status).toBe(404);
  expect((await post("/api/report", good, { origin: "https://example.com" })).status).toBe(403);
  for (let i = 0; i < 5; i++) expect((await post("/api/report", good)).status).toBe(204);
  expect((await post("/api/report", good)).status).toBe(429);
  reports.forget();
  expect((await post("/api/report", good)).status).toBe(204);
  expect(store.reports()[0]!.reports).toHaveLength(6);
});

test("guessing the key stops working, and without a key there is no way in", async () => {
  const { get } = await begin();
  for (let i = 0; i < 10; i++) expect((await get("/api/reports", { authorization: "Bearer guess" })).status).toBe(401);
  expect((await get("/api/reports")).status).toBe(429);
  done();
  for (const secret of ["", "short"]) {
    const other = await begin(secret);
    expect((await other.get("/api/reports", { authorization: `Bearer ${secret}` })).status).toBe(503);
    done();
  }
});

test("a copy can be reported and taken down too", async () => {
  const { store, post, get, mine } = await begin();
  const copy = "cccccccccccccccc";
  store.keepCopy(copy, new Uint8Array([80, 75, 3, 4]));
  expect((await post("/api/report", { ...good, name: copy })).status).toBe(204);
  expect(await (await get(`/api/reports/${copy}`)).json()).toEqual({ zip: "UEsDBA==" });
  store.dropCopies(Date.now() + 1000);
  expect(store.copy(copy)).not.toBeNull(); // it waits until someone has looked
  await post(`/api/reports/${copy}`, { act: "remove" }, mine);
  expect(store.copy(copy)).toBeNull();
});

test("someone who only watched a replay can report it, and doesn't learn the room's name", async () => {
  const { store, post } = await begin();
  const watch = store.replayOf(name, "dddddddddddddddd");
  expect(store.replayOf(name, "eeeeeeeeeeeeeeee")).toBe(watch);
  expect(JSON.parse(store.history(name))).toMatchObject([[expect.any(Number), { t: "file" }], [expect.any(Number), { t: "type" }]]);
  expect(store.history(name)).not.toContain(name);
  expect((await post("/api/report", { ...good, name: watch })).status).toBe(204);
  expect(store.reports()[0]!.name).toBe(name);
  store.remove(name);
  expect(store.replay(watch)).toBeNull();
});
