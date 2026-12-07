/**
 * Where a session's git snapshot lives, and which shape it has — the two facts the
 * writer (the CLI's hook) and the gateway (the webapi's ingest route) must agree on
 * (ADR 0038).
 *
 * A snapshot is the state of the repository a session started in: status, branches,
 * tags, every remote, worktrees, stashes, recent reflog and the commit history of all
 * refs, as one JSON object in S3. The SessionStart event doc carries a small summary
 * and this key.
 */

/** Bumped when a snapshot's shape changes in a way a reader must know about. */
export const GIT_SNAPSHOT_SCHEMA = 1;

/**
 * The S3 key of the snapshot taken at one SessionStart: `<session>/git/<instant>.json`.
 * Keyed by the event's own timestamp, so a resume's snapshot sits beside the start's
 * rather than over it, and the event doc can name the key before the upload finishes.
 * Colons are dropped from the instant: legal in an S3 key, awkward in every filesystem a
 * bundle is exported to.
 */
export function gitSnapshotKey(sessionId: string, capturedAt: string): string {
  return `${sessionId}/git/${capturedAt.replace(/:/g, "")}.json`;
}
