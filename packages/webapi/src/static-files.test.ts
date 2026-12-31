/** A site must be served the same from a directory and from files embedded in a binary. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { type StaticSource, staticFiles } from "./static-files";

let root: string;
let fromDir: Hono;
let fromMap: Hono;

function site(source: StaticSource): Hono {
  const app = new Hono();
  app.use(
    "/docs/*",
    staticFiles(source, {
      rewriteRequestPath: (p) => p.replace(/^\/docs\/?/, "/"),
      onFound: (_path, c) => c.header("X-Found", "yes"),
    }),
  );
  return app;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "ct-static-"));
  const dir = join(root, "site");
  const flat = join(root, "embedded");
  await mkdir(join(dir, "start"), { recursive: true });
  await mkdir(flat);
  // Embedded files lose their served names, extension included.
  const files: Record<string, string> = {};
  const pages = { "index.html": "home", "start/index.html": "start", "start/a.svg": "<svg/>" };
  for (const [i, [path, body]] of Object.entries(pages).entries()) {
    await writeFile(join(dir, path), body);
    files[path] = join(flat, `f${i}`);
    await writeFile(files[path], body);
  }
  fromDir = site(dir);
  fromMap = site(files);
});

afterAll(() => rm(root, { recursive: true, force: true }));

describe("staticFiles", () => {
  for (const [path, status, body] of [
    ["/docs/", 200, "home"],
    ["/docs/index.html", 200, "home"],
    ["/docs/start", 200, "start"],
    ["/docs/start/", 200, "start"],
    ["/docs/start/a.svg", 200, "<svg/>"],
    ["/docs/nope.html", 404, null],
    ["/docs/..%2findex.html", 404, null],
    ["/docs/constructor", 404, null],
  ] as const) {
    test(`${path} → ${status}, from a directory and from a binary alike`, async () => {
      for (const app of [fromDir, fromMap]) {
        const res = await app.request(path);
        expect(res.status).toBe(status);
        if (body === null) continue;
        expect(await res.text()).toBe(body);
        expect(res.headers.get("x-found")).toBe("yes");
      }
      const types = await Promise.all(
        [fromDir, fromMap].map(async (a) => (await a.request(path)).headers.get("content-type")),
      );
      expect(types[1]).toBe(types[0] as string);
    });
  }
});
