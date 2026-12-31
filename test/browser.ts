import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { chromium, firefox, webkit, type Browser, type BrowserContextOptions, type Page } from "playwright-core";

// Uses DevBox the way a visitor does, in a real browser, against the real server.

const browserName = (process.env.BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";
const port = 4810;
const folder = mkdtempSync(join(tmpdir(), "devbox-"));
const site = `http://localhost:${port}`;
let server: ChildProcess | undefined;
const serve = async () => {
  server = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(port), PATIENCE: "1500", DATA: folder }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((ready) => server!.stdout!.once("data", ready));
};

type Visit = { page: Page; run: () => Promise<void>; see: (words: RegExp, wait?: number) => Promise<string>; write: (text: string) => Promise<void>; start: (template: string) => Promise<void>; answer: (line: string) => Promise<void>; newFile: (name: string) => Promise<void>; kept: () => Promise<Record<string, string>> };

const tests: Record<string, (visit: Visit, browser: Browser) => Promise<void>> = {
  async "the first page runs by itself and follows the typing"({ page, see, write }) {
    await see(/Live/);
    const frame = () => page.frames().find((one) => one.url().endsWith("/page.html"))!;
    await page.waitForTimeout(500);
    assert.equal(await frame().evaluate(() => document.title), "Boxes");
    await write('document.body.textContent = "changed"; console.log("again", { a: [1] });');
    await see(/again \{ a: \[1\] \}/);
    assert.equal(await frame().evaluate(() => document.body.innerText.trim()), "changed");
  },
  async "text stays in the file it was typed in, however fast you switch"({ page, write, newFile, kept }) {
    await newFile("a.py");
    await write("from a");
    await page.keyboard.type("!");
    await page.locator(".row-name", { hasText: "style.css" }).click();
    await page.keyboard.type("/* css */");
    await page.locator(".row-name", { hasText: "a.py" }).click();
    await page.waitForTimeout(200);
    const files = await kept();
    assert.equal(files["a.py"], "from a!");
    assert.ok(files["style.css"]!.startsWith("/* css */html, body"));
    // Each file has its own undo.
    await page.keyboard.press("Control+z");
    assert.ok((await page.locator(".cm-content").innerText()).length < "from a!".length);
    await page.reload();
    await page.waitForSelector(".cm-content");
    assert.deepEqual((await kept())["style.css"], files["style.css"]);
  },
  async "typing survives a reload straight after"({ page, start, write, kept }) {
    await start("JavaScript");
    await write("let kept = 1;");
    await page.waitForTimeout(60);
    await page.reload();
    await page.waitForSelector(".cm-content");
    assert.equal(await page.locator(".cm-content").innerText(), "let kept = 1;");
    assert.equal((await kept())["main.js"], "let kept = 1;");
  },
  async "Python asks, answers, and shows where it went wrong"({ page, start, run, see, answer, write }) {
    await start("Python");
    await run();
    await see(/Your guess: \n*$/, 20_000);
    await answer("abc");
    await see(/Type a whole number/);
    await page.locator(".run").click();
    await see(/Stopped\./);
    await write('import asyncio\nasync def wait():\n    await asyncio.sleep(0.05)\n    print("waited")\nasyncio.run(wait())\nname = input()\nprint("hé " + name)\n1 / 0');
    await run();
    await see(/waited/, 20_000);
    await answer("Adé");
    const text = await see(/ZeroDivisionError/);
    assert.match(text, /hé Adé/);
    assert.doesNotMatch(text, /runpy|_devbox/);
    await page.locator(".console .link", { hasText: "line 8" }).click();
    assert.equal(await page.locator(".cm-lineNumbers .cm-activeLineGutter").innerText(), "8");
  },
  async "a browser that tidies up while Python waits doesn't stop it"({ page, start, run, see, answer, write }) {
    await start("Python");
    await write("import js\nfrom pyodide.ffi import create_proxy\nfor turn in range(3):\n    for i in range(3000):\n        js.Array.of(create_proxy([i]), js.Uint8Array.new(5000))\n    print('Got ' + input('Next? '))\nprint('All done')");
    await run();
    for (const line of ["one", "two", "three"]) {
      await see(/Next\? \n*$/, 20_000);
      await page.waitForTimeout(300);
      await answer(line);
      await see(new RegExp(`Got ${line}`));
    }
    await see(/All done/);
  },
  async "an endless loop can always be stopped"({ page, start, run, see, write }) {
    for (const [template, code] of [["JavaScript", "while (true) {}"], ["JavaScript", "while (true) console.log('x');"], ["Python", "while True: pass"], ["Python", "while True: print('x')"]] as const) {
      await start(template);
      await write(code);
      await run();
      await see(/Running/, 20_000);
      await page.waitForTimeout(400);
      const before = Date.now();
      await page.locator(".run").click();
      await see(/Stopped\./, 3000);
      assert.ok(Date.now() - before < 2000, `${code} took ${Date.now() - before} ms to stop`);
    }
    await start("Web page");
    await write("let n = 0;\nfor (;;) for (;;)\n  n++;");
    assert.match(await see(/DevBox stopped it/, 10_000), /script\.js:[23]/);
  },
  async "a program that says nothing for a while can be stopped from the result"({ page, start, run, see, write }) {
    await start("JavaScript");
    await write("setTimeout(() => {}, 1000);");
    await run();
    await see(/Finished/);
    assert.equal(await page.getByText("It's still running").count(), 0);
    await write("console.log('one'); while (true) {}");
    await run();
    await see(/one\s+It's still running, but it hasn't printed anything for a while/, 9000);
    await page.locator(".console .link", { hasText: "stop it" }).click();
    await see(/Stopped\./);
    await page.getByText("It's still running").waitFor({ state: "detached" });
  },
  async "JavaScript waits for its timers, and finds other files and mistakes"({ start, run, see, answer, write, newFile, page }) {
    await start("JavaScript");
    await newFile("lib/sum.ts");
    await write("export const sum = (a: number, b: number): number => a + b;\nexport default 'plain';");
    await page.locator(".row-name", { hasText: "main.js" }).click();
    await write('import plain, { sum } from "./lib/sum";\nconst name = prompt("Who?");\nsetTimeout(() => console.log("late", sum(1, 2), plain, name), 200);\nawait null;\nconsole.log("first");');
    await run();
    await see(/Who\?/);
    await answer("Ada");
    const text = await see(/Finished/);
    assert.match(text, /first\n+late 3 plain Ada/);
    await write("let a = 1;\nlet b = ;");
    await run();
    assert.match(await see(/SyntaxError/), /main\.js:2/);
    await write("const f = () => {\n  null.x;\n};\nf();");
    await run();
    assert.match(await see(/TypeError/), browserName === "chromium" ? /at f \(main\.js:2:8\)\n\s+at main\.js:4:1/ : /at f \(main\.js:2:\d+\)\n\s+at main\.js:4:\d+/);
    await write("document.title");
    await run();
    await see(/ran on its own, without a page/);
  },
  async "after the first run, nothing is downloaded again"({ page, start, run, see, write }) {
    for (const [template, code] of [["Python", 'print("snake", 6 * 7)'], ["SQL", "select 'snake', 6 * 7;"], ["JavaScript", 'console.log("snake", 6 * 7)']] as const) {
      await start(template);
      await write(code);
      await run();
      await see(/snake\s42[^]*$/, 20_000);
      await page.waitForTimeout(1500);
      await page.context().setOffline(true);
      for (let again = 0; again < 2; again++) {
        await write(`${code.replace("6", "7")}${template === "SQL" ? "--" : ""}`);
        await run();
        await see(/snake\s49/, 20_000);
        await write(code);
        await run();
        await see(/snake\s42/, 20_000);
      }
      await page.context().setOffline(false);
    }
  },
  async "SQL shows rows, and the line of a mistake"({ start, run, see, write }) {
    await start("SQL");
    await run();
    assert.match(await see(/101\.75/), /The Red Balloon\t1956/);
    await write("select 1 as one;\n\n-- a note\nselect * from missing;");
    await run();
    assert.match(await see(/no such table/), /main\.sql:4/);
  },
  async "a program can't reach what DevBox keeps"({ page, start, run, see, write }) {
    await start("JavaScript");
    await write('let found = "nothing";\ntry { const open = indexedDB.open("devbox"); await new Promise((yes, no) => { open.onsuccess = yes; open.onerror = no; }); found = "storage"; } catch {}\nconsole.log("reached", found, location.origin, self.origin);');
    await run();
    await see(/reached nothing/);
    await start("Web page");
    await write('let found = "nothing";\ntry { parent.document.body; found = "the page"; } catch {}\ntry { document.cookie; found = "cookies"; } catch {}\ntry { indexedDB.open("devbox"); found = "storage"; } catch {}\nconsole.log("reached", found);');
    await see(/reached nothing/);
    // The same page opened by itself is still locked away.
    const alone = await page.context().newPage();
    await alone.goto(`${site}/page.html`);
    assert.equal(await alone.evaluate(() => self.origin), "null");
    await alone.close();
  },
  async "a page finds its own files, and keeps its storage"({ page, start, write, newFile, see }) {
    await start("Web page");
    await newFile("data/list.json");
    await write('{"fruit": ["mango"]}');
    await newFile("about.html");
    await write("<title>About</title><p>About us</p>");
    await newFile("mod.ts");
    await write("export const n: number = 7;");
    await page.locator(".row-name", { hasText: "index.html" }).click();
    await write('<!doctype html>\n<p class="a">one</p><a href="about.html">about</a>\n<script type="module">\nimport { n } from "./mod";\nlocalStorage.visits = Number(localStorage.visits ?? 0) + 1;\nconst list = await (await fetch("data/list.json")).json();\nconsole.log("got", list.fruit[0], n, localStorage.visits);\nnull.x;\n</script>');
    const text = await see(/TypeError/);
    assert.match(text, /got mango 7 \d/);
    assert.match(text, /index\.html:8/);
    const frame = () => page.frames().find((one) => one.url().endsWith("/page.html"))!;
    await frame().locator("a").click();
    await page.waitForTimeout(400);
    assert.equal(await frame().evaluate(() => document.title), "About");
    assert.match(await page.locator(".result-name").innerText(), /about\.html/);
  },
  async "files can be renamed, moved, deleted and brought back"({ page, kept }) {
    const row = page.locator(".row-name", { hasText: "style.css" });
    await row.focus();
    await page.keyboard.press("F2");
    await page.locator(".naming input").fill("index.html");
    await page.locator(".naming p", { hasText: "already a file" }).waitFor();
    await page.locator(".naming input").fill("css/main.css");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    assert.deepEqual(Object.keys(await kept()).sort(), ["css/main.css", "index.html", "script.js"]);
    await page.locator(".row-name", { hasText: "script.js" }).focus();
    await page.keyboard.press("Delete");
    await page.waitForTimeout(150);
    assert.ok(!("script.js" in (await kept())));
    await page.locator(".note button", { hasText: "Undo" }).click();
    await page.waitForTimeout(150);
    assert.match((await kept())["script.js"]!, /gravity/);
    await page.locator(".find input").fill("GRAVITY");
    await page.locator(".hit").nth(1).click();
    assert.equal(await page.locator(".cm-lineNumbers .cm-activeLineGutter").innerText(), "17");
  },
  async "two tabs of one project stay the same"({ page, write, start }, _browser) {
    await start("JavaScript");
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.waitForSelector(".cm-content");
    await write("both");
    await other.waitForFunction(() => document.querySelector(".cm-content")?.textContent === "both");
    await other.locator(".cm-content").click();
    await other.keyboard.press("Control+End");
    await other.keyboard.type(" ways");
    await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent === "both ways");
    await other.close();
  },
  async "a project leaves as a zip and comes back the same"({ page, kept }) {
    const before = await kept();
    const [zip] = await Promise.all([page.waitForEvent("download"), page.locator(".top button", { hasText: "Download" }).click()]);
    assert.equal(zip.suggestedFilename(), "Boxes.zip");
    await page.locator(".logo").click();
    await page.locator("dialog input[type=file]").setInputFiles(await zip.path().then((path) => ({ name: "Back.zip", mimeType: "application/zip", buffer: readFileSync(path) })));
    await page.waitForFunction(() => document.title.startsWith("Back"));
    // The files are saved in more than one write, and a slow browser takes a while over the last.
    for (let i = 0; i < 50 && Object.keys(await kept()).length < Object.keys(before).length; i++) await page.waitForTimeout(100);
    assert.deepEqual(await kept(), before);
  },
  async "an earlier version can be looked at and brought back"({ page, start, write, kept }) {
    await start("JavaScript");
    const before = await kept();
    await write("let changed = 1;");
    await page.locator(".row-name", { hasText: "main.js" }).focus();
    await page.keyboard.press("Delete");
    await page.locator(".note", { hasText: "Deleted main.js" }).waitFor();
    await page.locator("button.saved").click();
    await page.locator(".versions li").nth(1).waitFor();
    assert.equal(await page.locator(".versions li").count(), 2);
    await page.locator(".versions li button").last().click();
    await page.locator(".versions .tab", { hasText: "comes back" }).waitFor();
    await page.locator(".versions .run").click();
    await page.locator(".note", { hasText: "Went back to" }).waitFor();
    await page.waitForTimeout(150);
    assert.deepEqual(await kept(), before);
    await page.locator(".note button", { hasText: "Undo" }).click();
    await page.waitForFunction(() => !document.querySelector(".row-name"));
    await page.waitForTimeout(150);
    assert.deepEqual(await kept(), {});
  },
  async "a mistake is marked while typing, and the mark goes when it's right"({ page, start, write, run, see }) {
    await start("JavaScript");
    await write("let a = 1;\nconsole.log(a;");
    await page.locator(".wrong", { hasText: "Line 2" }).waitFor();
    assert.equal(await page.locator(".wrong-line").innerText(), "console.log(a;");
    await write("console.log('fine');");
    await page.locator(".wrong").waitFor({ state: "detached" });
    await start("Python");
    await write("for x in range(3)\n    pass");
    // Python has to load first, and it's Python that finds this one.
    await page.locator(".wrong", { hasText: "expected ':'" }).waitFor({ timeout: 25_000 });
    await write("print('still', 'runs')");
    await page.locator(".wrong").waitFor({ state: "detached" });
    await run();
    await see(/still runs/, 25_000);
  },
  async "a file can be tidied, and it can be undone"({ page, start, write, newFile }) {
    const text = () => page.locator(".cm-content").evaluate((editor) => [...editor.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n"));
    const tidy = async (rough: string) => {
      await write(rough);
      await page.locator(".tidy").click();
      await page.locator(".note", { hasText: "Tidied" }).waitFor();
      return text();
    };
    await start("JavaScript");
    assert.equal(await tidy("const a={b:1}\nif(a)  {a.b=2}"), "const a = { b: 1 };\nif (a) {\n  a.b = 2;\n}\n");
    await page.locator(".note button", { hasText: "Undo" }).click();
    assert.equal(await text(), "const a={b:1}\nif(a)  {a.b=2}");
    for (const [name, rough, neat] of [
      ["a.ts", "let a:number=1", "let a: number = 1;\n"], ["a.py", "def f( a ):\n  return a+1", "def f(a):\n    return a + 1\n"], ["a.sql", "select a from b", "select\n  a\nfrom\n  b\n"],
      ["a.css", "a{b:c}", "a {\n  b: c;\n}\n"], ["a.html", "<p >hi</p >", "<p>hi</p>\n"], ["a.md", "*  one", "- one\n"], ["a.json", '{"a":1}', '{ "a": 1 }\n'],
    ] as const) {
      const note = page.locator(".note .quiet");
      if (await note.count()) await note.click();
      await newFile(name);
      assert.equal(await tidy(rough), neat, name);
    }
  },
  async "two people write together, offline too, and nothing is lost"({ page, start, write, see, run, newFile }, browser) {
    await start("JavaScript");
    await write("one\ntwo\nthree");
    await page.locator(".share").click();
    await page.locator(".name-field input").fill("Ada");
    await page.locator("dialog .run", { hasText: "Make a link" }).click();
    const link = `http://${await page.locator(".link-row input").inputValue()}`;
    await page.keyboard.press("Escape");

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const ben = await context.newPage();
    ben.setDefaultTimeout(6000);
    await ben.goto(link);
    await ben.locator(".name-field input").fill("Ben");
    await ben.keyboard.press("Enter");
    const text = (on: Page) => on.evaluate(() => [...document.querySelectorAll(".cm-line")].map((line) => [...line.childNodes].filter((node) => !(node as Element).classList?.contains("other")).map((node) => node.textContent).join("")).join("\n"));
    const same = async (words: RegExp) => {
      for (let i = 0; ; i++) {
        const [a, b] = await Promise.all([text(page), text(ben)]);
        if (a === b && words.test(a)) return a;
        if (i > 100) throw new Error(`Waited for ${words}\nAda has ${a}\nBen has ${b}`);
        await page.waitForTimeout(50);
      }
    };
    await same(/^one\ntwo\nthree$/);

    // Both type at once, in different places.
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+Home");
    await ben.locator(".cm-content").click();
    await ben.keyboard.press("Control+End");
    await Promise.all([page.keyboard.type("// Ada was here. ", { delay: 8 }), ben.keyboard.type(" // Ben was here.", { delay: 9 })]);
    await same(/^\/\/ Ada was here\. one\ntwo\nthree \/\/ Ben was here\.$/);
    assert.equal(await page.locator(".other").getAttribute("data-name"), "Ben");
    assert.equal(await page.locator(".faces button").getAttribute("aria-label"), "Ben is in main.js. Go there");

    // Undo only takes back your own.
    await page.keyboard.press("Control+z");
    await same(/^one\ntwo\nthree \/\/ Ben was here\.$/);

    // Offline, each goes on.
    await context.setOffline(true);
    await ben.locator(".saved.off").waitFor();
    await ben.keyboard.type(" Offline.");
    await page.keyboard.type("Meanwhile. ");
    await ben.waitForTimeout(100);
    await context.setOffline(false);
    await same(/^Meanwhile\. one\ntwo\nthree \/\/ Ben was here\. Offline\.$/);

    // Ada moves the file while Ben types in it.
    await page.locator(".row-name", { hasText: "main.js" }).focus();
    await page.keyboard.press("F2");
    await page.locator(".naming input").fill("src/start.js");
    await Promise.all([page.keyboard.press("Enter"), ben.keyboard.type("!!", { delay: 30 })]);
    await ben.locator(".tab.on", { hasText: "start.js" }).waitFor();
    await ben.keyboard.type("?");
    await same(/Offline\.!!\?$/);

    // What one runs, the other can read.
    await newFile("say.js");
    await write('console.log("hello from Ada");');
    await run();
    await see(/hello from Ada/);
    await ben.locator(".console", { hasText: "hello from Ada" }).waitFor();
    assert.match(await ben.locator(".result-name").innerText(), /say\.js\s*Finished/);

    // Deleting tells the other person, who can undo it.
    await page.locator(".row-name", { hasText: "start.js" }).focus();
    await page.keyboard.press("Delete");
    await ben.locator(".note", { hasText: "Ada deleted src/start.js" }).getByText("Put it back").click();
    await page.locator(".row-name", { hasText: "start.js" }).waitFor();

    // The address is the link, and leaving keeps everything.
    assert.equal(new URL(page.url()).pathname, new URL(link).pathname);
    await ben.reload();
    await ben.locator(".row-name", { hasText: "say.js" }).waitFor();
    await ben.locator(".share").click();
    await ben.getByText("Leave, and keep it for myself").click();
    await ben.waitForFunction(() => location.hash.length > 1);
    assert.equal(await ben.locator(".row-name").count(), 3);
    await ben.reload();
    await ben.locator(".row-name", { hasText: "say.js" }).waitFor();
    await context.close();
  },
  async "a replay plays what was written, and can't change it"({ page, start, write, run, see }, browser) {
    await start("JavaScript");
    await write("// first\n");
    await page.locator(".share").click();
    await page.locator(".name-field input").fill("Ada");
    await page.locator("dialog .run", { hasText: "Make a link" }).click();
    await page.keyboard.press("Escape");
    await write("console.log('replayed');");
    await run();
    await see(/replayed/);
    await page.locator(".saved", { hasText: "Everyone has this version" }).waitFor();
    await page.waitForTimeout(400);
    await page.locator(".share").click();
    await page.getByText("Make a link to the replay").click();
    const link = `http://${await page.getByLabel("Link to the replay").inputValue()}`;

    const context = await browser.newContext();
    const other = await context.newPage();
    other.setDefaultTimeout(6000);
    await other.goto(link);
    const code = other.locator(".cm-content");
    await other.getByText("Play again").waitFor();
    await other.locator(".cm-content", { hasText: "console.log('replayed');" }).waitFor();
    const slider = other.getByLabel("Moment in the replay");
    await slider.focus();
    await other.keyboard.press("Home");
    await other.locator(".cm-content", { hasText: "// first" }).waitFor();
    await code.click();
    await other.keyboard.type("no");
    assert.equal((await code.innerText()).trim(), "// first");
    // The run is marked, and leads to the moment it happened.
    await other.getByLabel(/where Ada ran main\.js/).click();
    await other.getByText("Ada ran main.js").waitFor();
    await other.getByText("Open a copy").click();
    await other.waitForFunction(() => location.hash.length > 1);
    await other.locator(".cm-content", { hasText: "console.log('replayed');" }).waitFor();
    await other.waitForFunction(() => document.title.startsWith("JavaScript"));
    await other.goto(`${site}/w/${"a".repeat(16)}`);
    await other.getByText("This replay isn't here any more").waitFor();
    await context.close();
  },
  async "two pages with the cable out end up the same"({ page }) {
    await page.goto(`${site}/how`);
    const [ada, ben] = [page.getByLabel("Ada's page"), page.getByLabel("Ben's page")];
    const type = async (pad: typeof ada, text: string) => {
      await pad.click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.keyboard.type(text);
    };
    await type(ada, "Yes! ");
    await page.waitForFunction(() => document.querySelectorAll(".cm-content")[1]!.textContent!.startsWith("Yes! The"));
    await page.getByText("Unplug").click();
    await type(ada, "One. ");
    await type(ben, "Two. ");
    assert.match(await ada.innerText(), /^One\. Yes/);
    assert.match(await ben.innerText(), /^Two\. Yes/);
    await page.getByText("5 letters waiting to cross").first().waitFor();
    await page.getByText("Plug it in", { exact: true }).click();
    await page.getByText("Both pages are the same.").waitFor();
    assert.match(await ada.innerText(), /^(One\. Two\.|Two\. One\.) Yes/);
    assert.equal(await ben.innerText(), await ada.innerText());
    // Undo takes back only what was typed on that side.
    await ben.click();
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(() => [...document.querySelectorAll(".cm-content")].every((one) => /^One\. Yes/.test(one.textContent!)));
    await page.getByText("Show me").click();
    await page.getByText("Plug it in", { exact: true }).waitFor();
    await page.getByText("Both pages are the same.").waitFor({ timeout: 10_000 });
    assert.match(await ada.innerText(), /^The (sleepy big black|big black sleepy) cat/);
    await page.setViewportSize({ width: 360, height: 640 });
    assert.equal(await page.evaluate(() => document.querySelector(".how")!.scrollWidth), 360);
  },
  async "every project to start from works at once"({ page, start, run, see, answer }) {
    const inside = page.frameLocator(".result iframe").first();
    await start("Stack");
    await inside.locator("#hint", { hasText: "Press the space bar" }).waitFor();
    await inside.locator("canvas").click();
    await inside.locator("#score", { hasText: /^[01]$/ }).waitFor();
    await start("Cloth");
    await inside.getByText("Weave another").click();
    await start("Market stall");
    await run();
    await see(/Saturday was the best day, with 32% of the week/, 20_000);
    await answer("onions");
    await see(/10% more on onions would add ₦5,040 a week/);
  },
  async "it opens without the internet, and a shared project catches up"({ page, write, newFile, kept }) {
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      while (!(await caches.match("/"))) await new Promise((done) => setTimeout(done, 50));
    });
    // Being offline doesn't stop live connections in every test browser, so this does.
    let away = true;
    await page.context().routeWebSocket(/\/live\//, (socket) => void (away ? socket.close() : socket.connectToServer()));
    await newFile("notes.txt");
    await write("before");
    await page.context().setOffline(true);
    await page.reload();
    await page.locator(".cm-content", { hasText: "before" }).waitFor();
    await page.locator(".share").click();
    await page.locator(".name-field input").fill("Ada");
    await page.locator("dialog .run", { hasText: "Make a link" }).click();
    await page.keyboard.press("Escape");
    await write("written offline");
    await page.locator(".saved.off").waitFor();
    await page.waitForTimeout(100);
    await page.reload();
    await page.locator(".cm-content", { hasText: "written offline" }).waitFor();
    away = false;
    await page.context().setOffline(false);
    await page.locator(".saved", { hasText: "Everyone has this version" }).waitFor({ state: "attached" });
    assert.deepEqual(await kept(), {});
  },
  async "a public project opens from GitHub"(_visit, browser) {
    // What passes through DevBox's own worker never reaches the stand-in for GitHub in WebKit.
    const { page, kept, close } = await visit(browser, { serviceWorkers: "block" });
    const files: Record<string, string> = { "README.md": "# Hi", "src/main.py": "print('from GitHub')", "src/node_modules/x.js": "no", "src/lib/a b.py": "x = 1" };
    const asked: string[] = [];
    await page.context().route("https://api.github.com/**", (route) => {
      asked.push(new URL(route.request().url()).pathname);
      const known = /\/(HEAD|feature%2Fone|feature\/one)$/.test(asked.at(-1)!);
      return route.fulfill({ status: known ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" }, json: { tree: Object.entries(files).map(([path, text]) => ({ path, type: "blob", size: text.length })) } });
    });
    await page.context().route("https://raw.githubusercontent.com/**", (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/ada\/tools\/(HEAD|feature\/one)\//, "");
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, body: files[path]! });
    });
    await page.locator(".logo").click();
    await page.getByText("Open from GitHub").click();
    await page.locator(".from input").fill("https://github.com/ada/tools");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.title.startsWith("tools")).catch(async () => assert.fail(`DevBox says: ${await page.locator(".note").innerText({ timeout: 500 }).catch(() => "nothing")}`));
    await page.waitForTimeout(200);
    assert.deepEqual(await kept(), { "README.md": "# Hi", "src/main.py": "print('from GitHub')", "src/lib/a b.py": "x = 1" });
    // A folder, on a branch with a slash in its name.
    await page.goto(`${site}/g/ada/tools/tree/feature/one/src`);
    await page.waitForFunction(() => document.title.startsWith("src"));
    await page.waitForTimeout(200);
    assert.deepEqual(await kept(), { "main.py": "print('from GitHub')", "lib/a b.py": "x = 1" });
    await page.goto(`${site}/g/ada/tools/tree/nothing`);
    await page.getByText("There's no such public project").waitFor();
    await close();
  },
  async "a copy inside another page can be changed and run, and keeps nothing"({ page, write, start }, browser) {
    await start("JavaScript");
    await write("console.log('from the page');");
    await page.locator(".share").click();
    await page.getByText("Make a link to a copy").click();
    const html = await page.getByLabel("HTML for another page").inputValue();
    const context = await browser.newContext();
    const blog = await context.newPage();
    blog.setDefaultTimeout(8000);
    // Another website, with a small DevBox in it.
    const blogs = createServer((_req, res) => void res.setHeader("Content-Type", "text/html").end(`<h1>My blog</h1>${html}`)).listen(port + 1);
    await blog.goto(`http://127.0.0.1:${port + 1}/`);
    const inside = blog.frameLocator("iframe").first();
    await inside.getByRole("button", { name: "Run", exact: true }).click();
    await inside.locator(".console", { hasText: "from the page" }).waitFor({ timeout: 15_000 });
    await inside.locator(".cm-content").click();
    await blog.keyboard.press("ControlOrMeta+a");
    await blog.keyboard.insertText("console.log('changed', 6 * 7);");
    await inside.getByRole("button", { name: "Run", exact: true }).click();
    await inside.locator(".console", { hasText: "changed 42" }).waitFor();
    // DevBox itself can't be put inside another page.
    for (const path of ["/", "/reports", `/r/${"a".repeat(16)}`, "/g/ada/tools"])
      assert.match((await fetch(site + path)).headers.get("content-security-policy")!, /frame-ancestors 'none'/, path);
    await context.close();
    blogs.close();
    blogs.closeAllConnections();
  },
  async "a copy opens for someone else, and nothing in it starts by itself"({ page, write }, browser) {
    await page.locator(".row-name", { hasText: "script.js" }).click();
    await write('document.body.textContent = "from a friend";');
    await page.locator(".share").click();
    await page.getByText("Make a link to a copy").click();
    const link = `http://${await page.getByLabel("Link to a copy").inputValue()}`;
    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto(link);
    await other.locator(".empty", { hasText: "Press Run index.html" }).waitFor();
    await other.waitForFunction(() => document.title.startsWith("Boxes"));
    assert.equal(await other.locator("iframe.page").count(), 0);
    await other.locator(".top .run").click();
    await other.frameLocator("iframe.page").getByText("from a friend").waitFor();
    await other.locator(".share").click();
    await other.getByText("Report this project").click();
    await other.getByText("Something else").click();
    await other.getByText("Send the report").click();
    await other.getByText("Thank you").waitFor();
    // A link that leads nowhere says so.
    await other.goto(`${site}/r/${"a".repeat(16)}`);
    await other.locator(".name-field input").fill("Cy");
    await other.keyboard.press("Enter");
    await other.getByText("This project isn't here any more").waitFor();
    await other.getByText("Go to my own projects").click();
    await other.waitForFunction(() => document.title.startsWith("Boxes"));
    await context.close();
  },
  async "nothing sticks out on a phone"({ page, see, start, run, answer }) {
    await page.setViewportSize({ width: 360, height: 640 });
    await start("Python");
    await run();
    await see(/Your guess/, 20_000);
    await answer("5");
    for (const part of ["Files", "Code", "Result"]) {
      await page.locator(".parts button", { hasText: part }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360, part);
      const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".app button, .app input")].filter((one) => one.offsetParent && !one.closest(".cm-editor") && (one.offsetHeight < 38 || one.offsetWidth < 38)).map((one) => one.outerHTML.slice(0, 80)));
      assert.deepEqual(small, [], part);
    }
  },
};

async function visit(browser: Browser, options: BrowserContextOptions = {}): Promise<Visit & { close: () => Promise<void>; broken: string[] }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  const broken: string[] = [];
  page.on("pageerror", (error) => {
    if (error.stack?.includes("/assets/index-")) broken.push(error.stack);
  });
  await page.goto(site);
  await page.waitForSelector(".cm-content");
  const select = async () => {
    await page.locator(".cm-content").click();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
  };
  return {
    page, broken,
    close: () => context.close(),
    run: async () => {
      await page.waitForTimeout(30);
      await page.keyboard.press("Control+Enter");
    },
    see: async (words, wait = 6000) => {
      const until = Date.now() + wait;
      for (;;) {
        const text = await page.locator(".result").innerText({ timeout: wait }).catch(() => "");
        if (words.test(text)) return text;
        if (Date.now() > until) throw new Error(`Waited for ${words}, but the result says:\n${text.slice(0, 800)}`);
        await page.waitForTimeout(50);
      }
    },
    write: async (text) => {
      await select();
      await page.keyboard.insertText(text);
      await page.waitForTimeout(30);
    },
    start: async (template) => {
      await page.locator(".logo").click();
      await page.locator(".templates button").filter({ has: page.locator("b", { hasText: new RegExp(`^${template}$`) }) }).click();
      await page.waitForFunction((name) => document.title.startsWith(name), template);
      await page.waitForTimeout(100);
    },
    answer: async (line) => {
      await page.locator(".answer input").fill(line);
      await page.locator(".answer input").press("Enter");
    },
    newFile: async (name) => {
      await page.locator('[title="New file"]').click();
      await page.locator(".naming input").fill(name);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(80);
    },
    kept: () => page.evaluate(() => new Promise<Record<string, string>>((done) => {
      const open = indexedDB.open("devbox");
      open.onsuccess = () => {
        const all = open.result.transaction("files").objectStore("files").getAll();
        all.onsuccess = () => {
          open.result.close();
          const mine = (all.result as { project: string; path: string; content: string }[]).filter(({ project }) => `#${project}` === location.hash);
          done(Object.fromEntries(mine.map(({ path, content }) => [path, content])));
        };
      };
    })),
  };
}

const only = process.argv[2] && new RegExp(process.argv[2]);
process.on("exit", () => {
  server?.kill();
  rmSync(folder, { recursive: true, force: true });
});
const browser = await { chromium, firefox, webkit }[browserName].launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
await serve();
let failed = 0;
const waiting = Object.entries(tests).filter(([name]) => !only || only.test(name));
const work = async () => {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const [name, test] = next;
    const began = Date.now();
    const one = await visit(browser);
    try {
      // Some steps wait for ever if a browser never answers.
      await Promise.race([test(one, browser), new Promise((_, stop) => setTimeout(() => stop(new Error("This took more than a minute")), 60_000).unref())]);
      assert.deepEqual(one.broken, []);
      console.log(`✓ ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed++;
      console.log(`✗ ${name}\n${String((error as Error).stack).slice(0, 1500)}`);
      console.log("The message says:", await one.page.locator(".note").innerText({ timeout: 500 }).catch(() => "nothing"));
      console.log("The result says:", await one.page.locator(".result").innerText({ timeout: 500 }).catch(() => "nothing"));
      await one.page.screenshot({ path: `/tmp/failed-${failed}.png` }).catch(() => {});
    }
    await Promise.race([one.close(), new Promise((done) => setTimeout(done, 5000).unref())]);
  }
};
await Promise.all([work(), work(), work(), work()]);

// A new version of DevBox goes live while a program waits for a line.
if (!only || only.test("update")) {
  const one = await visit(browser);
  try {
    await one.start("JavaScript");
    await one.write('console.log("got", prompt("Still there?"));');
    await one.run();
    await one.see(/Still there/);
    const gone = new Promise((done) => server!.once("exit", done));
    server!.kill();
    await gone;
    await serve();
    await one.answer("yes");
    await one.see(/got yes/);
    console.log("✓ a program that waits for typing survives an update of the server");
  } catch (error) {
    failed++;
    console.log(`✗ update while waiting\n${String((error as Error).message).slice(0, 800)}`);
  }
}
await browser.close();
server!.kill();
process.exitCode = failed ? 1 : 0;
