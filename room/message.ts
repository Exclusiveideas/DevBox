import type { Change, Id } from "./change.ts";
import type { Entry } from "../project/say.ts";
import type { Kind } from "../project/what-runs.ts";
import type { Beside } from "./text.ts";

/** What someone is doing right now. It's shown to others and never saved. */
export type Here = {
  /** The file they have open, and the two ends of what they selected in it. */
  file: Id | null;
  from: Beside;
  to: Beside;
};

/** What someone's program printed, so that everyone can read it. Never saved. A page isn't sent, because everyone has its files. */
export type Result = { path: string; kind: Kind; state: "running" | "asking" | "ended" | "stopped"; ok: boolean; took: number; entries: Entry[] };

/** The longest result that's sent. Of more than this, people see the end. */
export const mostResult = 60_000;

export type ToServer = { changes: Change[] } | { here: Here } | { result: Result | null };

export type ToBrowser =
  /** `upTo` says how far through the server's list this goes. */
  | { changes: Change[]; upTo: number; ready?: boolean }
  /** These are on disk, so the browser can stop holding on to them. */
  | { saved: Record<string, number> }
  /** This can't be saved. The browser has to start again from what is. */
  | { refused: string }
  | { site: string; here: Here }
  | { site: string; result: Result | null }
  | { people: string[] };
