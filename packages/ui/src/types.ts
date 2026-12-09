/**
 * The data shapes the library's components take.
 *
 * The library owns these rather than importing the webapi's generated client: it draws
 * data, it never fetches it, so it has no reason to depend on the client. They are
 * structural, so the API's own types pass straight in. The webui's typecheck is what
 * notices if the two ever drift apart.
 */

/** Whether a session is still being written to, ended, or stopped without a summary. */
export type SessionStatus = "ended" | "running" | "incomplete";

/** A session's token counts, deduplicated per message. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  total: number;
  messages: number;
}

/** What {@link ActivityStrip} needs from a session to draw it. */
export interface ActivitySession {
  /** Groups a project's sessions under one colour. */
  cwd?: string;
  timestamp: string;
  startTimestamp?: string;
  durationMs?: number;
  activeMs?: number;
  /** Active stretches as `[from, to]` second offsets from the session's start. */
  activeSpans?: number[][];
}
