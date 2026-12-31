import type { Beside, Range, Side } from "./text.ts";

// A project is never sent as a whole. People send small changes, and anyone who has the
// same changes sees the same project, whatever order they arrived in.

/** Names a change, and the file it made: who, and their number at the time. */
export type Id = string; // "site:count"

export type Edit =
  /** Make a file. Its text arrives as typing. */
  | { t: "file"; path: string }
  /** Rename or move a file. Null deletes it, and a path brings it back. */
  | { t: "path"; on: Id; path: string | null }
  | { t: "type"; on: Id; at: Beside; side: Side; text: string }
  | { t: "cut"; on: Id; cut: Range[] }
  /** Replace what's in a file that isn't text, such as a picture. */
  | { t: "bytes"; on: Id; data: string }
  | { t: "title"; title: string }
  /** Say who is behind a site, so others can see who did what. */
  | { t: "who"; name: string }
  /** Someone ran a program. Kept so that a replay can show it. */
  | { t: "ran"; path: string; ok: boolean };

export type Change = Edit & {
  /** One open tab. A person with two tabs has two sites. */
  site: string;
  /** Goes up by one for each change, or by the number of letters typed. */
  count: number;
  /** Higher than every change this site had seen. It decides which one is later. */
  time: number;
};

/** How many counts a change uses. Every typed letter gets its own. */
export const size = (edit: Edit) => (edit.t === "type" ? edit.text.length : 1);

export const idOf = (change: Change): Id => `${change.site}:${change.count}`;

/** Which of two changes came later. Everyone gets the same answer. */
export const later = (a: Change, b: Change) => (a.time !== b.time ? a.time > b.time : a.site > b.site);

// What fits in a room. The page stops people at the first group. The server only stops them
// at the second, because several people can pass the first together while they're offline,
// and then they mustn't lose their work.
export const limits = { people: 8, files: 100, text: 300_000, bytes: 400_000, room: 6_000_000 };
export const serverLimits = { files: 300, text: 600_000, room: 8_000_000 };

/** The most text in one change, so that a change always fits in a message. */
export const mostText = 100_000;

/** A room that nobody has changed for this many days is deleted. */
export const keptDays = 30;
