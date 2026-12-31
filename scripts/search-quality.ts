#!/usr/bin/env bun
/**
 * Would search by meaning help on *your* history? (ADR 0041 is conditional on it.)
 *
 *   bun run scripts/search-quality.ts --queries queries.txt [--webapi http://127.0.0.1:7650]
 *
 * Reads the conversation turns of an instance, embeds them in memory, and answers each of
 * your queries three ways: keywords (what the instance does today), meaning, and the two
 * merged. Then it asks whether each result is what you were after, without saying which
 * way found it, and reports how often each way had one first and in its top five.
 *
 * The query file is yours, one query a line. Write what you'd type when you remember a
 * session but not its words. Start a line with `exact:` for a lookup of exact words, which
 * merging must not make worse. `#` starts a comment.
 *
 * It only ever sends GET requests to the instance. The model comes from Hugging Face the
 * first time (31 MB, checksummed); nothing of yours goes there, or anywhere else. Your
 * verdicts are saved beside the query file, so a second run asks only what's new. Queries
 * and verdicts are about private history: keep them out of the repo.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { stripHighlightMarks } from "../packages/shared/src/index";
import { fuseRankings, wantsExactWords } from "../packages/webapi/src/search/fusion";
import { passagesOf } from "../packages/webapi/src/search/passages";
import { StaticEmbedding, similarity } from "../packages/webapi/src/search/static-embedding";

const MODEL = {
  base: "https://huggingface.co/minishlab/blink-8M/resolve/ba7762055430a762ddaa820f27ce1595a8832783",
  files: {
    "tokenizer.json": "37cd76732f3877bd1863b9dbc209984ebd70f8361e4e322f8d06426848e0ced1",
    "model.safetensors": "9fb42e7cbc2991e70d8b0e617d5cd51a6f8acbef733a1c7ef86b458917ea870c",
  },
};
/** Results considered per method when merging, and shown per method when judging. */
const DEPTH = 50;
const SHOWN = 5;
const PAGE = 1000;

const { values: args } = parseArgs({
  options: {
    queries: { type: "string" },
    webapi: { type: "string", default: process.env.CT_WEBAPI_URL ?? "http://127.0.0.1:7650" },
    "model-dir": {
      type: "string",
      default: join(
        process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
        "claude-transcripts/blink-8M",
      ),
    },
  },
});
if (!args.queries) {
  console.error("search-quality: --queries <file> is required (one query a line)");
  process.exit(2);
}
const webapi = args.webapi.replace(/\/+$/, "");

interface Turn {
  id: string;
  sessionId: string;
  role: string;
  timestamp: string;
  cwd?: string;
  text: string;
}
const turnId = (t: { sessionId: string; role: string; timestamp?: string }) =>
  `${t.sessionId} ${t.role} ${t.timestamp ?? ""}`;

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${webapi}${path}`);
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

async function loadModel(dir: string): Promise<StaticEmbedding> {
  mkdirSync(dir, { recursive: true });
  const read = async (name: keyof typeof MODEL.files): Promise<Uint8Array> => {
    const path = join(dir, name);
    if (!existsSync(path)) {
      console.log(`fetching ${name}…`);
      const res = await fetch(`${MODEL.base}/${name}`);
      if (!res.ok) throw new Error(`${name}: ${res.status} from Hugging Face`);
      writeFileSync(path, new Uint8Array(await res.arrayBuffer()));
    }
    const bytes = readFileSync(path);
    if (createHash("sha256").update(bytes).digest("hex") !== MODEL.files[name]) {
      throw new Error(`${path} isn't the expected file. Delete it and run again.`);
    }
    return bytes;
  };
  const tokenizer = new TextDecoder().decode(await read("tokenizer.json"));
  return StaticEmbedding.load(tokenizer, await read("model.safetensors"));
}

async function loadTurns(): Promise<Turn[]> {
  const turns: Turn[] = [];
  for (const role of ["user", "assistant"]) {
    for (let skip = 0; ; skip += PAGE) {
      const page = await get<{ turns: Omit<Turn, "id">[]; hasMore: boolean }>(
        `/api/turns?role=${role}&limit=${PAGE}&skip=${skip}`,
      );
      for (const t of page.turns) turns.push({ ...t, id: turnId(t) });
      if (!page.hasMore) break;
    }
  }
  return turns;
}

// ── Load ──────────────────────────────────────────────────────────────────────
const queries = readFileSync(args.queries, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const exact = /^exact:/i.test(line);
    return { text: exact ? line.slice(6).trim() : line, exact };
  });

const model = await loadModel(args["model-dir"]);
const turns = await loadTurns();
const started = performance.now();
const passages = turns.flatMap((turn) =>
  passagesOf(turn).map((text) => ({ turn: turn.id, vector: model.embed(text), text })),
);
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(`${turns.length} turns, ${passages.length} passages embedded in ${seconds} s`);
if (!passages.length) {
  console.error("search-quality: this instance has no conversation turns to search");
  process.exit(1);
}

// ── Search ────────────────────────────────────────────────────────────────────
/** What to show for a turn: the passage that matched, or the keyword snippet. */
const preview = new Map<string, string>();

function byMeaning(query: string): string[] {
  const q = model.embed(query);
  const best = new Map<string, { score: number; text: string }>();
  for (const p of passages) {
    const score = similarity(q, p.vector);
    if (score > (best.get(p.turn)?.score ?? 0)) best.set(p.turn, { score, text: p.text });
  }
  const ranked = [...best].sort((a, b) => b[1].score - a[1].score).slice(0, DEPTH);
  for (const [id, { text }] of ranked) if (!preview.has(id)) preview.set(id, text);
  return ranked.map(([id]) => id);
}

async function byKeyword(query: string): Promise<string[]> {
  const res = await get<{
    enabled: boolean;
    turns: { sessionId: string; role: string; timestamp?: string; snippet: string }[];
  }>(`/api/search?limit=${DEPTH}&q=${encodeURIComponent(query)}`);
  if (!res.enabled) throw new Error("keyword search is off on this instance; nothing to compare");
  // Without Meilisearch's cropping marks, which would give away how it was found.
  for (const t of res.turns) {
    preview.set(turnId(t), stripHighlightMarks(t.snippet).replace(/^…|…$/g, ""));
  }
  return res.turns.map(turnId);
}

const METHODS = ["keyword", "meaning", "merged"] as const;
type Method = (typeof METHODS)[number];

const results: { query: (typeof queries)[number]; ranked: Record<Method, string[]> }[] = [];
for (const query of queries) {
  const keyword = await byKeyword(query.text);
  const meaning = byMeaning(query.text);
  const merged = wantsExactWords(query.text) ? keyword : fuseRankings(keyword, meaning);
  results.push({ query, ranked: { keyword, meaning, merged } });
}

// ── Judge ─────────────────────────────────────────────────────────────────────
const verdictFile = `${args.queries}.verdicts.json`;
/** query → turn → was it what the query was after? */
const verdicts: Record<string, Record<string, boolean>> = existsSync(verdictFile)
  ? JSON.parse(readFileSync(verdictFile, "utf8"))
  : {};

const terminal = createInterface({ input: process.stdin, output: process.stdout });
const lines = terminal[Symbol.asyncIterator]();
let stopped = false;

async function judge(query: string, id: string): Promise<boolean> {
  verdicts[query] ??= {};
  const known = verdicts[query];
  if (known[id] !== undefined) return known[id];
  if (stopped) return false;
  const [session = "", role, timestamp] = id.split(" ");
  console.log(`\n  ${timestamp?.slice(0, 16)}  ${role}  session ${session.slice(0, 8)}`);
  console.log(`  ${(preview.get(id) ?? "").replace(/\s+/g, " ").slice(0, 500)}`);
  process.stdout.write("  what you were after? [y/N, q to stop] ");
  const { value, done } = await lines.next();
  if (done || /^q/i.test(value)) {
    stopped = true;
    return false;
  }
  known[id] = /^y/i.test(value);
  writeFileSync(verdictFile, JSON.stringify(verdicts, null, 2));
  return known[id];
}

/** Position of each method's first good result, Infinity when none is in the top five. */
const scored: { exact: boolean; query: string; at: Record<Method, number> }[] = [];
for (const { query, ranked } of results) {
  if (stopped) break;
  if (!verdicts[query.text]) console.log(`\n── ${query.text}`);
  const at = { keyword: Infinity, meaning: Infinity, merged: Infinity };
  for (let i = 0; i < SHOWN; i++) {
    // Shuffled, so the order gives nothing away. A method that has its answer is done,
    // which is what keeps this to a handful of questions a query.
    const open = METHODS.filter((m) => at[m] === Infinity && ranked[m][i] !== undefined);
    for (const id of new Set(open.map((m) => ranked[m][i]!).sort(() => Math.random() - 0.5))) {
      if (!(await judge(query.text, id))) continue;
      for (const m of open) if (ranked[m][i] === id) at[m] = i + 1;
    }
  }
  if (!stopped) scored.push({ exact: query.exact, query: query.text, at });
}
terminal.close();

// ── Report ────────────────────────────────────────────────────────────────────
for (const exact of [false, true]) {
  const set = scored.filter((s) => s.exact === exact);
  if (!set.length) continue;
  console.log(`\n${exact ? "Exact lookups" : "Remembered, not quoted"} (${set.length})`);
  for (const m of METHODS) {
    const within = (n: number) => String(set.filter((s) => s.at[m] <= n).length).padStart(3);
    console.log(`  ${m.padEnd(8)} first ${within(1)}   top five ${within(SHOWN)}`);
  }
  const changed = set.filter((s) => s.at.merged !== s.at.keyword);
  const show = (n: number) => (n === Infinity ? "none" : `#${n}`);
  for (const s of changed) {
    const better = s.at.merged < s.at.keyword ? "better" : "WORSE ";
    console.log(`    ${better} ${show(s.at.keyword)} to ${show(s.at.merged)}  ${s.query}`);
  }
}
if (stopped) console.log("\nStopped early: only the queries judged in full are counted.");
