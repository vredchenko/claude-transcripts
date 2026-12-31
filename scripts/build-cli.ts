#!/usr/bin/env bun
/**
 * Compile the CLI to a standalone binary with the web UI and docs inside, so
 * `claude-transcripts serve` needs nothing else on disk (ADR 0040).
 *
 *   bun run scripts/build-cli.ts --outfile <path> [--target bun-linux-x64]
 *                                [--webui packages/webui/dist] [--docs build/docs]
 *
 * Build both sites first (`bun run build`, `bun run build:docs`). A missing one is an
 * error rather than a quietly smaller binary.
 *
 * `packages/cli/src/lib/embedded-site.ts` is empty in the tree; the plugin below swaps in
 * a module importing every built file with `type: "file"`, which is how Bun embeds a file
 * and hands back a path to read it from.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = join(import.meta.dir, "..");

const { values } = parseArgs({
  options: {
    outfile: { type: "string" },
    target: { type: "string" },
    webui: { type: "string", default: join(ROOT, "packages/webui/dist") },
    docs: { type: "string", default: join(ROOT, "build/docs") },
  },
});
if (!values.outfile) {
  console.error("build-cli: --outfile is required");
  process.exit(2);
}

/** Every file under a built site, sorted so the same input compiles to the same module. */
function siteFiles(name: string, dir: string): string[] {
  if (!existsSync(join(dir, "index.html"))) {
    console.error(`build-cli: no built ${name} at ${dir}`);
    process.exit(1);
  }
  return [...new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true })].sort();
}

/** `export const NAME = { "<served path>": <embedded path>, … }`, plus the imports. */
function siteModule(sites: { name: string; dir: string; files: string[] }[]): string {
  const imports: string[] = [];
  const exports = sites.map(({ name, dir, files }) => {
    const entries = files.map((file) => {
      const id = `f${imports.length}`;
      imports.push(`import ${id} from ${JSON.stringify(join(dir, file))} with { type: "file" };`);
      return `  ${JSON.stringify(file)}: ${id},`;
    });
    return `export const ${name} = {\n${entries.join("\n")}\n};`;
  });
  return [...imports, ...exports].join("\n");
}

const webui = resolve(values.webui);
const docs = resolve(values.docs);
const contents = siteModule([
  { name: "EMBEDDED_WEBUI", dir: webui, files: siteFiles("web UI", webui) },
  { name: "EMBEDDED_DOCS", dir: docs, files: siteFiles("docs", docs) },
]);

let embedded = false;
const result = await Bun.build({
  entrypoints: [join(ROOT, "packages/cli/src/cli.tsx")],
  // Keeps Ink out of the entry chunk; without it piped stdout is truncated (#146). It
  // also keeps the webapi out of every command that isn't `serve`.
  splitting: true,
  compile: {
    outfile: resolve(values.outfile),
    ...(values.target ? { target: values.target as Bun.Build.CompileTarget } : {}),
  },
  plugins: [
    {
      name: "embedded-site",
      setup(build) {
        build.onLoad({ filter: /[\\/]cli[\\/]src[\\/]lib[\\/]embedded-site\.ts$/ }, () => {
          embedded = true;
          return { contents, loader: "js" };
        });
      },
    },
  ],
});
if (!result.success || !embedded) {
  for (const log of result.logs) console.error(log);
  console.error("build-cli: failed");
  process.exit(1);
}
console.log(`build-cli: ${values.outfile}${values.target ? ` (${values.target})` : ""}`);
