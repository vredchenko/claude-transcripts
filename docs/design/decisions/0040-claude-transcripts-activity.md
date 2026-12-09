# 40. Claude Transcripts activity is derived from recorded events

Date: 2026-12-07

## Status

Accepted, not yet implemented. Proposed in `rfcs/2026-12-07-claude-transcripts-activity.md`.
Searching it and showing it beyond the session view are a separate proposal,
`rfcs/2026-12-07-ct-activity-search-and-surfacing.md`.

## Context

Through its plugin, Claude Transcripts takes part in the sessions it records. The hook
primes a session with the recall policy (ADR 0029), the plugin's skills load, and Claude
runs `claude-transcripts search`, `sessions` and `turns`. Nothing in the recorded history
says which sessions did this, when, or what they asked. So there's no way to tell whether
recall pays for its context, or how any later plugin feature gets used.

Claude Code has no hook event for "a plugin was used". It does fire hook events for every
tool call, and the hook already records them. A `PostToolUse` marker carries `tool_name`
and `input_preview`, the first 200 characters of the JSON-encoded tool input. So a
`Skill` call names the skill, and a `Bash` call shows its command. `PreSkillShellCommand`
markers record a skill's shell lines. `backfill` builds the same markers from transcripts
on disk.

The alternative was for the CLI to post an activity record whenever it runs inside a
session. That needs the session id, which Claude Code doesn't guarantee in a tool call's
environment. It would give a read command a write path, and add a doc type to import and
export. Backfill couldn't reproduce those records except by parsing the transcript, which
is the derived approach anyway.

## Decision

- **The name is Claude Transcripts activity** (*CT activity*): any use the plugin makes of
  Claude Transcripts within a session. That covers the primer, skill loads, CLI calls and
  plugin commands, not only recall. In code, routes and fields it is `ctActivity` /
  `ct-activity` / `ct_activity`, never bare "activity", which already means events
  arriving (ADR 0034).
- **Derived on read from event markers already stored**, not written as its own record.
  `classifyCtActivity` in `@claude-transcripts/shared` turns an event row into a
  `CtActivity` (`kind`, `name`, `query`, `truncated`) or nothing. A `Skill` call naming a
  `claude-transcripts:` skill is matched exactly. A `Bash` command is matched when the
  `claude-transcripts` binary appears as a command word, which is a documented heuristic.
- **Per session, no new view.** The webapi classifies the rows of `events/by_session`,
  memoised per (session, newest timestamp).
- **Across sessions, one pre-filter view.** A `ct_activity` design doc (migration v12)
  emits only candidate rows by day. TypeScript makes the final call, so refining the rules
  needs no migration.
- **One additive write-side change.** The SessionStart marker gains an optional `primer`
  field when the recall primer was injected (`injected`, `sessions_in_scope`, `policy`),
  and `PostToolUseFailure` gains `input_preview`. These are new optional fields on
  existing docs, so the append-only rule holds.
- **Read-only API:** `GET /api/sessions/{id}/ct-activity`,
  `GET /api/stats/ct-activity`, and `ctActivityCount` on `SessionSummary`. The webui
  shows CT activity on the session timeline and in a stats panel, including how many
  primed sessions went on to search.

## Consequences

- Backfill, import and export need no changes. `backfill --force` gives older sessions
  their CT activity, because it already writes `input_preview`. The exception is
  `primer`: it isn't in the transcript, so sessions recorded before this change show it
  as "not recorded", never as "not primed".
- Detecting a CLI call is best-effort. An alias, an absolute path to the binary, or a
  command whose subcommand falls past the 200-character preview can be missed or show
  as `truncated`. If that matters, the hook can keep the full command of a matching call
  in a dedicated field later, still without a new write path.
- Search results, outcomes (hits returned) and latency are not captured. Outcomes can be
  read from chunk entries later, and latency belongs to the webapi's request log
  (ADR 0018), not this.
- New plugin features show up as new `CtActivity` names, or at most a new kind, without
  changing stored data.
