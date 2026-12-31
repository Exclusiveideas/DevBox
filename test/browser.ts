import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright-core";

// Uses DevBox the way a visitor does, in a real browser, against the real server.

const port = 4810;
const site = `http://localhost:${port}`;
let server: ChildProcess | undefined;
const serve = async () => {
  server = spawn(process.execPath, ["server/main.ts"], { env: { ...process.env, PORT: String(port), PATIENCE: "1500" }, stdio: ["ignore", "pipe", "inherit"] });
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
    assert.match(await see(/TypeError/), /at f \(main\.js:2:8\)\n\s+at main\.js:4:1/);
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
    await page.waitForTimeout(150);
    assert.deepEqual(await kept(), before);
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

async function visit(browser: Browser): Promise<Visit & { close: () => Promise<void>; broken: string[] }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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
process.on("exit", () => server?.kill());
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
await serve();
let failed = 0;
const waiting = Object.entries(tests).filter(([name]) => !only || only.test(name));
const work = async () => {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const [name, test] = next;
    const began = Date.now();
    const one = await visit(browser);
    try {
      await test(one, browser);
      assert.deepEqual(one.broken, []);
      console.log(`✓ ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
    } catch (error) {
      failed++;
      console.log(`✗ ${name}\n${String((error as Error).stack).slice(0, 1500)}`);
      await one.page.screenshot({ path: `/tmp/failed-${failed}.png` }).catch(() => {});
    }
    await one.close();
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
