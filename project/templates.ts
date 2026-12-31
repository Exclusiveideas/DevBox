import type { Content } from "./files.ts";

export type Template = { id: string; name: string; about: string; open: string; files: Record<string, Content> };

export const templates: Template[] = [
  {
    id: "page", name: "Web page", about: "HTML, CSS and JavaScript", open: "script.js",
    files: {
      "index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Boxes</title>
    <link rel="stylesheet" href="style.css">
  </head>
  <body>
    <p>Press anywhere to drop a box.</p>
    <canvas></canvas>
    <script src="script.js"></script>
  </body>
</html>
`,
      "style.css": `html, body {
  height: 100%;
  margin: 0;
  background: #16181b;
  color: #f4f4f2;
  font: 18px/1.4 system-ui, sans-serif;
}

canvas {
  display: block;
  touch-action: none;
}

p {
  position: fixed;
  inset: 24px 24px auto;
  margin: 0;
  pointer-events: none;
}
`,
      "script.js": `// Change a number and watch the page on the other side.
const gravity = 0.5;
const bounce = 0.6;
const size = 54;
const colours = ["#eb3b14", "#f4f4f2", "#f4f4f2", "#6d737b"];

const canvas = document.querySelector("canvas");
const pen = canvas.getContext("2d");
const boxes = [];

function drop(x, y) {
  const colour = colours[boxes.length % colours.length];
  boxes.push({ x, y, colour, across: Math.random() * 8 - 4, down: 0 });
}

function move(box) {
  box.down += gravity;
  box.x += box.across;
  box.y += box.down;

  const floor = canvas.height - size;
  if (box.y > floor) {
    box.y = floor;
    box.down *= -bounce;
    box.across *= 0.98;
  }
  if (box.x < 0 || box.x > canvas.width - size) {
    box.x = Math.max(0, Math.min(box.x, canvas.width - size));
    box.across *= -1;
  }
}

function frame() {
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.lineWidth = 6;
  for (const box of boxes) {
    move(box);
    pen.strokeStyle = box.colour;
    pen.strokeRect(box.x + 3, box.y + 3, size - 6, size - 6);
  }
  requestAnimationFrame(frame);
}

function fit() {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
}

addEventListener("resize", fit);
canvas.addEventListener("pointerdown", (press) => drop(press.x - size / 2, press.y - size / 2));

fit();
for (let n = 1; n <= 7; n++) drop((canvas.width * n) / 8 - size / 2, -n * 60);
frame();
`,
    },
  },
  {
    id: "python", name: "Python", about: "Python 3.14, with input()", open: "main.py",
    files: {
      "main.py": `import random

secret = random.randint(1, 100)
print("I'm thinking of a number from 1 to 100.")

tries = 0
while True:
    answer = input("Your guess: ")
    if not answer.isdigit():
        print("Type a whole number.")
        continue

    tries += 1
    guess = int(answer)
    if guess < secret:
        print("Higher.")
    elif guess > secret:
        print("Lower.")
    else:
        print(f"Yes, it was {secret}. That took you {tries}.")
        break
`,
    },
  },
  {
    id: "js", name: "JavaScript", about: "Runs on its own, without a page", open: "main.js",
    files: {
      "main.js": `// How long would a snail take to get there?
const snail = 48; // metres an hour

const trips = [
  { to: "The end of the garden", metres: 20 },
  { to: "The corner shop", metres: 650 },
  { to: "Lagos to Ibadan", metres: 128_000 },
];

for (const { to, metres } of trips) {
  const hours = metres / snail;
  const time = hours < 48 ? \`\${hours.toFixed(1)} hours\` : \`\${Math.round(hours / 24)} days\`;
  console.log(\`\${to}: \${time}\`);
}
`,
    },
  },
  {
    id: "ts", name: "TypeScript", about: "Types are removed, not checked", open: "main.ts",
    files: {
      "main.ts": `import { total, type Item } from "./basket";

const basket: Item[] = [
  { name: "Rice", price: 2400, count: 2 },
  { name: "Plantain", price: 350, count: 6 },
  { name: "Pepper", price: 200, count: 3 },
];

console.table(basket);
console.log(\`Total: ₦\${total(basket).toLocaleString("en")}\`);
`,
      "basket.ts": `export type Item = { name: string; price: number; count: number };

export function total(items: Item[]): number {
  return items.reduce((sum, item) => sum + item.price * item.count, 0);
}
`,
    },
  },
  {
    id: "sql", name: "SQL", about: "SQLite, with a fresh database each run", open: "main.sql",
    files: {
      "main.sql": `-- Every run starts with an empty database.
create table films (title text, year integer, minutes integer);

insert into films values
  ('Metropolis', 1927, 153),
  ('The Red Balloon', 1956, 35),
  ('Playtime', 1967, 124),
  ('Touki Bouki', 1973, 95);

select title, year from films
where minutes < 130
order by year;

select count(*) as films, avg(minutes) as average_minutes from films;
`,
    },
  },
  { id: "empty", name: "Empty", about: "Start with one blank file", open: "main.js", files: { "main.js": "" } },
];
