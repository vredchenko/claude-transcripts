/**
 * The header's omnibox: the app's side of the UI library's `Omnibox`. The library draws
 * the box, its dropdown and its keys; this fetches the search preview, keeps recent and
 * saved searches (localStorage), runs `>` commands with the blueprint's service URLs,
 * and turns what Enter picked into a route.
 */

import { type OmniboxTarget, Omnibox as OmniboxView } from "@claude-transcripts/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppBlueprint } from "../api/blueprint";
import { getSearchQueryKey, getSearchQueryOptions, useSearch } from "../api/generated";
import { addRecentSearch, getRecentSearches, getSavedFilters } from "../omnibox/storage";

const DEBOUNCE_MS = 150;
/** Matches previewed from the session on screen; the rest are a "see all" away. */
const SESSION_PREVIEW = 5;

export function Omnibox() {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [recentSearches, setRecentSearches] = useState(getRecentSearches);
  const [savedFilters] = useState(getSavedFilters);
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data: model } = useAppBlueprint();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);

  const searchParams = { q: debounced, limit: 8 };
  const { data: searchData, isFetching } = useSearch(searchParams, {
    query: { queryKey: getSearchQueryKey(searchParams), enabled: debounced.length > 0 },
  });

  // On a session's page the box also searches that session alone.
  const sessionId = useMatch({ from: "/sessions/$id", shouldThrow: false })?.params.id;
  const sessionParams = { q: debounced, session: sessionId, limit: SESSION_PREVIEW };
  const { data: sessionData, isFetching: isFetchingSession } = useSearch(sessionParams, {
    query: {
      queryKey: getSearchQueryKey(sessionParams),
      enabled: sessionId !== undefined && debounced.length > 0,
    },
  });

  const onSubmit = useCallback(
    (target: OmniboxTarget) => {
      addRecentSearch(target.query);
      setRecentSearches(getRecentSearches());
      switch (target.kind) {
        case "filter":
          void navigate({ to: "/", search: (old) => ({ ...old, ...target.params }) });
          break;
        case "session":
          void navigate({
            to: "/sessions/$id",
            params: { id: target.sessionId },
            // Within the session on screen, keep how it is being read.
            search: (old) => ({
              ...(target.sessionId === sessionId ? old : {}),
              q: target.q,
              entry: target.entry,
            }),
            // The reader scrolls to the match; see `routeOf` in ui-bridge.tsx.
            resetScroll: target.entry === undefined && target.sessionId !== sessionId,
          });
          break;
        case "find":
          if (sessionId === undefined) break;
          // The index knows which turn matches best, all the words over any of them. With
          // no answer from it, the reader looks for the words itself.
          void client
            .fetchQuery(
              getSearchQueryOptions({
                q: target.query,
                session: sessionId,
                limit: SESSION_PREVIEW,
              }),
            )
            .then((found) => found.turns[0]?.entryIndex)
            .catch(() => undefined)
            .then((entry) =>
              navigate({
                to: "/sessions/$id",
                params: { id: sessionId },
                resetScroll: false,
                search: (old) => ({ ...old, q: target.query, entry }),
              }),
            );
          break;
        case "search":
          void navigate({
            to: "/search",
            search: { q: target.query, session: target.sessionId },
          });
          break;
      }
    },
    [client, navigate, sessionId],
  );

  const settled = debounced === q.trim();
  const session = useMemo(
    () =>
      sessionId === undefined
        ? undefined
        : {
            sessionId,
            results:
              settled && sessionData
                ? { turns: sessionData.turns, total: sessionData.totals.turns }
                : undefined,
          },
    [sessionId, settled, sessionData],
  );

  return (
    <OmniboxView
      query={q}
      onQueryChange={setQ}
      // Only the preview for what's in the box: a stale one would offer the wrong hits.
      results={settled ? searchData : undefined}
      session={session}
      searching={isFetching || isFetchingSession || !settled}
      recentSearches={recentSearches}
      savedFilters={savedFilters}
      onSubmit={onSubmit}
      onCommand={(cmd) => cmd.run({ servicesMenu: model?.servicesMenu })}
    />
  );
}
