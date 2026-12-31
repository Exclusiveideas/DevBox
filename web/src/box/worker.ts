import type { Start } from "../../../project/say.ts";
import { runJs } from "./js.ts";
import { checkPython, runPy, warmPython, type Check } from "./py.ts";
import { runSql, warmSql } from "./sql.ts";
import { flush, say } from "./talk.ts";

// One worker runs one program, once. Then it's thrown away, with everything the program did.

type Order = MessageEvent<Start | { warm: "py" | "sql" | "js" } | { check: Check }>;

const take = async ({ data }: Order) => {
  if ("warm" in data) {
    if (data.warm === "py") await warmPython().catch(() => {});
    if (data.warm === "sql") await warmSql().catch(() => {});
    return;
  }
  if ("check" in data) {
    const wrong = await checkPython(data.check.source).catch(() => null);
    self.postMessage({ checked: { ...data.check, wrong } });
    return;
  }
  self.onmessage = null;
  let ok = false;
  try {
    ok = await { js: runJs, py: runPy, sql: runSql }[data.kind](data);
  } catch (error) {
    say({ kind: "err", text: `${(error as Error)?.message ?? error}\n` });
  }
  flush();
  say({ kind: "end", ok });
};

self.onmessage = take;
for (const event of (self as unknown as { early: Order[] }).early) void take(event);
