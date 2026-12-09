/**
 * The library draws; it never fetches, routes or reaches into the app. That keeps every
 * component renderable in Storybook from props alone, and keeps the dependency pointing
 * one way: the webui imports the library, never the reverse.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = import.meta.dir;

/** Imports a library module may not have. */
const FORBIDDEN = [
  /from "@tanstack\//, // routing and data fetching belong to the app
  /from "@claude-transcripts\/webui/,
  /from "(\.\.\/)+webui\//,
  /\/api\/generated"/, // the generated client: the library takes plain props
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("the UI library imports nothing from the app, its router or its data layer", () => {
  const offenders = sources(SRC).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, i) =>
        FORBIDDEN.some((re) => re.test(line))
          ? [`${relative(SRC, file)}:${i + 1}: ${line.trim()}`]
          : [],
      ),
  );
  expect(offenders).toEqual([]);
});
