# Claude Transcripts activity: when a session used Claude Transcripts

**Date:** 2026-12-07
**Status:** Accepted → [ADR 0040](../docs/design/decisions/0040-claude-transcripts-activity.md).
The name is settled: **Claude Transcripts activity** (*CT activity* for short), not "plugin
usage" or "recall activity". Recall is the plugin's first use, not the only one we plan.
Searching CT activity, links between sessions and markers in the list and calendar are
phase 2: [`2026-12-07-ct-activity-search-and-surfacing.md`](2026-12-07-ct-activity-search-and-surfacing.md).

## The problem

Claude Transcripts doesn't only record sessions. Through its plugin, it takes part in
them. At session start the hook primes Claude with the recall policy and how much history
the working directory has. The `recall`, `session-history` and `transcripts-admin` skills
then point Claude at `claude-transcripts search`, `sessions` and `turns`. None of that is
visible as such in the recorded history. Nothing can answer:

- How often does a session actually search its history?
- Does the session-start primer cause searches, or is it ignored?
- Which skills and CLI commands get used, and which never do?
- In this session, when did Claude look something up, and what did it ask?

These questions tell us whether recall (ADR 0029) is worth its context cost, and whatever
the plugin does next will raise the same ones. They belong in the product, not in someone's
ad-hoc `jq` pipeline.

Claude Code has no hook event for "a plugin was used", so we can't subscribe to one.
Two shapes were considered:

1. **Derive it** from the event docs we already store, with a view, a read-only endpoint
   and a webui surface. Nothing changes on the write path.
2. **Write it explicitly.** The CLI or plugin posts an activity record to the webapi
   whenever a Claude Transcripts operation runs inside a session, into a new doc type or
   database.

This RFC proposes (1), plus a small additive change to the existing SessionStart marker.

### Naming

In prose it is *Claude Transcripts activity*, or *CT activity* once introduced. In code,
routes and fields it is always `ctActivity` / `ct-activity` / `ct_activity`, never bare
"activity". Bare "activity" already means "events were arriving" (`activeMs`, activity
spans, ADR 0034), and the two must not be confused.

## What we already have

Every way the plugin is used ends up as a tool call or a skill shell command, and the
hook already records both:

| Plugin use | Recorded today as |
|---|---|
| A skill loads (`claude-transcripts:recall`, …) | `PostToolUse`, `tool_name: "Skill"`, `input_preview: {"skill":"claude-transcripts:recall",…}` |
| Claude runs the CLI (`claude-transcripts search "…" --json`) | `PostToolUse`, `tool_name: "Bash"`, `input_preview: {"command":"claude-transcripts search …` |
| A skill's `` !`cmd` `` line runs | `PreSkillShellCommand`, with `command_name`, `command_source` and `input_preview` |
| `/claude-transcripts:status` | `UserPromptSubmit`, in `prompt_preview` |

The live hook writes `input_preview` in
[`hook/handlers.ts`](../packages/cli/src/hook/handlers.ts) as the first 200 characters of
the JSON-encoded tool input. `backfill` builds the same field in
[`lib/session-docs.ts`](../packages/cli/src/lib/session-docs.ts), so sessions adopted
from disk carry it too.

The existing `events/by_session` view
([`migrations/designs.ts`](../packages/shared/src/migrations/designs.ts)) already emits
`[session_id, timestamp] → {event, tool_name, input_preview}` for every event. So a
session's CT activity can be read today, with no new view.

### What is not recorded

- **The primer.** `injectRecallPolicy` sets `additionalContext` on SessionStart, but the
  SessionStart marker doesn't say whether it did, or what it claimed (how many sessions
  are in scope). Without that we can't relate "was primed" to "searched".
- **Inputs of failed calls.** `PostToolUseFailure` keeps `tool_name` and `error_preview`
  but no `input_preview`, so a failed `claude-transcripts` call is just a failed `Bash`.
- **Outcomes.** How many hits a search returned, and whether Claude used them, exists only
  in the transcript's tool-result text (chunk entries, ADR 0027).
- **Long commands.** 200 characters can cut off the subcommand or query in a command like
  `cd … && claude-transcripts search "…" --cwd "…" | jq …`.

## Why not write it explicitly (option 2)

- **The CLI doesn't reliably know which session it is running in.** Joining an activity
  record to its session needs the session id. Claude Code doesn't guarantee it is in the
  environment of a `Bash` tool call (the status command treats `$CLAUDE_SESSION_ID` as "if
  set"). Without it the record floats free.
- **A read command gains a write path.** `search` would need a new ingest route, a doc
  schema, validation, a timeout and failure handling. It would also have to tell an agent's
  call apart from a person typing the same command in a terminal.
- **Backfill can't reproduce it.** For history recorded before the change, or adopted from
  disk, the only source is the transcript. That means writing option 1's parser anyway, and
  then maintaining both.
- **Import and export grow a doc type.** A derived view needs nothing from them.

Option 2's one real advantage is detail: the exact query, the result count, latency. If we
want that later, the right place is the webapi's own request log in the app-logs database
([ADR 0018](../docs/design/decisions/0018-app-logging-into-couchdb.md), designed but not
written to yet), with the CLI sending a session id header when it has one. That is
operational telemetry and a separate decision.

## Proposal

### 1. Classify in shared TypeScript, on read

Add `classifyCtActivity(event)` to `@claude-transcripts/shared`. It takes an event row
(`event`, `tool_name`, `input_preview`, and `command_name` where present) and returns
`null` or:

```ts
interface CtActivity {
  kind: "skill" | "cli" | "skill-shell" | "command" | "primer";
  name: string;          // "recall", "search", "sessions", "status", …
  query?: string;        // the search terms, when they survived the preview
  truncated: boolean;    // the preview was cut before the command ended
}
```

Matching rules:

- A `Skill` tool whose input names a `claude-transcripts:` skill. This is exact.
- A `Bash` command containing the `claude-transcripts` binary as a command word: at the
  start, or after `&&`, `;` or `|`. The subcommand is taken from the word after it. This
  is a heuristic and is documented as one.
- A `PreSkillShellCommand` whose `command_name` is one of ours.
- A `UserPromptSubmit` that starts with `/claude-transcripts:`.

The rules live in TypeScript rather than in a JavaScript string in a design doc, so they
are unit-tested and apply the same way to old and new docs. This is the derive-on-read
pattern of [ADR 0034](../docs/design/decisions/0034-activity-spans.md). New plugin
features add a `name`, or at most a `kind`, without touching stored data.

### 2. Per session: no new view

The webapi reads `events/by_session` for the session, which it already does for the
timeline, and classifies the rows. The result is memoised per (session, newest
timestamp), the same as active spans.

### 3. Across sessions: one view, one migration

Totals across the corpus can't afford to classify every event of every session on read.
A new `ct_activity` design doc, added by migration v12 (ADR 0021), holds one cheap
pre-filter view that emits only candidate rows:

```
by_day: emit([y, m, d], {session_id, event, tool_name, input_preview, command_name})
        only for: Skill events whose preview contains "claude-transcripts:",
                  Bash events whose preview contains "claude-transcripts",
                  PreSkillShellCommand events,
                  SessionStart events that carry `primer`
```

The webapi classifies these rows with the same shared function. Because the view
over-matches and TypeScript decides, the view's map never needs to change when the rules
are refined. Only a new candidate kind would need a migration.

### 4. Record the primer (the one write-side change)

The SessionStart marker gains an optional field when the primer was injected:

```json
"primer": { "injected": true, "sessions_in_scope": 28, "policy": "on" }
```

It also gains `input_preview` on `PostToolUseFailure`, using the same 200-character clip.

Both are new fields on docs we already write, not a new event type, so the append-only
rule holds. They are declared optional in `EventDocSchema`. Docs written before the
change don't have them, and the UI says "not recorded" rather than "not primed".
`backfill` can't recover `primer`, because the primer isn't in the transcript, and the
docs should say so.

If truncation turns out to hide too many queries, the hook can also keep the full command
for a matching `Bash` call in a dedicated field (`ct_command`, capped generously). This is
left out of the first cut.

### 5. API

All read-only and declared in OpenAPI, followed by `gen:clients`:

- `GET /api/sessions/{id}/ct-activity`: the session's `CtActivity` items, with
  timestamps and whether the session was primed.
- `GET /api/stats/ct-activity?from&to&cwd`: counts by kind and name per day, plus
  primed sessions, primed sessions that searched, and unprimed sessions that searched.
- `SessionSummary.ctActivityCount`, so lists and `sessions --json` show it without an
  extra call.

### 6. Webui and CLI

- **Session view:** a marker on the timeline at each use ("searched history: *…*",
  "loaded recall", "primed: 28 sessions in scope").
- **Stats:** a CT activity panel, with uses over time by kind and the primed → searched
  conversion. That number tells us whether ADR 0029's policy pays for itself.
- **CLI:** `ctActivityCount` in `sessions --json`. A dedicated command waits until
  someone needs it.

## Backfill, import, export

- **Backfill:** nothing to change. It already writes `input_preview`, so a
  `backfill --force` gives older sessions their CT activity. Only `primer` can't be
  backfilled (see 4).
- **Import and export:** nothing to change. Bundles carry the event docs. The view and
  classification are derived from them, and the migration runs on the importing instance.
- **Reindex:** Meilisearch is unaffected in this phase. Searching CT activity is phase 2.

## Docs to update when this lands

- An ADR written from the outcome (next number), with this RFC's status set to point at it.
- `docs/design/` data model: the optional `primer` field, and `input_preview` on failures.
- The generated hook-events reference, if field descriptions are part of it.
- `docs/reference/` API pages (regenerated from OpenAPI) and the CLI reference, if
  `sessions --json` changes.
- `docs/use/` page on recall: where to see a session's CT activity, and that CLI
  detection is a heuristic.

## Open questions

- ~~**Name.**~~ Settled: *Claude Transcripts activity* (see Naming).
- **Detection when the binary isn't on `PATH` under its name** (an alias or an absolute
  path). Should the classifier also accept the configured binary path from the hook's
  config? That makes the rule instance-specific, which on-read classification can do and a
  view could not. To settle during implementation.
- **Is the primer worth recording per session**, or is a daily count of primers enough?
  Per session is what makes the conversion ratio possible, so the decision records it per
  session.
- **Outcomes** (hit counts) from chunk entries: taken up in the phase 2 RFC.
