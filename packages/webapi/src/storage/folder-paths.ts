/**
 * The layout of a history folder (ADR 0040):
 *
 *   sessions/<session-id>/docs.ndjson             event, chunk and summary docs, appended
 *   sessions/<session-id>/transcript.jsonl        the byte-exact transcript
 *   sessions/<session-id>/git/<captured-at>.json  git snapshots
 *   index.db                                      derived; rebuilt when missing
 *
 * It holds a person's conversations in plain text, so everything in it is owner-only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

export const DOCS_FILE = "docs.ndjson";
export const INDEX_FILE = "index.db";

/**
 * A file name for an id that arrived over HTTP. Claude Code's ids pass through as they
 * are. Anything that could climb out of the folder, hide, or be refused by the file
 * system is percent-encoded, so no id reaches a path it didn't name.
 */
export function fileName(id: string): string {
  if (id === "") return "%";
  return id
    .replace(/[^A-Za-z0-9._:-]/gu, (ch) =>
      [...new TextEncoder().encode(ch)]
        .map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`)
        .join(""),
    )
    .replace(/^\./, "%2E");
}

export const sessionsDir = (root: string): string => join(root, "sessions");

export const sessionDir = (root: string, id: string): string =>
  join(sessionsDir(root), fileName(id));

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: DIR_MODE });
}
