/**
 * `s` without its trailing slashes, in one linear pass.
 *
 * Not `s.replace(/\/+$/, "")`: a regex engine tries that pattern from every slash, so a
 * long run of slashes that isn't at the end ("////…x") costs quadratic time. That's
 * polynomial ReDoS on anything a user or environment supplies, such as a URL or a cwd.
 */
export function stripTrailingSlashes(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47 /* "/" */) end--;
  return end === s.length ? s : s.slice(0, end);
}

/**
 * Is `path` the directory `root` or somewhere below it? A path-segment test, not a
 * string prefix: `/src/api-v2` is not under `/src/api`. Trailing slashes are ignored on
 * both sides, and either separator counts, so a Windows cwd matches its own tree. An
 * empty `root` contains nothing (it would otherwise contain every relative path).
 */
export function isUnderDir(path: string, root: string): boolean {
  const p = stripTrailingSlashes(path);
  const r = stripTrailingSlashes(root);
  if (!r) return false;
  if (p === r) return true;
  if (!p.startsWith(r)) return false;
  const next = p.charAt(r.length);
  return next === "/" || next === "\\";
}
