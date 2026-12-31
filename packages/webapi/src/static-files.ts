/**
 * Serve a built static site (webui, docs, downloads) from wherever it lives: a directory,
 * as in the container image, or files embedded in the CLI binary, where there is no
 * directory to list and the embedded names are not the served ones.
 */
import { serveStatic } from "@hono/bun";
import type { Context, MiddlewareHandler } from "hono";
import { serveStatic as serveFrom } from "hono/serve-static";

/** A directory, or served path → embedded file. */
export type StaticSource = string | Record<string, string>;

export interface StaticOptions {
  rewriteRequestPath: (path: string) => string;
  onFound: (path: string, c: Context) => void;
}

export function staticFiles(source: StaticSource, options: StaticOptions): MiddlewareHandler {
  if (typeof source === "string") return serveStatic({ ...options, root: source });
  const files = new Map(Object.entries(source));
  const dirs = new Set([""]);
  for (const path of files.keys()) {
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) {
      dirs.add(path.slice(0, at));
    }
  }
  return serveFrom({
    ...options,
    // Paths come out as the map's keys: relative, no leading or trailing slash.
    join: (...parts) => parts.join("/").replace(/^[./]+|\/+$/g, ""),
    isDir: (path) => dirs.has(path),
    getContent: async (path) => {
      const file = files.get(path);
      return file ? Bun.file(file) : null;
    },
  });
}
