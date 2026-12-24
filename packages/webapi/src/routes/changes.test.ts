import { describe, expect, test } from "bun:test";
import { CHANGES_PATH, parseSessionsChanged } from "@claude-transcripts/shared";
import { Hono } from "hono";
import { compression } from "../caching";
import type { AppContext } from "../context";
import { createChangeBroadcast } from "../storage/change-broadcast";
import { changesRoutes } from "./changes";

/** The route as `server.ts` mounts it, behind compression, with its waits shortened. */
function setup(waits: { gatherMs?: number; keepAliveMs?: number } = {}) {
  const broadcast = createChangeBroadcast();
  let listening = 0;
  const changes: typeof broadcast = {
    publish: broadcast.publish,
    subscribe(listener) {
      listening++;
      const stop = broadcast.subscribe(listener);
      return () => {
        listening--;
        stop();
      };
    },
  };
  const app = new Hono();
  app.use("*", compression());
  app.route("/api", changesRoutes({ changes } as AppContext, { gatherMs: 5, ...waits }));
  return { app, changes, listening: () => listening };
}

async function open(app: Hono) {
  const res = await app.request(CHANGES_PATH, { headers: { "accept-encoding": "gzip" } });
  const reader = res.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await read()).toBe(": connected\n\n");
  return { res, reader, read };
}

describe("GET /api/changes", () => {
  test("streams changed sessions as one uncompressed event per burst", async () => {
    const { app, changes } = setup();
    const { res, reader, read } = await open(app);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("content-encoding")).toBeNull();

    changes.publish(["a"]);
    changes.publish(["b", "a"]);
    const event = await read();
    expect(event).toStartWith("event: sessions\ndata: ");
    expect(parseSessionsChanged(event.split("data: ")[1]!)).toEqual({ sessionIds: ["a", "b"] });

    changes.publish(["c"]);
    expect(await read()).toContain('["c"]');
    await reader.cancel();
  });

  test("keeps an idle connection alive", async () => {
    const { app } = setup({ keepAliveMs: 5 });
    const { reader, read } = await open(app);
    expect(await read()).toStartWith("event: keep-alive\n");
    await reader.cancel();
  });

  test("stops listening when the client goes away", async () => {
    const { app, listening } = setup();
    const { reader } = await open(app);
    expect(listening()).toBe(1);
    await reader.cancel();
    expect(listening()).toBe(0);
  });

  test("HEAD answers without opening a stream", async () => {
    const { app, listening } = setup();
    const res = await app.request(CHANGES_PATH, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(listening()).toBe(0);
  });
});
