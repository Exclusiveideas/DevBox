/** What to put where to turn one text into another. Null if they're the same. */
export function difference(old: string, text: string): { from: number; to: number; insert: string } | null {
  if (old === text) return null;
  const most = Math.min(old.length, text.length);
  let from = 0;
  while (from < most && old.charCodeAt(from) === text.charCodeAt(from)) from++;
  let end = 0;
  while (end < most - from && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end++;
  // Never between the two halves of one character, such as an emoji.
  if (from && /[\uD800-\uDBFF]/.test(old[from - 1]!)) from--;
  if (end && /[\uDC00-\uDFFF]/.test(old[old.length - end]!)) end--;
  return { from, to: old.length - end, insert: text.slice(from, text.length - end) };
}
