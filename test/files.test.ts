import { describe, expect, test } from "vitest";
import { freeName, moves, resolve, rows, wrongWith, type Content } from "../project/files.ts";
import { search } from "../project/search.ts";
import { whatRuns } from "../project/what-runs.ts";
import { gather, pack, unpack } from "../project/zip.ts";

const project = (...paths: string[]) => new Map<string, Content>(paths.map((path) => [path, ""]));

describe("names", () => {
  test("refuses names that can't work, and says why", () => {
    const files = project("a/b.js", "c.js");
    expect(wrongWith("d.js", files)).toBeNull();
    expect(wrongWith("a/new/e.js", files)).toBeNull();
    for (const bad of ["", "a/", "c.js", "a", "c.js/d.js", "../x.js", "a//b", " /x", "a:b", "x\ny"]) expect(wrongWith(bad, files), bad).toBeTypeOf("string");
    expect(wrongWith("c.js", files, "c.js")).toBeNull();
  });
  test("finds a free name", () => {
    expect(freeName("a/note.md", (path) => project("a/note.md", "a/note 2.md").has(path))).toBe("a/note 3.md");
    expect(freeName("Boxes", (name) => name === "Boxes")).toBe("Boxes 2");
  });
  test("moves a folder with everything in it, and nothing beside it", () => {
    expect([...moves(project("a/b.js", "a/c/d.js", "ab.js"), "a", "z/y")]).toEqual([["a/b.js", "z/y/b.js"], ["a/c/d.js", "z/y/c/d.js"]]);
  });
  test("lists folders first and counts like people do", () => {
    expect(rows(project("b.js", "10.js", "9.js", "z/a.js"), new Set()).map((row) => row.path)).toEqual(["z", "z/a.js", "9.js", "10.js", "b.js"]);
    expect(rows(project("z/a.js"), new Set(["z"]))).toHaveLength(1);
  });
  test("follows links the way a browser does", () => {
    expect(resolve("pages/about.html", "../style.css?v=2")).toBe("style.css");
    expect(resolve("pages/about.html", "/img/my%20cat.png")).toBe("img/my cat.png");
    expect(resolve("pages/about.html", "me.png#x")).toBe("pages/me.png");
    for (const link of ["https://a.b/c.js", "//a.b/c.js", "data:,x", "#top", "../../x"]) expect(resolve("pages/about.html", link)).toBeNull();
  });
});

test("search looks at names and text, and ignores capitals", () => {
  const files = new Map<string, Content>([["Cat.js", "one\nlet CAT = 1;"], ["dog.js", "// no"], ["pic.png", new Uint8Array([1, 2])]]);
  const found = search(files, "cat");
  expect(found.names).toEqual(["Cat.js"]);
  expect(found.hits).toMatchObject([{ path: "Cat.js", line: 2, column: 5, match: "CAT" }]);
  expect(search(files, "  ").hits).toEqual([]);
});

describe("what the Run button runs", () => {
  const files = new Map<string, Content>([
    ["index.html", '<script type="module" src="app.js"></script>'], ["app.js", 'import { a } from "./lib/a"'], ["lib/a.ts", ""],
    ["style.css", ""], ["alone.js", ""], ["tool.py", ""], ["README.md", ""],
  ]);
  const run = (open: string | null, last: string | null = null) => whatRuns(files, open, last ? { path: last, kind: "py" } : null)?.path;
  test("a page, when the open file belongs to one", () => {
    for (const open of ["index.html", "app.js", "lib/a.ts", "style.css"]) expect(run(open), open).toBe("index.html");
  });
  test("the file itself, when it stands alone", () => {
    for (const open of ["alone.js", "tool.py"]) expect(run(open)).toBe(open);
  });
  test("the last thing that ran, while reading something else", () => {
    expect(run("README.md", "tool.py")).toBe("tool.py");
    expect(run("README.md")).toBe("index.html");
    expect(whatRuns(project("a.md"), "a.md", null)).toBeNull();
  });
});

describe("zip files", () => {
  test("come back as they went in", () => {
    const files = new Map<string, Content>([["a/ü.txt", "naïve\n"], ["pic.png", new Uint8Array([137, 0, 255])], ["empty.js", ""]]);
    const { files: back, left } = unpack(pack(files));
    expect(left).toEqual([]);
    expect(new Map([...back].sort())).toEqual(new Map([...files].sort()));
  });
  test("lose the folder around everything, and what isn't theirs", () => {
    const files = new Map<string, Content>([["repo-main/a.js", "1"], ["repo-main/lib/b.js", "2"], ["repo-main/node_modules/x/i.js", "3"], ["repo-main/.git/HEAD", "4"]]);
    expect([...unpack(pack(files)).files.keys()].sort()).toEqual(["a.js", "lib/b.js"]);
  });
  test("can't climb out of the project", () => {
    const left: string[] = [];
    expect([...gather([["../../etc/passwd", new Uint8Array()], ["ok.js", new Uint8Array()]], left).keys()]).toEqual(["ok.js"]);
    expect(left).toEqual(["../../etc/passwd"]);
  });
});
