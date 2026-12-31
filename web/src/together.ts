import { mostResult, type Result } from "../../room/message.ts";
import type { Entry } from "../../project/say.ts";
import type { Runner } from "./run.ts";
import type { Workspace } from "./workspace.ts";

/** The end of what was printed, as much as fits in a message. */
export function theEnd(entries: Entry[], most = mostResult): Entry[] {
  const kept: Entry[] = [];
  let left = most - 2;
  for (const entry of entries.toReversed()) {
    const length = JSON.stringify(entry).length + 1;
    if (length <= left) {
      kept.unshift(entry);
      left -= length;
      continue;
    }
    // A letter can take six places once it's written as JSON.
    if ("text" in entry && left > 1200) kept.unshift({ ...entry, text: entry.text.slice(-Math.floor((left - 200) / 6)) });
    break;
  }
  return kept;
}

/** Shows the others what runs print here, and notes each run in the room for the replay. */
export function shareRuns(work: Workspace, runner: Runner) {
  let timer = 0;
  let last = "";
  let noted = -1;
  const send = () => {
    timer = 0;
    const { live } = work;
    if (!live?.loaded) return void (last = "");
    const { target, state } = runner;
    let result: Result | null = null;
    if (target)
      result = {
        path: target.path, kind: target.kind, ok: runner.ok, took: Math.round(runner.took ?? 0),
        state: state === "asking" ? "asking" : state !== "idle" ? "running" : runner.took === null ? "stopped" : "ended",
        entries: target.kind === "page" ? [] : theEnd(runner.entries),
      };
    const text = JSON.stringify([live.site, result]);
    if (text !== last && (result || last)) live.show(result);
    last = text;
    if (result?.state === "ended" && noted !== runner.count) {
      noted = runner.count;
      live.room.ran(result.path, result.ok);
    }
  };
  // The more there is, the less often it goes.
  const soon = () => (timer ||= window.setTimeout(send, 150 + last.length / 40));
  runner.subscribe(soon);
  work.subscribe(soon);
}
