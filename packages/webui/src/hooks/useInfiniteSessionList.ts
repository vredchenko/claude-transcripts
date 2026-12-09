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
  const sessions = byStartDesc(query.data?.pages.flatMap((p) => p.sessions) ?? []);
  const totalCount = query.data?.pages[0]?.totalCount ?? 0;

  return {
    sessions,
    totalCount,
    hasNextPage: query.hasNextPage,
    fetchNextPage: query.fetchNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
  };
}
