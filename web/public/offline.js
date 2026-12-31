// Lets DevBox open without the internet. It always asks the server first, so a new version
// is never held back. Only when there's no answer does it use what it kept.

const shelf = "pages";
const isPart = (path) => path.startsWith("/assets/") || path === "/first.js" || path === "/favicon.svg";

/** Keeps the page and what it needs to start, and lets go of older versions. */
async function keep(page) {
  const kept = await caches.open(shelf);
  const html = await page.clone().text();
  const before = await kept.match("/");
  if (before && (await before.text()) === html) return;
  const parts = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(([, path]) => path);
  await kept.addAll(parts);
  await kept.put("/", page);
  for (const old of await kept.keys()) {
    const { pathname } = new URL(old.url);
    if (pathname !== "/" && !parts.includes(pathname)) await kept.delete(old);
  }
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(fetch("/").then(keep));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== "GET" || origin !== location.origin) return;
  if (request.mode === "navigate") {
    if (request.destination !== "document" || /\.html$|^\/healthz$/.test(pathname)) return;
    event.respondWith(
      fetch(request).then(
        (page) => {
          // Every address shows the same page, so any of them will do.
          if (page.ok && page.headers.get("Content-Type")?.startsWith("text/html")) event.waitUntil(keep(page.clone()).catch(() => {}));
          return page;
        },
        async () => (await (await caches.open(shelf)).match("/")) ?? Response.error(),
      ),
    );
  } else if (isPart(pathname)) {
    event.respondWith(
      (async () => {
        const kept = await caches.open(shelf);
        const known = pathname.startsWith("/assets/") && (await kept.match(pathname));
        if (known) return known;
        try {
          const part = await fetch(request);
          if (part.ok) event.waitUntil(kept.put(pathname, part.clone()).catch(() => {}));
          return part;
        } catch {
          return (await kept.match(pathname)) ?? Response.error();
        }
      })(),
    );
  }
});
