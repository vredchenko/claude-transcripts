/**
 * A component started from the repo root reads the repo-root `.env`.
 *
 * `bun run dev:webapi` is `bun --filter @claude-transcripts/webapi dev`, which runs the
 * package's script with the package as its working directory. Bun looks for `.env` in
 * the working directory only, and does not hand the root's `.env` down to a script it
 * runs. So a script that just says `bun run src/index.ts` starts with none of it: the
 * webapi comes up without CouchDB credentials, an authenticated CouchDB answers 401
 * to everything, and nothing in the output points at a file that was never read.
 *
 * Every script a root `bun --filter <package> <script>` reaches must therefore name the
 * file itself. (The webui does the equivalent in `vite.config.ts`, so `vite` is exempt.)
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const ENV_FLAG = "--env-file=../../.env";

type Manifest = { name?: string; scripts?: Record<string, string> };
const manifest = (dir: string) =>
  JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;

/** Workspace package name → its directory. */
const packages = new Map(
  readdirSync(join(ROOT, "packages"))
    .map((d) => join(ROOT, "packages", d))
    .filter((dir) => existsSync(join(dir, "package.json")))
    .map((dir) => [manifest(dir).name ?? "", dir] as const),
);

/** Root scripts that only forward to one package's script. */
const forwarded = Object.entries(manifest(ROOT).scripts ?? {}).flatMap(([root, cmd]) => {
  const m = /^bun --filter (\S+) (\S+)$/.exec(cmd);
  const dir = m && packages.get(m[1] as string);
  if (!m || !dir) return [];
  const script = manifest(dir).scripts?.[m[2] as string] ?? "";
  return [{ root, dir, script }];
});

/** Those that start a Bun entry point, as opposed to a tool with its own env loading. */
const bunEntries = forwarded.filter((f) => f.script.startsWith("bun run "));

describe("scripts started from the repo root", () => {
  test("the check sees the webapi's dev script", () => {
    expect(bunEntries.map((f) => f.root)).toContain("dev:webapi");
  });

  for (const { root, dir, script } of bunEntries) {
    test(`\`bun run ${root}\` loads the repo-root .env`, () => {
      expect(script).toContain(ENV_FLAG);
      // The relative path has to land on the repo root from this package.
      expect(existsSync(join(dir, "..", "..", ".env.template"))).toBe(true);
    });
  }
});
