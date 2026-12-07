/**
 * End-to-end suite (testing.md, the Tier-1 → Tier-2 gate).
 *
 * Fakes Claude Code sessions and drives the whole write → store → read path through
 * the real webapi gateway (ingest endpoints → CouchDB + S3; then the reader
 * endpoints), asserting each session reads back correctly. Scenarios cover a
 * baseline session, a large session that spans multiple transcript chunks, and one
 * with subagent (sidechain) sub-transcript entries.
 *
 * Requires the bundled stack + webapi to be up. It **self-skips** (never fails)
 * when the webapi is unreachable, so it's safe anywhere; CI runs it against the dev
 * stack. Point it elsewhere with `CT_WEBAPI_URL`.
 *
 * **It cleans up after itself.** Every session it creates is deleted in `afterAll`,
 * blob included — otherwise a run against a real instance leaves synthetic sessions in
 * real history and in the search index, and the only way out is deleting docs by hand.
 * That was the reason to think twice before pointing this at anything you cared about,
 * which is a bad property for the suite that's meant to tell you the thing works.
 * `CT_KEEP_FIXTURES=1` keeps them, for when a failure needs inspecting.
 *
 *   bun run stack:up && bun run dev:webapi   # in one shell
 *   bun run test:e2e                          # in another
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { type SynthSession, synthSession } from "./synth";

const BASE = (process.env.CT_WEBAPI_URL ?? "http://127.0.0.1:7650").replace(/\/$/, "");

async function reachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

const UP = await reachable();
const it = UP ? test : test.skip;
if (!UP) {
  console.warn(
    `[e2e] webapi not reachable at ${BASE} — skipping HTTP checks. Start it with ` +
      "`bun run stack:up` + `bun run dev:webapi`, or set CT_WEBAPI_URL.",
  );
}

async function postJson(path: string, body: unknown): Promise<any> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`POST ${path} → ${res.status} ${await res.text()}`);
  return res.json();
}

async function getJson(path: string): Promise<any> {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`GET ${path} → ${res.status}`);
  return res.json();
}

/**
 * How long a written session may take to show up in the session list.
 *
 * The list is answered from an in-memory index that the webapi keeps current from
 * CouchDB's `_changes` feed, so a session appears in it shortly *after* its write
 * returns, not with it. Asserting on the list straight after an ingest races that
 * feed, and lost about one run in four. What is worth asserting is that it appears
 * promptly: far inside the index's 15-minute backstop reload, so a follower that has
 * stopped delivering still fails here rather than being papered over by the reload.
 */
const LISTED_WITHIN_MS = 10_000;
// Room for that wait on top of a test's own requests; Bun's default is 5 s per test.
setDefaultTimeout(LISTED_WITHIN_MS + 10_000);

/** Does the session list come to include this session within {@link LISTED_WITHIN_MS}? */
async function listed(sessionId: string): Promise<boolean> {
  const deadline = Date.now() + LISTED_WITHIN_MS;
  for (;;) {
    const list = await getJson("/api/sessions?limit=500");
    if (list.sessions.some((x: { sessionId: string }) => x.sessionId === sessionId)) return true;
    if (Date.now() >= deadline) return false;
    await Bun.sleep(100);
  }
}

/**
 * Sessions this run created, in creation order — everything `afterAll` must remove.
 * Recorded at ingest rather than declared up front so a scenario added later can't
 * forget to register its fixture.
 */
const created = new Set<string>();

/** Drive the write path exactly as the host-side CLI/hook would. */
async function ingest(s: SynthSession): Promise<void> {
  created.add(s.sessionId);
  await postJson("/api/ingest/summary", s.summaryDoc);
  await postJson("/api/ingest/events", { docs: s.eventDocs });
  await postJson("/api/ingest/chunks", { docs: s.chunkDocs });
  const res = await fetch(`${BASE}/api/ingest/${s.sessionId}/transcript`, {
    method: "PUT",
    headers: { "content-type": "application/x-ndjson" },
    body: s.transcript,
  });
  if (!res.ok) throw new Error(`PUT transcript → ${res.status}`);
}

/** Read the session back through the gateway and assert it matches the synth. */
async function assertRoundTrip(s: SynthSession): Promise<void> {
  const detail = await getJson(`/api/sessions/${s.sessionId}`);
  expect(detail.sessionId).toBe(s.sessionId);
  expect(detail.status).toBe("ended");
  expect(detail.eventCount).toBe(s.expected.eventCount);
  expect(detail.promptCount).toBe(s.expected.promptCount);
  expect(detail.errorCount).toBe(s.expected.errorCount);
  expect(detail.toolCounts).toEqual(s.expected.toolCounts);
  expect(detail.tokenUsage?.total).toBe(s.expected.tokenTotal);
  expect(detail.hasTranscript).toBe(true);
  expect(detail.transcriptSize).toBe(s.expected.transcriptBytes);

  const tr = await getJson(`/api/sessions/${s.sessionId}/transcript?limit=10000`);
  expect(tr.totalCount).toBe(s.expected.entryCount);
  expect(tr.entries.length).toBe(s.expected.entryCount);
  expect(tr.hasMore).toBe(false);
  // Content chunks cover the whole synth transcript, so they tie with the S3 blob on
  // byte coverage and win — the chunk docs are the default read path.
  expect(tr.source).toBe("chunks");
  expect(tr.byteCoverage).toBe(s.expected.transcriptBytes);
}

const run = Date.now();
const baseline = synthSession({ sessionId: `e2e-base-${run}` });
// 150 prompts → 300 transcript entries → spans >1 chunk (200 entries/chunk).
const large = synthSession({ sessionId: `e2e-large-${run}`, prompts: 150, tools: {}, errors: 0 });
// Subagent sub-transcript entries: counted in the transcript, not in the rollups.
const subagent = synthSession({
  sessionId: `e2e-subagent-${run}`,
  prompts: 2,
  tools: { Bash: 1 },
  errors: 0,
  sidechains: 3,
});
// Written WITHOUT a summary doc (crashed before SessionEnd) — its old synth
// timestamp makes it stale, so it should surface as `incomplete`.
const incomplete = synthSession({
  sessionId: `e2e-incomplete-${run}`,
  prompts: 1,
  tools: {},
  errors: 0,
});

/**
 * Remove every session this run created, blob included.
 *
 * Runs even when a test failed — a failing suite is exactly when you'd re-run against
 * the same store, and stale fixtures would then collide with the new run's assertions.
 * Set `CT_KEEP_FIXTURES=1` to leave them for inspection.
 *
 * Failures here are reported, not thrown: cleanup that turns a red test suite into a
 * differently-red one helps nobody, and the ids are printed so it can be finished by
 * hand.
 */
afterAll(async () => {
  if (!UP || created.size === 0) return;
  if (process.env.CT_KEEP_FIXTURES === "1") {
    console.warn(`[e2e] CT_KEEP_FIXTURES=1 — leaving ${created.size} session(s):`);
    for (const id of created) console.warn(`  ${id}`);
    return;
  }
  const stuck: string[] = [];
  for (const id of created) {
    try {
      // `blobs=true`: the transcript is the one thing a reset keeps by default, and a
      // fixture that leaves its blob behind hasn't cleaned up.
      const res = await fetch(`${BASE}/api/ingest/${encodeURIComponent(id)}?blobs=true`, {
        method: "DELETE",
      });
      if (!res.ok) stuck.push(id);
    } catch {
      stuck.push(id);
    }
  }
  if (stuck.length) {
    console.error(`[e2e] could not clean up ${stuck.length} session(s) — remove by hand:`);
    for (const id of stuck) console.error(`  claude-transcripts sessions ${id}`);
  }
});

describe("e2e: synthesized session round-trips", () => {
  it("baseline session", async () => {
    await ingest(baseline);
    await assertRoundTrip(baseline);
  });

  it("large session spanning multiple transcript chunks", async () => {
    await ingest(large);
    await assertRoundTrip(large);
  });

  it("session with subagent (sidechain) sub-transcript entries", async () => {
    await ingest(subagent);
    await assertRoundTrip(subagent);
    // sidechain entries inflate the transcript but not the main rollups
    expect(subagent.expected.entryCount).toBe(2 * 2 + 3);
    expect(subagent.expected.promptCount).toBe(2);
  });

  it("incomplete session (events + transcript, no summary) is surfaced", async () => {
    // Write the event markers + transcript, but deliberately NOT the summary doc.
    created.add(incomplete.sessionId); // ingested by hand here, so register it by hand
    await postJson("/api/ingest/events", { docs: incomplete.eventDocs });
    const res = await fetch(`${BASE}/api/ingest/${incomplete.sessionId}/transcript`, {
      method: "PUT",
      headers: { "content-type": "application/x-ndjson" },
      body: incomplete.transcript,
    });
    if (!res.ok) throw new Error(`PUT transcript → ${res.status}`);

    const detail = await getJson(`/api/sessions/${incomplete.sessionId}`);
    expect(detail.status).toBe("incomplete"); // stale synth timestamp → not "running"
    expect(detail.promptCount).toBe(incomplete.expected.promptCount);
    expect(detail.eventCount).toBe(incomplete.expected.eventCount);

    expect(await listed(incomplete.sessionId)).toBe(true);

    // No chunk docs were written, so the chunk view can serve nothing — the reader
    // must fall back to the S3 blob, and the detail must still report a transcript
    // (its stat finds the blob even though the index knows of no chunks).
    expect(detail.hasTranscript).toBe(true);
    const tr = await getJson(`/api/sessions/${incomplete.sessionId}/transcript?limit=10000`);
    expect(tr.source).toBe("s3");
    expect(tr.totalCount).toBe(incomplete.expected.entryCount);
    expect(tr.entries.length).toBe(incomplete.expected.entryCount);
    expect(tr.byteCoverage).toBe(incomplete.expected.transcriptBytes);
  });

  it("summary re-ingest is idempotent", async () => {
    const again = await postJson("/api/ingest/summary", baseline.summaryDoc);
    expect(again.ok).toBe(true);
    expect(again.updated).toBe(true); // second write carries _rev forward
  });

  it("lists the baseline session", async () => {
    expect(await listed(baseline.sessionId)).toBe(true);
  });
});

// Pure synth invariant — runs even without the stack, so the file always has a
// non-skipped assertion that the "large" scenario really exercises >1 chunk.
test("synth: large scenario spans more than one chunk", () => {
  expect(large.expected.chunkCount).toBeGreaterThan(1);
});
