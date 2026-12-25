/**
 * The contract of `GET /api/changes`, the server-sent event stream that says which
 * sessions just changed. Shared because the webapi writes these events and the webui
 * reads them, and an event stream has no place in the OpenAPI spec that covers the rest
 * of the API.
 */

/** Where the stream is served. */
export const CHANGES_PATH = "/api/changes";

/** The SSE event name a {@link SessionsChanged} payload arrives under. */
export const SESSIONS_CHANGED_EVENT = "sessions";

/**
 * Sent on an idle stream every {@link CHANGES_KEEP_ALIVE_MS}. An event rather than an SSE
 * comment because page code can't see comments, and a client needs to: a connection can
 * die without the browser being told (a laptop slept, a proxy lost its upstream but kept
 * its own side open). Silence for longer than this means reconnect.
 */
export const CHANGES_KEEP_ALIVE_EVENT = "keep-alive";
/** Also keeps idle connections open: well under the 60 s reverse proxies commonly allow. */
export const CHANGES_KEEP_ALIVE_MS = 15_000;

/**
 * Something was recorded for these sessions. It names them and nothing more: a client
 * reads what changed through the ordinary routes, so there is one shape per fact.
 */
export interface SessionsChanged {
  sessionIds: string[];
}

/** Read an event's `data`, or null when it isn't a {@link SessionsChanged}. */
export function parseSessionsChanged(data: string): SessionsChanged | null {
  try {
    const ids = (JSON.parse(data) as Partial<SessionsChanged> | null)?.sessionIds;
    return Array.isArray(ids) && ids.every((id) => typeof id === "string")
      ? { sessionIds: ids }
      : null;
  } catch {
    return null;
  }
}
