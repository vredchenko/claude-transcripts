import { byStartDesc } from "@claude-transcripts/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useUserSettings } from "../api/blueprint";
import { listSessions, type SessionsResponse } from "../api/generated";

/**
 * Wraps `useInfiniteQuery` over `GET /api/sessions`, accumulating pages as the
 * reader scrolls. Exposes the loaded sessions, newest start first, and paging controls.
 *
 * The page size is deployment config (`userSettings.sessionListPageSize`), not a
 * constant: it is the one number that trades round trips against time-to-first-row,
 * and the right answer depends on the corpus and the machine serving it.
 *
 * `params` are forwarded to the gateway rather than applied to the accumulated pages:
 * a filter over what happens to be loaded would narrow the first page and let the next
 * one arrive unfiltered underneath it, and `totalCount` would still count the corpus.
 * They are part of the query key, so changing one starts a fresh list.
 */
export function useInfiniteSessionList(
  params?: {
    from?: string;
    to?: string;
    cwd?: string;
    model?: string;
    hostname?: string;
    source?: string;
  },
  { enabled = true }: { enabled?: boolean } = {},
) {
  const { sessionListPageSize: pageSize } = useUserSettings();

  const query = useInfiniteQuery<SessionsResponse>({
    // The page size is part of the identity of these pages: changing it must start a
    // fresh list rather than append differently-sized pages onto the cached ones.
    queryKey: ["/api/sessions", "infinite", pageSize, params],
    queryFn: ({ pageParam }) =>
      listSessions({ limit: pageSize, skip: pageParam as number, ...params }),
    initialPageParam: 0,
    enabled,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((n, p) => n + p.sessions.length, 0);
      return loaded < lastPage.totalCount ? loaded : undefined;
    },
  });

  // The gateway pages by most recent activity; the list reads by start. Sorting the
  // loaded rows can still let a long-running session from an earlier page boundary
  // arrive late, as the day grouping before it could.
  //
  // Keyed by id because a session that becomes active while pages are loading moves to
  // the front and pushes another across a page boundary, which then arrives twice.
  const byId = new Map(query.data?.pages.flatMap((p) => p.sessions).map((s) => [s.sessionId, s]));
  const sessions = byStartDesc([...byId.values()]);
  const totalCount = query.data?.pages.at(-1)?.totalCount ?? 0;

  return {
    sessions,
    totalCount,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    isPending: query.isPending,
    // A failed background refresh is not one: the rows on screen are still good.
    isError: query.isError && !query.isRefetchError,
    dataUpdatedAt: query.dataUpdatedAt,
    error: query.error,
  };
}
