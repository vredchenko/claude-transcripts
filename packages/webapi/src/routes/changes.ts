import {
  CHANGES_KEEP_ALIVE_EVENT,
  CHANGES_KEEP_ALIVE_MS,
  CHANGES_PATH,
  SESSIONS_CHANGED_EVENT,
  type SessionsChanged,
} from "@claude-transcripts/shared";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { AppContext } from "../context";

/**
 * How long to gather changes before sending them. One turn of a session is several
 * documents written back to back; this makes them one event.
 */
const GATHER_MS = 250;

/**
 * `GET /api/changes` — server-sent events naming the sessions that just changed.
 *
 * A plain route rather than an OpenAPI one: the spec describes request/response bodies,
 * and a client generated for a response that never ends would wait on it forever. The
 * payload type is shared instead (`live-changes.ts`).
 */
export function changesRoutes(
  ctx: AppContext,
  { gatherMs = GATHER_MS, keepAliveMs = CHANGES_KEEP_ALIVE_MS } = {},
) {
  const app = new Hono();

  app.get(CHANGES_PATH.replace(/^\/api/, ""), (c) => {
    // Hono answers HEAD by running this handler and dropping the body, which would leave
    // a stream nobody reads and nobody can close.
    if (c.req.method === "HEAD") return c.body(null);

    // nginx buffers proxied responses unless told not to, which would hold events back.
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const pending = new Set<string>();
      let wake = () => {};
      const unsubscribe = ctx.changes.subscribe((ids) => {
        for (const id of ids) pending.add(id);
        wake();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake();
      });

      // Sent at once so the response headers go out and the client knows it is connected.
      await stream.write(": connected\n\n");

      while (!stream.aborted) {
        if (pending.size === 0) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, keepAliveMs);
            wake = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          if (stream.aborted) break;
        }
        if (pending.size === 0) {
          await stream.writeSSE({ event: CHANGES_KEEP_ALIVE_EVENT, data: "{}" });
          continue;
        }
        await stream.sleep(gatherMs);
        // Taken in one go, and only once the last write was read: a slow client gets
        // fewer, larger events rather than a growing queue.
        const data: SessionsChanged = { sessionIds: [...pending] };
        pending.clear();
        await stream.writeSSE({ event: SESSIONS_CHANGED_EVENT, data: JSON.stringify(data) });
      }
    });
  });

  return app;
}
