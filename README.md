# DevBox

![DevBox with a small web page open: the files, the code, and the page running beside it](docs/devbox.webp)

A code editor in the browser. Write a web page, JavaScript, TypeScript, Python or SQL,
and run it on the spot, on a laptop or a phone. Send someone the link, and you write in it
together. There's no account, and the code runs on your own device.

## How it works

### Your files

Files are kept in your browser, in IndexedDB. Each letter goes to the file it was typed
in, never to "the open file", so switching files quickly can't mix them up. Two tabs with
the same project stay in step.

A public project on GitHub opens by its link, or by changing `github.com` to
`devbox.muftau.dev/g` in its address. A link to one folder opens only that folder. Your browser
gets the files straight from GitHub.

Clearing the browser's data clears your projects, so download the ones you care about.
A project comes in and goes out as a zip file.

DevBox also keeps earlier versions by itself: one when you start changing a project, and one
every five minutes while you go on. You see what's different before you go back, and going
back can be undone. The versions have a database of their own, and files that didn't change
are kept once. They get further apart as they get older, and if the browser runs out of
space, they go first.

### While you type

The first mistake in the file is underlined, with its line and the reason below the code.
JavaScript, TypeScript, JSON and CSS are checked on the page. Python is asked about its own
files: the copy that's kept ready for the next run reads yours without running it.

**Tidy** puts the lines and spaces in order with [Prettier](https://prettier.io),
[Ruff](https://docs.astral.sh/ruff) for Python, and
[SQL Formatter](https://github.com/sql-formatter-org/sql-formatter). They only download when
you use them. A tidied file changes in many small places, not as a whole, so other people's
cursors stay where they were.

### Writing together

**Share** gives you a link, and up to 8 people can work in the project at once. You see each
other's cursors, and what each other's programs print. You can also send a copy, which is
its own project from then on.

You can try it at [devbox.muftau.dev/how](https://devbox.muftau.dev/how), with two pages and a
cable to unplug.

Nobody ever sends a whole file. Each letter has a name, and says which letter it was typed
beside, so two people can type in the same line and everyone ends up with the same text.
Deleted letters stay as empty marks, because someone who is offline may still be typing next
to one. I followed the [Fugue](https://arxiv.org/abs/2305.00583) paper for this. Renaming,
moving and deleting files work the same way: if two people do it at once, the later one
counts, and a deleted file can always be put back.

What you type counts at once on your screen. Your browser keeps each change until the server
says it's on disk. DevBox also opens without internet. So you can lose the connection, close
the page, open it again and go on writing, and it all arrives later. The server writes to SQLite before it tells anyone.

### Watching how it was written

Every project that people write in together can be played back from its first letter. Each
person has a colour, and you see where they typed and when they ran it. Long pauses are cut
to about a second, and what someone typed offline plays at the pace of typing. You can open a
copy from any moment.

A replay has a link of its own. It shows everything that was ever in the project, deleted
parts too, and whoever has it can't change anything.

There's no recording to make or keep. The server already has every change, in order, because
that's how the project stays the same for everyone. A replay applies them again, one by one.

| Shared | Who can open it | When it's deleted |
| --- | --- | --- |
| A project you write in together | Whoever has the link | 30 days after its last change |
| A replay | Whoever has its link | With its project |
| A copy | Whoever has the link | 90 days after someone last opened it |

A project that someone else made never starts by itself. Everyone can report one, and I
look at the reports at `/reports`.

### Inside another page

**Share**, then **Make a link to a copy**, also gives you a piece of HTML for a blog post or a
lesson. Readers can change the code and run it there, and nothing they do is kept. Only this
small DevBox can be inside another page. The full one refuses, so no page can put it under
something else and trick you into pressing it.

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
outside. They may run as long as they like, and one that says nothing for 5 seconds gets a
message with its own way to stop it. A page can't be ended from outside, because an endless
loop in it would freeze the whole tab. So DevBox adds a small check to each loop in a page,
and a loop that runs too long ends with a message that names its line.

**Programs can wait for you to type.** Python's `input()` has to stop the program until
there's an answer, and a browser has no simple way to do that. The program asks the server
for the next line and waits for the reply. The line you type goes to the server and
straight back to your program, and isn't stored. Unless you share a project, it's the only
thing you write that leaves your device.

## The code

| Folder | What it holds |
| --- | --- |
| `project/` | Files, search, zip, and what runs what. It knows nothing about the screen. |
| `web/` | The editor, in React and [CodeMirror](https://codemirror.net). `web/src/box/` is what runs your code. |
| `room/` | A project that several people change at once. The browser and the server share it. |
| `server/` | Sends the pages, keeps shared projects, and passes on what you type. Its only package is [ws](https://github.com/websockets/ws). |
| `test/` | Random edits, crashes, and visits in real browsers. |

## Run it

You need Node 22.18 or later.

```sh
npm install
npm run dev
```

Open `http://localhost:3000`.

## Test it

```sh
npm test          # random edits by one person and by several, compared with simple models
npm run crash kill     # 20 people write while the server is killed again and again
npm run crash update   # 20 people write while a new version takes over
npm run build
npx playwright-core install --only-shell chromium
npm run browser   # uses DevBox like a visitor, in a real browser
```

The crash tests also close pages in the middle of it all. In the end every room must be the
same for everyone, and hold every change that anyone made. For the browser tests, set
`BROWSER` to `firefox` or `webkit` to use those instead of Chromium.

The browser tests stop endless loops, try to reach DevBox's files from inside a program,
and replace the server while a program waits for typing.

## Put it online

Any server that runs the `Dockerfile` will do. Shared projects are in one SQLite file, in the
folder that `STORAGE_DIR` names, so keep that folder when a new version replaces the old one.
Two versions can use it at the same time. Set `REPORTS_KEY`, with at least 12 letters or
numbers, to read reports. A proxy in front must pass on WebSockets and the visitor's address,
and allow a request to wait for 25 seconds, or set `PATIENCE` to fewer milliseconds.

## The first version

I built the first DevBox in 2024 with Next.js, and a second server that ran everyone's
code. This one replaces it. The old one is in this repository's history.
