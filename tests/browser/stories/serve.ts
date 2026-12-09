/**
 * Serves the built Storybook (`bun run build:storybook`) for the story suite, the way
 * the project site does: static files, nothing else.
 *
 * Usage: `bun run tests/browser/stories/serve.ts [port]` (default 7660).
 */
import { existsSync } from "node:fs";
import { join, normalize } from "node:path";

const ROOT = join(import.meta.dir, "../../../packages/ui/storybook-static");
const port = Number(process.argv[2] ?? 7660);

if (!existsSync(join(ROOT, "index.json"))) {
  console.error(`No built Storybook at ${ROOT}: run \`bun run build:storybook\` first.`);
  process.exit(1);
}

Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const path = normalize(decodeURIComponent(new URL(req.url).pathname));
    if (path.includes("..")) return new Response("Bad path", { status: 400 });
    const file = Bun.file(join(ROOT, path.endsWith("/") ? `${path}index.html` : path));
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});
console.log(`Storybook at http://127.0.0.1:${port}/`);
