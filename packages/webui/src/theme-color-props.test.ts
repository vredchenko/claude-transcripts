/**
 * A `color` prop that names a theme path — `color="text.secondary"` — is not a thing
 * since MUI 9, which stopped treating `color` as a system prop. It still typechecks,
 * because `Typography`'s `color` accepts any string, and it throws nothing at runtime:
 * the text simply renders in the inherited colour. Neither `tsc` nor the browser suite
 * notices, so this does.
 *
 * Use the names `Typography` does resolve (`textSecondary`, `textDisabled`, `primary`,
 * `error`, …), or put the theme path in `sx`, where it is still looked up.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = import.meta.dir;

/** A JSX `color` attribute whose value is a dotted theme path. `sx` uses `color:`. */
const THEME_PATH_COLOR_PROP = /\bcolor="[\w-]+\.[\w.-]+"/;

function components(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return components(path);
    return entry.name.endsWith(".tsx") ? [path] : [];
  });
}

test("no component passes a theme path as a color prop", () => {
  const offenders = components(SRC).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, i) =>
        THEME_PATH_COLOR_PROP.test(line) ? [`${relative(SRC, file)}:${i + 1}: ${line.trim()}`] : [],
      ),
  );
  expect(offenders).toEqual([]);
});
