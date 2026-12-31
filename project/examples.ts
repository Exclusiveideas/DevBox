import type { Template } from "./templates.ts";

// Projects that do something as soon as they open, and are short enough to read. The numbers
// worth changing come first.

const page = (title: string, words: string, script: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${title}</title>
    <link rel="stylesheet" href="style.css">
  </head>
  <body>
    <canvas></canvas>
    ${words}
    <script src="${script}"></script>
  </body>
</html>
`;

export const examples: Template[] = [
  {
    id: "stack", name: "Stack", about: "A small game. Drop each box on the last one", open: "game.js",
    files: {
      "index.html": page("Stack", `<p id="score"></p>\n    <p id="hint" role="status"></p>`, "game.js"),
      "style.css": `html, body {
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: #16181b;
  color: #f4f4f2;
  font: 18px/1.4 system-ui, sans-serif;
  touch-action: none;
  user-select: none;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
}

p {
  position: fixed;
  left: 24px;
  right: 24px;
  margin: 0;
}

#score {
  top: 16px;
  font-size: 56px;
  font-weight: 600;
  line-height: 1;
}

#hint {
  top: 80px;
}
`,
      "game.js": `// Make it harder, or easier.
const startSpeed = 3;
const faster = 0.12; // added for each box
const forgiven = 5; // a miss this small still counts as perfect
const tall = 38;
const colours = ["#eb3b14", "#f2703f", "#f7a072", "#f4f4f2", "#b9c0c8", "#6d737b"];

const canvas = document.querySelector("canvas");
const pen = canvas.getContext("2d");
const score = document.querySelector("#score");
const hint = document.querySelector("#hint");

let tower, moving, scraps, over, camera;

function begin() {
  const wide = Math.min(240, innerWidth * 0.55);
  tower = [{ x: (innerWidth - wide) / 2, wide }];
  scraps = [];
  over = false;
  camera = 0;
  next();
  say("Press the space bar, or tap, to drop the box.");
}

function next() {
  const { wide } = tower.at(-1);
  const fromLeft = tower.length % 2 === 1;
  const speed = startSpeed + tower.length * faster;
  moving = { x: fromLeft ? 0 : innerWidth - wide, wide, speed: fromLeft ? speed : -speed };
}

function drop() {
  if (over) return begin();
  const below = tower.at(-1);
  if (Math.abs(moving.x - below.x) <= forgiven) moving.x = below.x;

  // Only the part that lies on the box below stays.
  const left = Math.max(moving.x, below.x);
  const right = Math.min(moving.x + moving.wide, below.x + below.wide);
  if (right <= left) {
    fall(moving.x, moving.wide);
    return end();
  }
  if (moving.x < left) fall(moving.x, left - moving.x);
  if (moving.x + moving.wide > right) fall(right, moving.x + moving.wide - right);
  tower.push({ x: left, wide: right - left });
  say("");
  next();
}

function fall(x, wide) {
  scraps.push({ x, wide, level: tower.length, down: 0, fallen: 0 });
}

function end() {
  over = true;
  const boxes = tower.length - 1;
  const best = Math.max(boxes, Number(localStorage.getItem("best") ?? 0));
  localStorage.setItem("best", best);
  say(\`Missed. Your best is \${best}. Press to play again.\`);
}

function say(words) {
  score.textContent = tower.length - 1;
  hint.textContent = words;
}

function box(x, level, wide, fallen = 0) {
  const y = innerHeight - 40 - (level + 1) * tall + camera + fallen;
  pen.fillStyle = colours[level % colours.length];
  pen.fillRect(x, y, wide, tall - 3);
}

let last = performance.now();
function frame(now) {
  // The same speed on every screen, however often it draws.
  const time = Math.min(3, (now - last) / 16.7);
  last = now;

  if (!over) {
    moving.x += moving.speed * time;
    const end = innerWidth - moving.wide;
    if (moving.x < 0 || moving.x > end) {
      moving.x = Math.max(0, Math.min(end, moving.x));
      moving.speed *= -1;
    }
  }
  const high = Math.max(0, tower.length * tall - innerHeight * 0.45);
  camera += (high - camera) * 0.1 * time;

  pen.clearRect(0, 0, innerWidth, innerHeight);
  tower.forEach(({ x, wide }, level) => box(x, level, wide));
  if (!over) box(moving.x, tower.length, moving.wide);
  for (const scrap of scraps) {
    scrap.down += 0.6 * time;
    scrap.fallen += scrap.down * time;
    box(scrap.x, scrap.level, scrap.wide, scrap.fallen);
  }
  scraps = scraps.filter(({ fallen }) => fallen < innerHeight * 2);
  requestAnimationFrame(frame);
}

function fit() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
  pen.scale(devicePixelRatio, devicePixelRatio);
}

addEventListener("resize", () => (fit(), begin()));
addEventListener("pointerdown", drop);
addEventListener("keydown", (key) => {
  if (key.code !== "Space" || key.repeat) return;
  key.preventDefault();
  drop();
});

fit();
begin();
requestAnimationFrame(frame);
`,
    },
  },
  {
    id: "cloth", name: "Cloth", about: "A page that weaves a new pattern each time", open: "weave.js",
    files: {
      "index.html": page("Cloth", `<button>Weave another</button>`, "weave.js"),
      "style.css": `html, body {
  height: 100%;
  margin: 0;
  overflow: hidden;
  background: #14110f;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}

button {
  position: fixed;
  left: 20px;
  bottom: 20px;
  padding: 12px 18px;
  border: 0;
  background: #14110f;
  color: #fff;
  font: 600 16px system-ui, sans-serif;
  cursor: pointer;
}
`,
      "weave.js": `// Aso oke is woven in long narrow strips, which are then sewn side by side.
// Put your own colours here. The first of each set is used the most.
const sets = [
  ["#7a1f2b", "#d9a441", "#f3e6cf", "#2b1a17"],
  ["#1d3557", "#e9ecef", "#c1121f", "#6b8fb3"],
  ["#2f4a36", "#e3c16f", "#efe9dc", "#a8452c"],
  ["#5b2a6e", "#e8b4c8", "#f6efe6", "#c98b2b"],
];
const thread = 3; // how thick, in pixels
const strip = 46; // how many threads wide

const canvas = document.querySelector("canvas");
const pen = canvas.getContext("2d");
const any = (list) => list[Math.floor(Math.random() * list.length)];
const between = (low, high) => low + Math.floor(Math.random() * (high - low + 1));

/** Thin and thick stripes, the same from both sides. */
function stripes([main, ...others]) {
  const threads = Array(strip).fill(main);
  for (let n = 0; n < 3; n++) {
    const at = between(2, strip / 2 - 4);
    const colour = any(others);
    const end = at + between(1, 4);
    for (let one = at; one < end; one++) threads[one] = threads[strip - 1 - one] = colour;
  }
  return threads;
}

/** Bands of diamonds that repeat down the strip. */
function bands([, ...others]) {
  const gap = between(40, 90);
  const high = between(9, 19) * 2 + 1;
  const start = between(0, gap);
  const [ground, shape] = [any(others), any(others)];
  return (x, y) => {
    const row = (y + start) % (gap + high);
    if (row >= high) return null;
    if (row < 2 || row >= high - 2) return shape;
    const across = Math.abs(((x + 0.5) % (strip / 2)) - strip / 4) / (strip / 4);
    const down = Math.abs(row - (high - 1) / 2) / (high / 2);
    return across + down < 0.8 ? shape : ground;
  };
}

let weaving = 0;
function weave() {
  cancelAnimationFrame(weaving);
  const colours = any(sets);
  const wide = (canvas.width = Math.ceil(innerWidth / thread));
  const tall = (canvas.height = Math.ceil(innerHeight / thread));

  // Two kinds of strip take turns, as they often do in the real cloth.
  const kinds = [0, 1].map(() => ({ warp: stripes(colours), pattern: bands(colours) }));
  let y = 0;
  function rows() {
    for (const end = Math.min(tall, y + 5); y < end; y++) {
      for (let x = 0; x < wide; x++) {
        const { warp, pattern } = kinds[Math.floor(x / strip) % 2];
        const inside = x % strip;
        // Threads go over and under, so every other one shows what runs the other way.
        const over = (x + y) % 2 === 0;
        pen.fillStyle = pattern(inside, y) ?? (over ? warp[inside] : colours[0]);
        pen.fillRect(x, y, 1, 1);
        pen.fillStyle = inside === 0 ? "#0007" : over ? "#0000" : "#0002";
        pen.fillRect(x, y, 1, 1);
      }
    }
    if (y < tall) weaving = requestAnimationFrame(rows);
  }
  rows();
}

document.querySelector("button").addEventListener("click", weave);
addEventListener("resize", weave);
weave();
`,
    },
  },
  {
    id: "stall", name: "Market stall", about: "A week of sales in a table, read with Python", open: "main.py",
    files: {
      "main.py": `import csv
from collections import defaultdict

# Every row of sales.csv is one thing sold on one day.
with open("sales.csv") as file:
    rows = list(csv.DictReader(file))

by_day = defaultdict(int)
by_item = defaultdict(int)
for row in rows:
    money = int(row["sold"]) * int(row["price"])
    by_day[row["day"]] += money
    by_item[row["item"]] += money


def chart(title, totals):
    print(title)
    most = max(totals.values())
    for name, money in totals.items():
        bar = "█" * round(money / most * 24)
        print(f"  {name:<10} {bar:<24} ₦{money:>7,}")
    print()


chart("What came in each day", by_day)

best_first = dict(sorted(by_item.items(), key=lambda pair: -pair[1]))
chart("What brought it in", best_first)

best_day = max(by_day, key=by_day.get)
print(f"{best_day} was the best day, with {by_day[best_day] / sum(by_day.values()):.0%} of the week.")

item = input("Which item would you charge more for? ").strip().capitalize()
if item in by_item:
    extra = by_item[item] * 0.1
    print(f"If people bought just as much, 10% more on {item.lower()} would add ₦{extra:,.0f} a week.")
else:
    print(f"The stall doesn't sell that. It sells {', '.join(by_item).lower()}.")
`,
      "sales.csv": `day,item,sold,price
Monday,Tomatoes,18,500
Monday,Peppers,25,200
Monday,Onions,14,400
Monday,Plantain,9,800
Tuesday,Tomatoes,15,500
Tuesday,Peppers,22,200
Tuesday,Onions,17,400
Tuesday,Plantain,6,800
Wednesday,Tomatoes,21,500
Wednesday,Peppers,30,200
Wednesday,Onions,16,400
Wednesday,Plantain,11,800
Thursday,Tomatoes,19,500
Thursday,Peppers,24,200
Thursday,Onions,12,400
Thursday,Plantain,10,800
Friday,Tomatoes,34,500
Friday,Peppers,41,200
Friday,Onions,28,400
Friday,Plantain,19,800
Saturday,Tomatoes,47,500
Saturday,Peppers,52,200
Saturday,Onions,39,400
Saturday,Plantain,31,800
`,
    },
  },
];
