import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderBlobStore } from "./folder-blob-store";

let root: string;
let blob: FolderBlobStore;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ct-blob-"));
  blob = new FolderBlobStore(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = async (key: string) => new Response(await blob.get("b", key)).text();

test("keeps transcripts and git snapshots beside each other, replacing whole files", async () => {
  await blob.put("b", "s1/transcript.jsonl", "a longer first version\n");
  await blob.put("b", "s1/transcript.jsonl", "second\n");
  await blob.put("b", "s1/git/2026-01-01T000000.000Z.json", "{}");
  expect(await read("s1/transcript.jsonl")).toBe("second\n");
  expect(readdirSync(join(root, "sessions", "s1")).sort()).toEqual(["git", "transcript.jsonl"]);
  expect(await blob.stat("b", "s1/transcript.jsonl")).toMatchObject({
    size: 7,
    contentType: "application/x-ndjson",
  });
  expect(statSync(join(root, "sessions", "s1", "transcript.jsonl")).mode & 0o777).toBe(0o600);
});

test("removing is final, and removing nothing is fine", async () => {
  await blob.put("b", "s1/transcript.jsonl", "x");
  await blob.remove("b", "s1/transcript.jsonl");
  await blob.remove("b", "s1/transcript.jsonl");
  expect(await blob.stat("b", "s1/transcript.jsonl")).toBeNull();
});

test("only transcript and snapshot keys exist", async () => {
  await blob.put("b", "s1/transcript.jsonl", "x");
  for (const key of ["s1/docs.ndjson", "../index.db", "s1/../../index.db", "s1", "", "s1/git/x"]) {
    expect(await blob.stat("b", key)).toBeNull();
    expect(blob.put("b", key, "x")).rejects.toThrow();
  }
});
