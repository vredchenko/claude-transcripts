import type { ActionDef, HookActionBinding } from "./types";

/**
 * The catalogue of actions, defined independently of what starts them. Hooks bind to
 * actions many-to-many (BINDINGS); `triggers` names the other starters — a CLI command,
 * the webapi's change follower. Every hook write goes through the webapi's ingest routes
 * (#288). `implemented` flags the ones that run today: a bound
 * action has a hook handler (the CLI's `HANDLERS` map), an unbound one has its CLI
 * command (tests in the CLI keep both in step).
 */
export const ACTIONS: ActionDef[] = [
  {
    key: "write-event-marker",
    summary: "Append a light event marker doc (POST /api/ingest/events)",
    implemented: true,
  },
  {
    key: "update-counts",
    summary: "Bump per-session counters (events/prompts/errors/tools)",
    implemented: true,
  },
  {
    key: "flush-transcript-chunk",
    summary: "Tail the transcript → append chunk docs (POST /api/ingest/chunks)",
    implemented: true,
  },
  {
    key: "write-summary",
    summary: "Write summary:<id> at session end (POST /api/ingest/summary)",
    implemented: true,
  },
  {
    key: "upload-blobs",
    summary: "Upload the transcript (PUT /api/ingest/{id}/transcript), detached",
    implemented: true,
  },
  {
    key: "seed-session-start",
    summary: "Reset counters + seed the chunk offset at start",
    implemented: true,
  },
  {
    key: "announce-recording",
    summary:
      "Probe the webapi and tell the user, in the transcript, whether and where this session is recorded",
    implemented: true,
  },
  {
    key: "check-hook-compat",
    summary: "Check the running Claude Code's hook spec against ours and report any drift",
    implemented: true,
  },
  {
    key: "inject-recall-policy",
    summary: "Prime the session with the recall policy + how much history this cwd has",
    implemented: true,
  },
  {
    key: "offer-catchup",
    summary:
      "Offer a catch-up on what happened since the previous session here: a banner line, and a dialog for Claude to open at its first reply",
    implemented: true,
  },
  {
    key: "snapshot-git",
    summary:
      "Snapshot the git repository the session starts in (status, refs, remotes, history) to S3 (PUT /api/ingest/{id}/git-snapshot), detached",
    implemented: true,
  },
  { key: "enrich-metadata", summary: "Post additional session metadata", implemented: false },
  {
    key: "extract-feature",
    summary: "Map-reduce feature extraction (urls/repos/PRs/…)",
    implemented: false,
  },
  { key: "detect-memory-write", summary: "Flag Edit/Write to memory paths", implemented: false },
  { key: "app-log", summary: "Emit an operational log record (app-logs DB)", implemented: false },
  {
    key: "index-for-search",
    summary: "Push derived content to the search backend",
    implemented: false,
  },
  {
    key: "reconcile-session",
    summary:
      "Write the missing summary for a session that never fired SessionEnd, from its events (and S3 transcript)",
    implemented: true,
    triggers: { cli: "reconcile", follower: true },
  },
];

/** Seed mapping (the dispatch REGISTRY). Generalises to a configurable table. */
export const BINDINGS: HookActionBinding[] = [
  {
    event: "SessionStart",
    actions: [
      "seed-session-start",
      "write-event-marker",
      "announce-recording",
      "check-hook-compat",
      "inject-recall-policy",
      "offer-catchup",
      "snapshot-git",
    ],
  },
  {
    event: "UserPromptSubmit",
    actions: ["write-event-marker", "update-counts", "flush-transcript-chunk"],
  },
  {
    event: "PostToolUse",
    actions: ["write-event-marker", "update-counts", "flush-transcript-chunk"],
  },
  {
    event: "PostToolUseFailure",
    actions: ["write-event-marker", "update-counts", "flush-transcript-chunk"],
  },
  { event: "Stop", actions: ["write-event-marker", "flush-transcript-chunk"] },
  { event: "SubagentStart", actions: ["write-event-marker", "update-counts"] },
  { event: "SubagentStop", actions: ["write-event-marker", "update-counts"] },
  // Abnormal-termination / context-management awareness — marker docs so the corpus
  // can explain why a session's shape looks unusual (relates to the reconcile path).
  { event: "StopFailure", actions: ["write-event-marker", "update-counts"] },
  { event: "PreCompact", actions: ["write-event-marker"] },
  { event: "PostCompact", actions: ["write-event-marker"] },
  // Mid-session changes to what the session runs on and where — the start-of-session
  // `model` and `cwd` alone hide a `/model` switch or a `cd` (#296).
  { event: "PostModelSwitch", actions: ["write-event-marker"] },
  { event: "CwdChanged", actions: ["write-event-marker"] },
  { event: "DirectoryAdded", actions: ["write-event-marker"] },
  { event: "PreSkillShellCommand", actions: ["write-event-marker"] },
  { event: "SessionEnd", actions: ["flush-transcript-chunk", "write-summary", "upload-blobs"] },
];

/**
 * The CLI arguments the webapi's follower runs an action with: its `triggers.cli`
 * command over these sessions, against this webapi, reporting JSON. Null when the
 * action has no follower trigger. Lives with the catalogue so a test can hold it to
 * `CLI_SPEC` — the CLI rejects an undeclared flag before the command runs.
 */
export function followerCliArgs(
  action: ActionDef,
  sessionIds: string[],
  webapiUrl: string,
): string[] | null {
  const command = action.triggers?.cli;
  if (!action.implemented || !action.triggers?.follower || !command) return null;
  return [command, ...sessionIds, "--webapi", webapiUrl, "--json"];
}
