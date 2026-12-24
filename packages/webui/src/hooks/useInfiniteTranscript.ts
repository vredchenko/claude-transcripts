import {
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
} from "@tanstack/react-query";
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
 */
export function useInfiniteTranscript(sessionId: string) {
  const { transcriptPageSize: pageSize } = useUserSettings();

  const query = useInfiniteQuery<TranscriptResponse>({
    queryKey: transcriptKey(sessionId, pageSize),
    queryFn: ({ pageParam }) =>
      getSessionTranscript(sessionId, { offset: pageParam as number, limit: pageSize }),
    initialPageParam: 0,
    // `hasMore` is per-page and the gateway also reports `totalCount`; count what we
    // hold rather than trusting a flag computed against a corpus that may still be
    // growing under a live session.
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((n, p) => n + p.entries.length, 0);
      if (lastPage.entries.length === 0) return undefined;
      return loaded < lastPage.totalCount ? loaded : undefined;
    },
    enabled: Boolean(sessionId),
  });

  // The newest answer: earlier pages keep the total as it was when they were read.
  const latest = query.data?.pages.at(-1);
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? [];

  return {
    entries,
    totalCount: latest?.totalCount ?? 0,
    /** Which store answered — `chunks` is live and still growing, `s3` is finalised. */
    source: latest?.source,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
  };
}
