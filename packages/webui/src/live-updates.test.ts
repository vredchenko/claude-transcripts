import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import {
  type InfiniteData,
  InfiniteQueryObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { getSessionTranscript, type TranscriptResponse } from "./api/generated";
import { moveTranscriptWindow, nextOffset, transcriptKey } from "./hooks/useInfiniteTranscript";
import {
  type Changed,
  createRefresher,
  isAffected,
  listenForChanges,
  refreshChanged,
} from "./live-updates";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("isAffected", () => {
  test("any change affects the lists, and only its own session's queries", () => {
    expect(isAffected(["/api/sessions", { limit: 50 }], ["a"])).toBe(true);
    expect(isAffected(["/api/sessions", "infinite", 50, undefined], ["a"])).toBe(true);
    expect(isAffected(["/api/sessions/a"], ["a"])).toBe(true);
    expect(isAffected(["/api/sessions/a/turns", { role: "user" }], ["a"])).toBe(true);
    expect(isAffected(transcriptKey("a", 100), ["a"])).toBe(true);
    expect(isAffected(["/api/sessions/b"], ["a"])).toBe(false);
    expect(isAffected(transcriptKey("ab", 100), ["a"])).toBe(false);
  });

  test("after a gap every session's queries count, and still nothing else", () => {
    expect(isAffected(["/api/sessions/b"], "all")).toBe(true);
    expect(isAffected(["/api/search", { q: "x" }], "all")).toBe(false);
    expect(isAffected(["app-blueprint"], "all")).toBe(false);
  });
});

describe("refreshChanged", () => {
  test("refetches what is on screen and marks the rest stale", async () => {
    const client = new QueryClient();
    let calls = 0;
    const list = new QueryObserver(client, {
      queryKey: ["/api/sessions", {}],
      queryFn: () => ++calls,
      staleTime: Number.POSITIVE_INFINITY,
    });
    const stop = list.subscribe(() => {});
    await list.refetch();
    client.setQueryData(["/api/sessions/a"], {});
    client.setQueryData(["/api/sessions/b"], {});
    const before = calls;

    await refreshChanged(client, ["a"]);

    expect(calls).toBe(before + 1);
    expect(client.getQueryState(["/api/sessions/a"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["/api/sessions/b"])?.isInvalidated).toBe(false);
    stop();
  });

  test("asks again after a fetch that was already running, without cancelling it", async () => {
    const client = new QueryClient();
    const answers: ((n: number) => void)[] = [];
    let cancelled = 0;
    const list = new QueryObserver(client, {
      queryKey: ["/api/sessions", {}],
      queryFn: ({ signal }) => {
        signal.addEventListener("abort", () => cancelled++);
        return new Promise<number>((resolve) => answers.push(resolve));
      },
    });
    const stop = list.subscribe(() => {});
    const done = refreshChanged(client, ["a"]);
    answers[0]!(1);
    while (answers.length < 2) await Bun.sleep(1);
    answers[1]!(2);
    await done;

    expect(list.getCurrentResult().data).toBe(2);
    expect(cancelled).toBe(0);
    stop();
  });
});

describe("a running transcript", () => {
  const PAGE = 3;
  const key = transcriptKey("a", PAGE);

  /** Serve a transcript of `state.total` entries, with the first `loaded` already held. */
  function serve(loaded: number, total: number) {
    const state = { total, source: "chunks" as "chunks" | "s3", during: () => {} };
    const page = (offset: number): TranscriptResponse => {
      const count = Math.max(0, Math.min(PAGE, state.total - offset));
      return {
        entries: Array.from({ length: count }, (_, i) => ({
          role: "user" as const,
          text: `${offset + i}`,
        })),
        totalCount: state.total,
        hasMore: offset + count < state.total,
        source: state.source,
        byteCoverage: 0,
      };
    };
    const offsets: number[] = [];
    globalThis.fetch = (async (url: string) => {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      offsets.push(offset);
      const body = JSON.stringify(page(offset));
      state.during();
      return new Response(body);
    }) as unknown as typeof fetch;

    const client = new QueryClient();
    const grownTo = state.total;
    state.total = loaded;
    const pageParams = Array.from({ length: Math.ceil(loaded / PAGE) }, (_, i) => i * PAGE);
    client.setQueryData(key, { pages: pageParams.map(page), pageParams });
    state.total = grownTo;
    new InfiniteQueryObserver(client, {
      queryKey: key,
      queryFn: ({ pageParam }) => getSessionTranscript("a", { offset: pageParam, limit: PAGE }),
      initialPageParam: 0,
      getNextPageParam: nextOffset,
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => {});
    const held = () => client.getQueryData<InfiniteData<TranscriptResponse, number>>(key)!;
    const texts = () => held().pages.flatMap((p) => p.entries.map((e) => e.text));
    return { client, state, offsets, page, held, texts };
  }

  test("re-reads only the last page, and learns the new total", async () => {
    const { client, offsets, held, texts } = serve(5, 8);
    await refreshChanged(client, ["a"]);
    expect(offsets).toEqual([3]);
    expect(texts()).toEqual(["0", "1", "2", "3", "4", "5"]);
    expect(held().pages.at(-1)?.totalCount).toBe(8);
  });

  test("reads everything again when another store takes over", async () => {
    const { client, state, offsets, held } = serve(5, 5);
    state.source = "s3";
    await refreshChanged(client, ["a"]);
    expect(offsets).toEqual([3, 0, 3]);
    expect(held().pages.map((p) => p.source)).toEqual(["s3", "s3"]);
  });

  test("never shows an entry twice when another page lands meanwhile", async () => {
    const { client, state, offsets, page, held, texts } = serve(5, 8);
    state.during = () => {
      state.during = () => {};
      const { pages, pageParams } = held();
      client.setQueryData(key, { pages: [...pages, page(5)], pageParams: [...pageParams, 5] });
    };
    await refreshChanged(client, ["a"]);
    expect(offsets).toEqual([3, 5]);
    expect(texts()).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
  });

  test("a transcript moved to its end holds the last pages, and still follows growth", async () => {
    const { client, state, offsets, held, texts } = serve(3, 10);
    // It only knows of 3 entries, all of them loaded, until the refresh.
    await refreshChanged(client, ["a"]);
    await moveTranscriptWindow(client, key, "end");
    expect(held().pageParams).toEqual([6, 9]);
    expect(texts()).toEqual(["6", "7", "8", "9"]);

    state.total = 11;
    offsets.length = 0;
    await refreshChanged(client, ["a"]);
    expect(offsets).toEqual([9]);
    expect(texts()).toEqual(["6", "7", "8", "9", "10"]);

    // Another store taking over re-reads the pages held, not the ones from the start.
    state.source = "s3";
    offsets.length = 0;
    await refreshChanged(client, ["a"]);
    expect(offsets).toEqual([9, 6, 9]);

    await moveTranscriptWindow(client, key, "start");
    expect(texts()).toEqual(["0", "1", "2"]);
  });

  test("a new entry isn't lost to an earlier page that was still loading", async () => {
    const { client, state, held, texts } = serve(3, 10);
    await refreshChanged(client, ["a"]);
    await moveTranscriptWindow(client, key, "end");
    state.total = 11;
    state.during = () => {
      state.during = () => {};
      void observer.fetchPreviousPage();
    };
    const observer = new InfiniteQueryObserver(client, {
      queryKey: key,
      queryFn: async ({ pageParam }) => {
        const body = await getSessionTranscript("a", { offset: pageParam, limit: 3 });
        await Bun.sleep(20);
        return body;
      },
      initialPageParam: 0,
      getNextPageParam: nextOffset,
      getPreviousPageParam: (_f: TranscriptResponse, _p: TranscriptResponse[], offset: number) =>
        offset > 0 ? offset - 3 : undefined,
      staleTime: Number.POSITIVE_INFINITY,
    });
    observer.subscribe(() => {});
    await refreshChanged(client, ["a"]);
    await Bun.sleep(40);
    expect(texts().slice(-2)).toEqual(["9", "10"]);
    expect(held().pages.at(-1)?.totalCount).toBe(11);
  });

  test("moving to the end of one that fits a page loads it from the start", async () => {
    const { client, held } = serve(3, 3);
    await moveTranscriptWindow(client, key, "end");
    expect(held().pageParams).toEqual([0]);
  });
});

describe("createRefresher", () => {
  test("runs at once, then merges what arrives meanwhile into one spaced run", async () => {
    const runs: Changed[] = [];
    const refresher = createRefresher(async (changed) => {
      runs.push(changed);
    }, 20);
    refresher.add(["a"]);
    refresher.add(["b"]);
    refresher.add(["b", "c"]);
    expect(runs).toEqual([["a"]]);
    await Bun.sleep(40);
    expect(runs).toEqual([["a"], ["b", "c"]]);
    refresher.stop();
  });

  test("'all' absorbs ids, a failure doesn't end it, and stop does", async () => {
    const runs: Changed[] = [];
    const refresher = createRefresher(async (changed) => {
      runs.push(changed);
      if (runs.length === 1) throw new Error("webapi restarting");
    }, 30);
    refresher.add(["a"]);
    refresher.add(["b"]);
    refresher.add("all");
    await Bun.sleep(45);
    expect(runs).toEqual([["a"], "all"]);
    refresher.add(["c"]);
    refresher.stop();
    await Bun.sleep(45);
    expect(runs).toHaveLength(2);
  });
});

describe("listenForChanges", () => {
  class FakeSource extends EventTarget {
    static CLOSED = 2;
    static all: FakeSource[] = [];
    readyState = 1;
    onopen = () => {};
    onerror = () => {};
    constructor() {
      super();
      FakeSource.all.push(this);
    }
    close() {
      this.readyState = FakeSource.CLOSED;
    }
    send(type: string, data: string) {
      this.dispatchEvent(new MessageEvent(type, { data }));
    }
  }
  const real = { EventSource: globalThis.EventSource, document: globalThis.document };
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const show = (state: string) => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  };

  beforeEach(() => {
    jest.useFakeTimers();
    FakeSource.all = [];
    doc.visibilityState = "visible";
    Object.assign(globalThis, { EventSource: FakeSource, document: doc });
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.assign(globalThis, real);
  });

  function listen() {
    const heard: Changed[] = [];
    const stop = listenForChanges((changed) => heard.push(changed));
    const sources = FakeSource.all;
    return { heard, stop, sources, latest: () => sources.at(-1)! };
  }

  test("reports named sessions, and 'all' on every connection but the first", () => {
    const { heard, stop, latest } = listen();
    latest().onopen();
    latest().send("sessions", '{"sessionIds":["a"]}');
    latest().send("sessions", "not json");
    expect(heard).toEqual([["a"]]);
    latest().onopen(); // the browser reconnected by itself
    expect(heard).toEqual([["a"], "all"]);
    stop();
    expect(latest().readyState).toBe(FakeSource.CLOSED);
  });

  test("a hidden tab holds no connection, and reconnects when shown", () => {
    const { stop, sources, latest } = listen();
    show("hidden");
    expect(latest().readyState).toBe(FakeSource.CLOSED);
    jest.advanceTimersByTime(120_000);
    expect(sources).toHaveLength(1);
    show("visible");
    expect(sources).toHaveLength(2);
    stop();
  });

  test("reconnects after an error response, waiting longer each time", () => {
    const { stop, sources, latest } = listen();
    const refuse = () => {
      latest().readyState = FakeSource.CLOSED;
      latest().onerror();
    };
    refuse();
    jest.advanceTimersByTime(2_000);
    expect(sources).toHaveLength(2);
    refuse();
    jest.advanceTimersByTime(2_000);
    expect(sources).toHaveLength(2);
    jest.advanceTimersByTime(2_000);
    expect(sources).toHaveLength(3);
    stop();
  });

  test("reconnects when the stream goes silent, and not while it is kept alive", () => {
    const { stop, sources, latest } = listen();
    latest().onopen();
    for (let i = 0; i < 4; i++) {
      jest.advanceTimersByTime(15_000);
      latest().send("keep-alive", "{}");
    }
    expect(sources).toHaveLength(1);
    jest.advanceTimersByTime(35_000);
    expect(sources).toHaveLength(2);
    expect(sources[0]!.readyState).toBe(FakeSource.CLOSED);
    stop();
  });
});
