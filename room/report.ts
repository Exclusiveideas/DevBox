import { isRoom } from "./check.ts";

// What someone can say about a shared project that shouldn't be here.
export const reasons = {
  trick: "It tries to trick people or steal from them",
  hurtful: "It's hateful or threatening",
  sexual: "It's sexual or very violent",
  private: "It shows someone's private details",
  other: "Something else",
} as const;

export type Reason = keyof typeof reasons;
/** `name` is a room or a copy. */
export type Report = { name: string; why: Reason; words: string };

export const mostWords = 500; // letters

export function isReport(x: unknown): x is Report {
  if (typeof x !== "object" || x === null) return false;
  const { name, why, words } = x as Record<string, unknown>;
  return isRoom(name) && typeof why === "string" && Object.hasOwn(reasons, why) && typeof words === "string" && words.length <= mostWords;
}

/** Everything said about one shared project, as the owner of the site sees it. */
export type Reported = { name: string; reports: { why: Reason; words: string; at: number }[] };

/** What was shared: a room's changes, or a copy's zip file as base64. */
export type Seen = { changes: unknown[] } | { zip: string };
