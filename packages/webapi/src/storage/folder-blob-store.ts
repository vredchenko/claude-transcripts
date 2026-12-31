/**
 * Transcripts and git snapshots as files, beside the docs of the session they belong to.
 * Keys are the S3 ones (`<id>/transcript.jsonl`, `<id>/git/<captured-at>.json`); a key of
 * any other shape doesn't exist here. The bucket is ignored: there is one folder.
 */
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { BlobStat, BlobStore } from "./blob-store";
import { ensureDir, FILE_MODE, fileName, sessionDir } from "./folder-paths";

export class FolderBlobStore implements BlobStore {
  constructor(private readonly root: string) {}

  private path(key: string): string | null {
    const [id, ...rest] = key.split("/");
    if (!id) return null;
    const dir = sessionDir(this.root, id);
    if (rest.length === 1 && rest[0] === "transcript.jsonl") return join(dir, "transcript.jsonl");
    if (rest.length === 2 && rest[0] === "git" && rest[1]?.endsWith(".json")) {
      return join(dir, "git", fileName(rest[1]));
    }
    return null;
  }

  async get(_bucket: string, key: string): Promise<ReadableStream<Uint8Array>> {
    const path = this.path(key);
    if (!path) throw new Error(`Not found: ${key}`);
    return Bun.file(path).stream();
  }

  async stat(_bucket: string, key: string): Promise<BlobStat | null> {
    const path = this.path(key);
    if (!path) return null;
    const file = Bun.file(path);
    if (!(await file.exists())) return null;
    return {
      size: file.size,
      contentType: path.endsWith(".jsonl") ? "application/x-ndjson" : "application/json",
      etag: `"${file.size.toString(16)}-${Math.floor(file.lastModified).toString(16)}"`,
    };
  }

  async put(_bucket: string, key: string, body: Uint8Array | string): Promise<void> {
    const path = this.path(key);
    if (!path) throw new Error(`Can't store ${key}: not a transcript or git snapshot key`);
    ensureDir(dirname(path));
    // Beside the target, then renamed over it: a crash leaves the old file or the new
    // one, never half of either.
    const partial = `${path}.${process.pid}.partial`;
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    try {
      const fd = openSync(partial, "w", FILE_MODE);
      try {
        writeAll(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(partial, path);
    } catch (err) {
      rmSync(partial, { force: true });
      throw err;
    }
  }

  async remove(_bucket: string, key: string): Promise<void> {
    const path = this.path(key);
    if (path) rmSync(path, { force: true });
  }
}

/** `writeSync` may write less than it was given; keep going until it is all there. */
export function writeAll(fd: number, bytes: Uint8Array): void {
  for (let done = 0; done < bytes.length; ) done += writeSync(fd, bytes, done);
}
