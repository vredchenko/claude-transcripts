/**
 * What the open page does when the webapi says sessions changed (`GET /api/changes`):
 * hold the event stream open, pace the refreshes, and refetch only what the change
 * affects. `hooks/useLiveUpdates.ts` starts it.
 *
 * Search results are left alone: the search index follows the recording by up to
 * `system.search.flushIntervalMs`, so refetching on the event would find nothing new,
 * and hits that reorder while being read are worse than hits a moment old.
 */
import {
  CHANGES_KEEP_ALIVE_EVENT,
  CHANGES_KEEP_ALIVE_MS,
  CHANGES_PATH,
  parseSessionsChanged,
  SESSIONS_CHANGED_EVENT,
} from "@claude-transcripts/shared";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { getListSessionsQueryKey } from "./api/generated";
import { isTranscriptKey, refreshTranscriptTail } from "./hooks/useInfiniteTranscript";

/** The sessions that changed, or "all" when we can't know because we weren't listening. */
export type Changed = "all" | readonly string[];

/** Shortest pause between two refreshes, so a busy session doesn't refetch non-stop. */
const MIN_GAP_MS = 2_000;

/** How long to wait before reconnecting, doubling from the first to the last. */
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/** A connection quiet for this long is dead, whatever the browser thinks of it. */
const SILENCE_MS = 2 * CHANGES_KEEP_ALIVE_MS + 5_000;

const [LIST_PATH] = getListSessionsQueryKey();

/** Does this cached query show any of these sessions? */
export function isAffected(key: QueryKey, changed: Changed): boolean {
  const path = key[0];
  if (typeof path !== "string") return false;
  // Any change can add a row to a list, or move one.
  if (path === LIST_PATH) return true;
  if (!path.startsWith(`${LIST_PATH}/`)) return false;
  return changed === "all" || changed.includes(path.slice(LIST_PATH.length + 1).split("/")[0]!);
}

/**
 * Bring every affected query up to date. Those on screen refetch now; the rest are
 * marked stale and refetch when next shown.
 */
export async function refreshChanged(client: QueryClient, changed: Changed): Promise<void> {
  const affected = client.getQueryCache().findAll({
    predicate: (q) => isAffected(q.queryKey, changed),
  });
  await Promise.all(
    affected.map(async (query) => {
      const filter = { queryKey: query.queryKey, exact: true };
      if (!query.isActive()) {
        await client.invalidateQueries({ ...filter, refetchType: "none" });
      } else if (isTranscriptKey(query.queryKey)) {
        await refreshTranscriptTail(client, query.queryKey);
      } else {
        // A fetch already under way may have read the old answer, and cancelling it
        // would drop the page a reader just scrolled to. Let it finish, then ask again.
        if (query.state.fetchStatus === "fetching") {
          await client.refetchQueries(filter, { cancelRefetch: false });
        }
        await client.refetchQueries(filter, { cancelRefetch: false });
      }
    }),
  );
}

/**
 * Run `refresh` for reported changes, one at a time and at least `minGapMs` apart.
 * The first change after a quiet spell runs at once; what arrives meanwhile is merged
 * into the next run.
 */
export function createRefresher(
  refresh: (changed: Changed) => Promise<void>,
  minGapMs = MIN_GAP_MS,
): { add(changed: Changed): void; stop(): void } {
  const ids = new Set<string>();
  let all = false;
  let busy = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = async () => {
    if (busy || stopped || (!all && ids.size === 0)) return;
    busy = true;
    const changed: Changed = all ? "all" : [...ids];
    all = false;
    ids.clear();
    try {
      await refresh(changed);
    } catch (err) {
      // The page keeps what it has; the next change or reconnect tries again.
      console.warn("[live-updates] refresh failed:", err);
    }
    if (stopped) return;
    timer = setTimeout(() => {
      busy = false;
      void run();
    }, minGapMs);
  };

  return {
    add(changed) {
      if (changed === "all") all = true;
      else for (const id of changed) ids.add(id);
      void run();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/**
 * Listen to `GET /api/changes` while the tab is visible, and report what changed.
 * Returns the function that stops it.
 *
 * A hidden tab disconnects. Nobody is reading it, and over HTTP/1.1 a browser allows
 * six connections per origin across all its tabs, so a handful of forgotten tabs each
 * holding a stream would leave none for the page in front. On every connection after the
 * first it reports "all", because whatever happened in between went unheard.
 */
export function listenForChanges(onChanged: (changed: Changed) => void): () => void {
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let retryMs = RETRY_MIN_MS;
  let connectedBefore = false;

  const disconnect = () => {
    clearTimeout(retry);
    clearTimeout(silence);
    source?.close();
    source = undefined;
  };

  const connect = () => {
    disconnect();
    const stream = new EventSource(CHANGES_PATH);
    source = stream;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(connect, SILENCE_MS);
    };
    heard();
    stream.addEventListener(CHANGES_KEEP_ALIVE_EVENT, heard);
    stream.onopen = () => {
      heard();
      retryMs = RETRY_MIN_MS;
      if (connectedBefore) onChanged("all");
      connectedBefore = true;
    };
    stream.addEventListener(SESSIONS_CHANGED_EVENT, (event) => {
      heard();
      const changed = parseSessionsChanged(event.data);
      if (changed) onChanged(changed.sessionIds);
    });
    stream.onerror = () => {
      // The browser reconnects by itself after a dropped connection, but gives up for
      // good on an error response, which is what a proxy sends while the webapi restarts.
      if (stream.readyState !== EventSource.CLOSED) return;
      clearTimeout(silence);
      retry = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    };
  };

  const followVisibility = () => {
    if (document.visibilityState === "hidden") disconnect();
    else if (!source) connect();
  };

  followVisibility();
  document.addEventListener("visibilitychange", followVisibility);
  return () => {
    document.removeEventListener("visibilitychange", followVisibility);
    disconnect();
  };
}
