import { expect, test } from "vitest";
import { makeShow } from "../project/show.ts";

const { show } = makeShow();
const failed = (stack: string) => Object.assign(new TypeError("x is null"), { stack });

test("an error looks the same, whichever browser it comes from", () => {
  const same = "TypeError: x is null\n    at f (main.js:2:8)\n    at main.js:4:1";
  expect(show(failed(same))).toBe(same);
  expect(show(failed("f@main.js:2:8\n@main.js:4:1\n"))).toBe(same); // Firefox
  expect(show(failed("f/<@main.js:2:8\nasync*anonymous@main.js:4:1\n"))).toBe(same);
  expect(show(failed("f@main.js:2:8\n@main.js:4:1"))).toBe(same); // Safari
  expect(show(failed(""))).toBe("TypeError: x is null");
});
