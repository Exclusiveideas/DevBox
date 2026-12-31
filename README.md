# DevBox

![DevBox with a small web page open: the files, the code, and the page running beside it](docs/devbox.webp)

A code editor in the browser. Write a web page, JavaScript, TypeScript, Python or SQL,
and run it on the spot, on a laptop or a phone. There's no account, and the code runs on
your own device.

## How it works

### Your files

Files are kept in your browser, in IndexedDB. Each letter goes to the file it was typed
in, never to "the open file", so switching files quickly can't mix them up. Two tabs with
the same project stay in step.

Clearing the browser's data clears your projects, so download the ones you care about.
A project comes in and goes out as a zip file.

### Your code

| You write | What runs it |
| --- | --- |
| HTML, CSS | The browser. The page updates as you type. |
| JavaScript | A worker. Packages from npm load from [esm.sh](https://esm.sh). |
| TypeScript | The same, after [Sucrase](https://github.com/alangpierce/sucrase) removes the types. They aren't checked. |
| Python | [Pyodide](https://pyodide.org), which is Python 3.14 built for the browser. Packages such as NumPy load from jsDelivr. |
| SQL | [SQLite](https://sql.js.org), with an empty database for each run |

Code runs in a frame that the browser treats as another website, so it can't read your
projects or anything else DevBox keeps. Browsers don't keep what such a frame downloads, so
the page outside fetches Python and hands it in. Otherwise each run would download 6 MB.

**Stop always works.** Python, SQL and scripts run in a worker, which can be ended from
outside. A page can't, because an endless loop in it would freeze the whole tab. So DevBox
adds a small check to each loop in a page, and a loop that runs too long ends with a
message that names its line.

**Programs can wait for you to type.** Python's `input()` has to stop the program until
there's an answer, and a browser has no simple way to do that. The program asks the server
for the next line and waits for the reply. The line you type goes to the server and
straight back to your program, and isn't stored. It's the only thing you write that leaves
your device.

## The code

| Folder | What it holds |
| --- | --- |
| `project/` | Files, search, zip, and what runs what. It knows nothing about the screen. |
| `web/` | The editor, in React and [CodeMirror](https://codemirror.net). `web/src/box/` is what runs your code. |
| `server/` | Sends the pages, and passes on what you type. It uses no packages. |
| `test/` | Random edits, and visits in a real browser. |

## Run it

You need Node 22.18 or later.

```sh
npm install
npm run dev
```

Open `http://localhost:3000`.

## Test it

```sh
npm test          # random typing, switching, moving and deleting, compared with a model
npm run build
npx playwright-core install --only-shell chromium
npm run browser   # uses DevBox like a visitor, in a real browser
```

The browser tests stop endless loops, try to reach DevBox's files from inside a program,
and replace the server while a program waits for typing.

## Put it online

Any server that runs the `Dockerfile` will do. It keeps nothing, so there's no folder to
back up. A proxy in front must allow a request to wait for 25 seconds, or set `PATIENCE`
to fewer milliseconds.

## The first version

I built the first DevBox in 2024 with Next.js, and a second server that ran everyone's
code. This one replaces it. The old one is in this repository's history.
