import type { SqlJsStatic } from "sql.js";
import initSqlJs from "sql.js/dist/sql-wasm-browser.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm?url";
import type { Start } from "../../../project/say.ts";
import { say } from "./talk.ts";

const most = 500;
let ready: Promise<SqlJsStatic> | null = null;
export const warmSql = () => (ready ??= initSqlJs({ locateFile: () => new URL(wasm, import.meta.url).href }));

export async function runSql({ path, files }: Start): Promise<boolean> {
  say({ kind: "loading", what: "SQLite" });
  const { Database } = await warmSql();
  const db = new Database();
  const text = String(files.get(path));
  const statements = db.iterateStatements(text);
  let at = 0; // where the statement that's running begins
  let shown = 0;
  say({ kind: "started" });
  try {
    for (;;) {
      at = text.length - statements.getRemainingSQL().length;
      const next = statements.next();
      if (next.done) break;
      const statement = next.value;
      const columns = statement.getColumnNames();
      if (!columns.length) {
        const before = changes(db);
        statement.step();
        const count = changes(db) - before;
        if (count) say({ kind: "note", text: `${count.toLocaleString("en")} ${count === 1 ? "row" : "rows"} changed` });
        continue;
      }
      shown++;
      const rows: string[][] = [];
      let more = 0;
      while (statement.step()) {
        if (rows.length < most) rows.push(statement.get().map(cell));
        else more++;
      }
      say({ kind: "table", columns, rows, more });
    }
  } catch (error) {
    const gap = /^(\s|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)*/.exec(text.slice(at))![0].length;
    say({ kind: "err", text: `${path}:${text.slice(0, at + gap).split("\n").length}\n${(error as Error).message}\n` });
    return false;
  }
  if (!shown) say({ kind: "note", text: "Everything ran. Add a select to see some rows." });
  return true;
}

const changes = (db: InstanceType<SqlJsStatic["Database"]>) => Number(db.exec("select total_changes()")[0]!.values[0]![0]);
const cell = (value: unknown) => (value === null ? "null" : value instanceof Uint8Array ? `(${value.length} bytes)` : String(value));
