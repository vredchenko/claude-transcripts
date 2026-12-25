/**
 * The header's omnibox: the app's side of the UI library's `Omnibox`. The library draws
 * the box, its dropdown and its keys; this fetches the search preview, keeps recent and
 * saved searches (localStorage), runs `>` commands with the blueprint's service URLs,
 * and turns what Enter picked into a route.
 */

import { type OmniboxTarget, Omnibox as OmniboxView } from "@claude-transcripts/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useAppBlueprint } from "../api/blueprint";
import { getSearchQueryKey, useSearch } from "../api/generated";
import { addRecentSearch, getRecentSearches, getSavedFilters } from "../omnibox/storage";

const DEBOUNCE_MS = 150;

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
            search: { q: target.q },
          });
          break;
        case "search":
          // Asking again means asking for what is new, and the same query is the same URL:
          // navigating alone would show the cached answer.
          void client.invalidateQueries({ queryKey: getSearchQueryKey() });
          void navigate({ to: "/search", search: { q: target.query } });
          break;
      }
    },
    [client, navigate],
  );

  return (
    <OmniboxView
      query={q}
      onQueryChange={setQ}
      // Only the preview for what's in the box: a stale one would offer the wrong hits.
      results={debounced === q.trim() ? searchData : undefined}
      searching={isFetching || debounced !== q.trim()}
      recentSearches={recentSearches}
      savedFilters={savedFilters}
      onSubmit={onSubmit}
      onCommand={(cmd) => cmd.run({ servicesMenu: model?.servicesMenu })}
    />
  );
}
