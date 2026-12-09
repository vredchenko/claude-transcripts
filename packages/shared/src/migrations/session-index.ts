/**
 * `_design/session_index` — a per-session aggregate view (added by migration v2).
 *
 * A session is written as many append-only docs: `event` markers throughout, and a
 * single `summary` doc at SessionEnd. The list/detail reader needs **one row per
 * session** so it can surface sessions that have started but not yet ended
 * (`running`) or crashed before their summary landed (`incomplete`) — not just the
 * ended ones the `summary`-keyed views cover.
 *
 * The `aggregate` view maps every `event`/`summary` doc to a common-shaped value and
 * a custom reduce merges them per `session_id` (queried with `group=true`). The
 * emitted map value and the reduce output share one shape, so the reduce also works
 * on re-reduce. Ended sessions carry their full rollup in `summary`, so the reader
 * needs no second fetch for them.
 *
 * A second view, `event_times` (migration v9), maps the same docs to nothing but
 * their timestamp, keyed by `session_id`. Active (working) duration needs *every*
 * event's timestamp rather than the first and last, and reading them off `aggregate`
 * with `reduce=false` pulls the whole fat map value per event — fine for one session
 * on the detail page, far too much for a list of them. One string per row is what
 * makes the list able to ask for a page's worth at a time.
 *
 * `model`, `cwd` and `hostname` come from the session's earliest doc that has one
 * (migration v10): each travels with its timestamp (`modelAt` …), and a merge keeps the
 * smaller timestamp, ties going to the smaller value. CouchDB groups and re-reduces in
 * no fixed order, so keeping the "last value seen" was not stable between queries.
 *
 * The reduce output is bounded per session (a fixed-shape object + a small tools
 * map), but CouchDB's `reduce_limit` overflow guard can still reject
 * object-accumulating reduces. The webapi's boot (`ensure.ts`) sets
 * `query_server_config/reduce_limit = false` on the bundled instance for this reason.
 */
import type { DesignDoc } from "./designs";

const AGGREGATE_MAP = `function (doc) {
  if (!doc.session_id) return;
  // A \`chunk\` doc contributes transcript coverage ONLY — no timestamps, no counts —
  // so every other metric keeps the exact meaning it had before chunks were indexed.
  // \`chunkEntries\` counts turns the chunk view can actually serve (byte-range-only
  // chunks carry no \`entries[]\`), while \`chunkBytes\` tracks raw byte coverage.
  if (doc.type === "chunk") {
    emit(doc.session_id, {
      ended: 0, events: 0, prompts: 0, errors: 0, started: 0, tools: {},
      first: "", last: "", model: "", cwd: "", hostname: "",
      modelAt: "", cwdAt: "", hostnameAt: "", summary: null,
      chunkEntries: doc.entries ? doc.entries.length : 0,
      chunkBytes: doc.byte_end || 0,
      // The tokens this chunk adds (v12). Counted per chunk so the session's total is
      // known before its summary; \`tokenChunks\` lets the reader tell a complete sum
      // from one that is missing the chunks written before chunks carried tokens.
      chunks: 1,
      tokenChunks: doc.token_usage ? 1 : 0,
      chunkTokens: doc.token_usage ? {
        input: doc.token_usage.input || 0,
        output: doc.token_usage.output || 0,
        cacheCreation: doc.token_usage.cacheCreation || 0,
        cacheRead: doc.token_usage.cacheRead || 0,
        total: doc.token_usage.total || 0,
        messages: doc.token_usage.messages || 0
      } : null
    });
    return;
  }
  if (doc.type !== "event" && doc.type !== "summary") return;
  var isSummary = doc.type === "summary";
  var ts = doc.timestamp || "";
  // A placeholder like \`<synthetic>\` (older backfills stored one) is not a model.
  function real(m) { return typeof m === "string" && m && m.charAt(0) !== "<" ? m : ""; }
  // The model without its context suffix (\`[1m]\`), as \`baseModelId\` gives it: the
  // SessionStart payload carries the suffix and a transcript never does, so raw ids
  // would list one model twice (#296).
  function base(m) {
    m = real(m);
    if (m.charAt(m.length - 1) !== "]") return m;
    var open = m.lastIndexOf("[");
    return open >= 0 && m.indexOf("]", open) === m.length - 1 ? m.slice(0, open) : m;
  }
  var model = (doc.event === "SessionStart" || isSummary) ? real(doc.model) : "";
  var tools = {};
  if (doc.event === "PostToolUse" && doc.tool_name) tools[doc.tool_name] = 1;
  // Every model, cwd and added directory the session touched, each with when it first
  // appeared, so a mid-session \`/model\` or \`cd\` is not hidden behind the first one.
  var models = {}, cwds = {}, addedDirs = {};
  if (model) models[base(model)] = ts;
  // A summary lists the session's models in order; one no marker named (a session
  // recorded before #296) sorts after the markers' ones, in the summary's order.
  if (isSummary && doc.models) {
    for (var i = 0; i < doc.models.length; i++) {
      var listed = base(doc.models[i]);
      if (listed && !models[listed]) models[listed] = ts + "~" + ("00" + i).slice(-3);
    }
  }
  if (doc.event === "PostModelSwitch") {
    // A switch between \`opus\` and \`opus[1m]\` changes the context size, not the model.
    var from = base(doc.from_model), to = base(doc.to_model);
    if (from) models[from] = ts;
    if (to && to !== from) models[to] = ts + "~";
  }
  if (doc.cwd) cwds[doc.cwd] = ts;
  if (doc.event === "CwdChanged" && doc.new_cwd) cwds[doc.new_cwd] = ts + "~";
  if (doc.event === "DirectoryAdded" && doc.directory) addedDirs[doc.directory] = ts;
  emit(doc.session_id, {
    ended: isSummary ? 1 : 0,
    events: doc.type === "event" ? 1 : 0,
    prompts: doc.event === "UserPromptSubmit" ? 1 : 0,
    errors: doc.event === "PostToolUseFailure" ? 1 : 0,
    started: doc.event === "SessionStart" ? 1 : 0,
    tools: tools,
    models: models,
    cwds: cwds,
    addedDirs: addedDirs,
    first: ts,
    last: ts,
    model: model,
    cwd: doc.cwd || "",
    hostname: doc.hostname || "",
    modelAt: model ? ts : "",
    cwdAt: doc.cwd ? ts : "",
    hostnameAt: doc.hostname ? ts : "",
    summary: isSummary ? {
      event_count: doc.event_count || 0,
      prompt_count: doc.prompt_count || 0,
      error_count: doc.error_count || 0,
      tool_counts: doc.tool_counts || {},
      end_reason: doc.end_reason || "",
      transcript_bytes: doc.transcript_bytes || 0,
      token_usage: doc.token_usage || null,
      timestamp: doc.timestamp || "",
      source: doc.source || ""
    } : null,
    chunkEntries: 0,
    chunkBytes: 0,
    chunks: 0,
    tokenChunks: 0,
    chunkTokens: null
  });
}`;

const AGGREGATE_REDUCE = `function (keys, values, rereduce) {
  var acc = { ended:0, events:0, prompts:0, errors:0, started:0, tools:{}, models:{}, cwds:{}, addedDirs:{}, first:"", last:"", model:"", cwd:"", hostname:"", modelAt:"", cwdAt:"", hostnameAt:"", summary:null, chunkEntries:0, chunkBytes:0, chunks:0, tokenChunks:0, chunkTokens:null };
  var tokenFields = ["input", "output", "cacheCreation", "cacheRead", "total", "messages"];
  // Keep the earliest-stamped value; an unstamped one sorts last, ties go to the smaller value.
  function earliest(v, f) {
    var val = v[f];
    if (!val) return;
    var at = v[f + "At"] || "", a = at || "\\uffff", b = acc[f + "At"] || "\\uffff";
    if (acc[f] === "" || a < b || (a === b && val < acc[f])) { acc[f] = val; acc[f + "At"] = at; }
  }
  // Merge a value → first-seen-timestamp map, keeping the earliest stamp per value.
  function firstSeen(f, m) {
    for (var k in m) {
      if (m.hasOwnProperty(k) && (!acc[f].hasOwnProperty(k) || m[k] < acc[f][k])) acc[f][k] = m[k];
    }
  }
  for (var i = 0; i < values.length; i++) {
    var v = values[i];
    if (!v) continue;
    acc.chunkEntries += v.chunkEntries || 0;
    if ((v.chunkBytes || 0) > acc.chunkBytes) acc.chunkBytes = v.chunkBytes;
    acc.chunks += v.chunks || 0;
    acc.tokenChunks += v.tokenChunks || 0;
    if (v.chunkTokens) {
      if (!acc.chunkTokens) acc.chunkTokens = { input:0, output:0, cacheCreation:0, cacheRead:0, total:0, messages:0 };
      for (var f = 0; f < tokenFields.length; f++) acc.chunkTokens[tokenFields[f]] += v.chunkTokens[tokenFields[f]] || 0;
    }
    acc.ended += v.ended || 0;
    acc.events += v.events || 0;
    acc.prompts += v.prompts || 0;
    acc.errors += v.errors || 0;
    acc.started += v.started || 0;
    if (v.last && v.last > acc.last) acc.last = v.last;
    if (v.first && (acc.first === "" || v.first < acc.first)) acc.first = v.first;
    earliest(v, "model");
    earliest(v, "cwd");
    earliest(v, "hostname");
    // A session has one \`summary:<id>\` doc, so there is only ever one to keep.
    if (v.summary) acc.summary = v.summary;
    firstSeen("models", v.models || {});
    firstSeen("cwds", v.cwds || {});
    firstSeen("addedDirs", v.addedDirs || {});
    var t = v.tools || {};
    for (var k in t) { if (t.hasOwnProperty(k)) acc.tools[k] = (acc.tools[k] || 0) + t[k]; }
  }
  var names = Object.keys(acc.tools).sort(), tools = {};
  for (var j = 0; j < names.length; j++) tools[names[j]] = acc.tools[names[j]];
  acc.tools = tools;
  // Key order is part of the value CouchDB compares between groupings; fix it.
  var maps = ["models", "cwds", "addedDirs"];
  for (var m = 0; m < maps.length; m++) {
    var keys = Object.keys(acc[maps[m]]).sort(), sorted = {};
    for (var q = 0; q < keys.length; q++) sorted[keys[q]] = acc[maps[m]][keys[q]];
    acc[maps[m]] = sorted;
  }
  return acc;
}`;

/**
 * Every event/summary timestamp for a session, one row per doc, keyed by session id.
 *
 * Map-only and deliberately thin: the value is the timestamp string and nothing else,
 * so a caller can pull the timestamps for fifty sessions in one query. `chunk` docs are
 * skipped — they carry the transcript, not the session's activity, and a chunk flush
 * says nothing about when the work happened.
 */
const EVENT_TIMES_MAP = `function (doc) {
  if (!doc.session_id || !doc.timestamp) return;
  if (doc.type !== "event" && doc.type !== "summary") return;
  emit(doc.session_id, doc.timestamp);
}`;

export const SESSION_INDEX_DESIGN: DesignDoc = {
  _id: "_design/session_index",
  language: "javascript",
  views: {
    aggregate: { map: AGGREGATE_MAP, reduce: AGGREGATE_REDUCE },
    event_times: { map: EVENT_TIMES_MAP },
  },
};

/** The shape of one `aggregate` reduce row's value (mirrors the view above). */
export interface SessionAggregate {
  ended: number;
  events: number;
  prompts: number;
  errors: number;
  started: number;
  tools: Record<string, number>;
  /**
   * Every model / cwd / added directory the session used, mapped to when it first
   * appeared (v11). A `PostModelSwitch` or `CwdChanged` target is stamped just after its
   * event's time (`ts~`), so it sorts after the value it replaced. `sessionValuesInOrder`
   * turns a map into the ordered list. Absent on rows from a pre-v11 view.
   */
  models?: Record<string, string>;
  cwds?: Record<string, string>;
  addedDirs?: Record<string, string>;
  first: string;
  last: string;
  model: string;
  cwd: string;
  hostname: string;
  /** Timestamp of the doc each of `model` / `cwd` / `hostname` was taken from (v10). */
  modelAt?: string;
  cwdAt?: string;
  hostnameAt?: string;
  summary: {
    event_count: number;
    prompt_count: number;
    error_count: number;
    tool_counts: Record<string, number>;
    end_reason: string;
    transcript_bytes: number;
    token_usage: unknown;
    timestamp: string;
    /** Provenance of the ended session: "live" (hook) | "backfill" | "doctor" | … */
    source: string;
  } | null;
  /**
   * Turns available from `chunks/entries_by_session` (full-content chunks only) — the
   * reader uses this to report `hasTranscript` for a session whose `summary` doc
   * hasn't landed yet, so a live or crashed session still exposes its transcript.
   */
  chunkEntries: number;
  /** Highest `byte_end` across the session's chunks — how far chunk coverage reaches. */
  chunkBytes: number;
  /** How many chunk docs the session has, and how many of them carry `token_usage` (v12). */
  chunks?: number;
  tokenChunks?: number;
  /** The sum of the chunks' `token_usage`, or null when none carries one (v12). */
  chunkTokens?: {
    input: number;
    output: number;
    cacheCreation: number;
    cacheRead: number;
    total: number;
    messages: number;
  } | null;
}

/**
 * The session's token usage as its chunks add it up, or undefined unless every chunk
 * carries a count: a sum that skipped the chunks written before chunks counted tokens
 * would read as a real, smaller total.
 */
export function chunkTokenUsage(
  agg: SessionAggregate,
): SessionAggregate["chunkTokens"] | undefined {
  const chunks = agg.chunks ?? 0;
  if (chunks === 0 || agg.tokenChunks !== chunks || !agg.chunkTokens) return undefined;
  return agg.chunkTokens;
}

/** A first-seen map (`SessionAggregate.models` …) as a list, earliest first. */
export function sessionValuesInOrder(seen: Record<string, string> | undefined): string[] {
  return Object.entries(seen ?? {})
    .sort(([a, at], [b, bt]) => (at < bt ? -1 : at > bt ? 1 : a < b ? -1 : a > b ? 1 : 0))
    .map(([value]) => value);
}
