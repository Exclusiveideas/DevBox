import type { Change, Id } from "./change.ts";
import type { Beside } from "./text.ts";

/** What someone is doing right now. It's shown to others and never saved. */
export type Here = {
  /** The file they have open, and the two ends of what they selected in it. */
  file: Id | null;
  from: Beside;
  to: Beside;
  /** What their last run printed. */
  result?: unknown;
};

export type ToServer = { changes: Change[] } | { here: Here };

export type ToBrowser =
  /** `upTo` says how far through the server's list this goes. */
  | { changes: Change[]; upTo: number; ready?: boolean }
  /** These are on disk, so the browser can stop holding on to them. */
  | { saved: Record<string, number> }
  /** This can't be saved. The browser has to start again from what is. */
  | { refused: string }
  | { site: string; here: Here }
  | { people: string[] };
