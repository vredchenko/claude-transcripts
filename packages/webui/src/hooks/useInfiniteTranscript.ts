import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useUserSettings } from "../api/blueprint";
import {
  getGetSessionTranscriptQueryKey,
  getSessionTranscript,
  type TranscriptResponse,
} from "../api/generated";

type TranscriptKey = readonly [path: string, "infinite", pageSize: number, sessionId: string];

/**
 * The cache key of a session's paged transcript. The page size is part of the identity
 * of these pages: changing it must start a fresh read rather than append
 * differently-sized pages onto the cached ones.
 */
export function transcriptKey(sessionId: string, pageSize: number): TranscriptKey {
  const [path] = getGetSessionTranscriptQueryKey(sessionId);
  return [path, "infinite", pageSize, sessionId];
}

/** Is this a {@link transcriptKey}? */
export function isTranscriptKey(key: QueryKey): key is TranscriptKey {
  return key[1] === "infinite" && String(key[0]).endsWith("/transcript");
}

/** How often to start over when the pages change underneath {@link refreshTranscriptTail}. */
const TAIL_ATTEMPTS = 3;

/**
 * Pick up what a running session has added, by re-reading the last loaded page only.
 *
 * A transcript is append-only, so the pages before the last can't have changed, and
 * refetching the query would request every one of them again on each new turn. The fresh
 * `totalCount` is what tells the reader there are further pages to load. The exceptions
 * read everything again: a different store now answers (S3 takes over from the chunks
 * when it holds more), or there are fewer entries than we hold (the session was
 * re-imported).
 */
export async function refreshTranscriptTail(client: QueryClient, key: QueryKey): Promise<void> {
  if (!isTranscriptKey(key)) return;
  const [, , pageSize, sessionId] = key;
  const refetchAll = () =>
    client.refetchQueries({ queryKey: key, exact: true }, { cancelRefetch: false });

  for (let attempt = 0; attempt < TAIL_ATTEMPTS; attempt++) {
    // A request already under way may have been answered before the change: let it finish.
    // With nothing loaded, the first page is still coming or failed, and is what to ask for.
    const state = client.getQueryState(key);
    if (state?.fetchStatus === "fetching" || state?.data === undefined) await refetchAll();

    const data = client.getQueryData<InfiniteData<TranscriptResponse, number>>(key);
    const last = data?.pages.at(-1);
    const offset = data?.pageParams.at(-1);
    if (!last || offset === undefined) return;

    const fresh = await getSessionTranscript(sessionId, { offset, limit: pageSize });
    if (fresh.source !== last.source || fresh.totalCount < offset + last.entries.length) {
      await refetchAll();
      return;
    }

    // A further page being fetched will be added to the pages as they were when it was
    // asked for, which would undo this. Drop it; the reader asks for it again.
    const grew =
      fresh.totalCount !== last.totalCount || fresh.entries.length !== last.entries.length;
    if (grew) await client.cancelQueries({ queryKey: key, exact: true });

    let replaced = false;
    client.setQueryData<InfiniteData<TranscriptResponse, number>>(key, (current) => {
      // Another page arrived while we were asking. It starts where the old last page
      // ended, so growing that page now would show its new entries twice.
      if (current?.pages.at(-1) !== last) return current;
      replaced = true;
      return { ...current, pages: [...current.pages.slice(0, -1), fresh] };
    });
    if (replaced) return;
  }
}

/** An end of the transcript to load from. */
export type TranscriptEnd = "start" | "end";

/** Where the page after the last loaded one starts; undefined at the end. */
export function nextOffset(
  last: TranscriptResponse,
  _pages: TranscriptResponse[],
  offset: number,
): number | undefined {
  // `hasMore` is per page and the transcript may still be growing: go by what we hold.
  const end = offset + last.entries.length;
  return last.entries.length > 0 && end < last.totalCount ? end : undefined;
}

/**
 * Replace the loaded pages with the ones at one end of the transcript, so the latest
 * turns of a long session are one step away rather than behind everything before them.
 *
 * What is loaded stays one contiguous run of pages that grows both ways, so
 * {@link refreshTranscriptTail} works on it unchanged. Its first offset is always a
 * multiple of the page size, which is what lets the page before it be a whole one.
 */
export async function moveTranscriptWindow(
  client: QueryClient,
  key: TranscriptKey,
  to: TranscriptEnd,
): Promise<void> {
  const [, , pageSize, sessionId] = key;
  const read = (offset: number, limit = pageSize) =>
    getSessionTranscript(sessionId, { offset, limit });

  let pageParams = [0];
  if (to === "end") {
    const known = client.getQueryData<InfiniteData<TranscriptResponse, number>>(key);
    const total = known?.pages.at(-1)?.totalCount ?? (await read(0, 1)).totalCount;
    const last = Math.floor(Math.max(total - 1, 0) / pageSize) * pageSize;
    // The last page may hold a single entry, so take the one before it as well.
    pageParams = last > 0 ? [last - pageSize, last] : [0];
  }
  const pages = await Promise.all(pageParams.map((offset) => read(offset)));
  // A page still on its way belongs to the run being replaced.
  await client.cancelQueries({ queryKey: key, exact: true });
  client.setQueryData<InfiniteData<TranscriptResponse, number>>(key, { pages, pageParams });
}

/**
 * Wraps `useInfiniteQuery` over `GET /api/sessions/{id}/transcript`, accumulating
 * disjoint `offset` pages as the reader scrolls.
 *
 * This replaces a viewer that pinned `offset: 0` and grew `limit` instead. That read
 * as incremental — react-query's `placeholderData` kept the old entries on screen —
 * but every "load more" re-fetched the whole prefix from the gateway, so reaching
 * entry 2 000 in pages of 100 moved two hundred thousand entries over the wire. Real
 * paging asks for each block once and lets the cache keep it.
 *
 * The page size is deployment config (`userSettings.transcriptPageSize`).
 *
 * It starts at the beginning of the transcript; `moveTo` starts over from either end.
 */
export function useInfiniteTranscript(sessionId: string) {
  const { transcriptPageSize: pageSize } = useUserSettings();

  const client = useQueryClient();
  /** `moveTo("end")` was the last move: keep up with new entries whatever else is loaded. */
  const [movedToEnd, setMovedToEnd] = useState(false);

  const query = useInfiniteQuery({
    queryKey: transcriptKey(sessionId, pageSize),
    queryFn: ({ pageParam }) =>
      getSessionTranscript(sessionId, { offset: pageParam, limit: pageSize }),
    initialPageParam: 0,
    getNextPageParam: nextOffset,
    getPreviousPageParam: (_first, _pages, offset: number) =>
      offset > 0 ? Math.max(offset - pageSize, 0) : undefined,
    enabled: Boolean(sessionId),
  });

  // The newest answer: earlier pages keep the total as it was when they were read.
  const latest = query.data?.pages.at(-1);
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? [];
  /** Transcript position of `entries[0]`. */
  const start = (query.data?.pageParams[0] as number | undefined) ?? 0;
  const followsEnd = movedToEnd || start > 0;

  const { hasNextPage } = query;
  const loaded = query.data !== undefined;
  /** Resolves to whether the loaded pages were replaced. */
  const moveTo = useCallback(
    async (to: TranscriptEnd) => {
      const there = to === "end" ? loaded && (!hasNextPage || followsEnd) : start === 0;
      if (!there) await moveTranscriptWindow(client, transcriptKey(sessionId, pageSize), to);
      setMovedToEnd(to === "end");
      return !there;
    },
    [client, sessionId, pageSize, loaded, hasNextPage, followsEnd, start],
  );

  return {
    entries,
    start,
    /** The loaded pages reach the end of the transcript and should go on doing so. */
    followsEnd,
    moveTo,
    totalCount: latest?.totalCount ?? 0,
    /** Which store answered — `chunks` is live and still growing, `s3` is finalised. */
    source: latest?.source,
    hasNextPage: query.hasNextPage,
    hasPreviousPage: query.hasPreviousPage,
    fetchNextPage: query.fetchNextPage,
    fetchPreviousPage: query.fetchPreviousPage,
    /** A new object whenever the loaded pages change. */
    loadedPages: query.data,
    isFetching: query.isFetching,
    isFetchingMore: query.isFetchingNextPage || query.isFetchingPreviousPage,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
  };
}
