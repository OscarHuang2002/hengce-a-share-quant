import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const clientRoot = join(root, "dist", "client");
const desktopRoot = join(root, "desktop", "static");
const workerUrl = new URL("../dist/server/index.js", import.meta.url);
workerUrl.searchParams.set("desktop-export", Date.now().toString());
const { default: worker } = await import(workerUrl.href);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const response = await worker.fetch(
  new Request("http://127.0.0.1:18765/", {
    headers: { accept: "text/html" },
  }),
  {
    ASSETS: {
      fetch: async (request) => {
        const pathname = new URL(request.url).pathname.replace(/^\/+/, "");
        try {
          const contents = await readFile(join(clientRoot, pathname));
          return new Response(contents, {
            headers: {
              "content-type": mimeTypes[extname(pathname)] ?? "application/octet-stream",
            },
          });
        } catch {
          return new Response("Not found", { status: 404 });
        }
      },
    },
  },
  {
    waitUntil() {},
    passThroughOnException() {},
  },
);

if (!response.ok) {
  throw new Error(`Desktop export failed: ${response.status}`);
}

await rm(desktopRoot, { recursive: true, force: true });
await mkdir(desktopRoot, { recursive: true });
await cp(join(clientRoot, "assets"), join(desktopRoot, "assets"), { recursive: true });
await writeFile(join(desktopRoot, "index.html"), await response.text(), "utf8");
console.log(desktopRoot);
