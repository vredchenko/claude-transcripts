/**
 * `/search` — the full results page.
 *
 * One card per session, whatever matched in it (`groupBySession`): first the sessions
 * where the words were said, each match a link to that place in the transcript, then the
 * ones that only matched on a field such as the project directory.
 */

import {
  EmptyState,
  formatCount,
  Loading,
  MONO,
  projectName,
  SearchResult,
} from "@claude-transcripts/ui";
import {
  Box,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Pagination,
  Select,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { Link, useNavigate, useSearch as useRouterSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { getSearchQueryKey, useSearch } from "../api/generated";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  type FilterKey,
  groupBySession,
  PAGE_SIZE,
  pageCount,
  pageNumber,
  type SearchRouteSearch,
  type SessionResult,
  toSearchParams,
} from "../search-query";

export type { SearchRouteSearch };

const FILTERS = [
  { key: "cwd", label: "Project", format: projectName },
  { key: "model", label: "Model" },
  { key: "hostname", label: "Host" },
  { key: "source", label: "Source" },
] as const;

/** One heading and its results; nothing at all when there are none. */
function ResultSection({
  title,
  groups,
  query,
  now,
  expanded,
}: {
  title: string;
  groups: SessionResult[];
  query: string;
  now: number;
  expanded?: boolean;
}) {
  if (groups.length === 0) return null;
  return (
    <Box component="section" aria-label={title}>
      <Typography variant="overline" color="textSecondary">
        {title}
      </Typography>
      <Stack spacing={1.5}>
        {groups.map((g) => (
          <SearchResult
            key={g.session.sessionId}
            {...g}
            query={query}
            now={now}
            expanded={expanded}
          />
        ))}
      </Stack>
    </Box>
  );
}

export function SearchResultsPage() {
  const routeSearch = useRouterSearch({ from: "/search" }) as SearchRouteSearch;
  const navigate = useNavigate();
  const theme = useTheme();

  const q = (routeSearch.q ?? "").trim();
  useDocumentTitle(q ? `"${q}" · Search` : "Search");
  const page = pageNumber(routeSearch);
  const params = toSearchParams(routeSearch, PAGE_SIZE);

  const { data, isPending, isFetching } = useSearch(params, {
    query: {
      queryKey: getSearchQueryKey(params),
      placeholderData: (prev) => prev,
      enabled: q.length > 0,
    },
  });

  const setParam = (key: FilterKey | "q" | "session", value: string) =>
    navigate({
      to: "/search",
      search: (old: SearchRouteSearch) => ({ ...old, [key]: value || undefined, page: undefined }),
    });

  const groups = useMemo(() => groupBySession(data), [data]);

  if (!q) {
    return <EmptyState>Type a query in the search box to explore the corpus.</EmptyState>;
  }
  if (isPending) return <Loading label="Searching…" />;
  if (data && !data.enabled) {
    return <EmptyState>Search is unavailable — Meilisearch isn't configured.</EmptyState>;
  }

  const totals = data?.totals ?? { sessions: 0, turns: 0 };
  const facets = data?.facets;
  const pages = pageCount(totals, PAGE_SIZE);
  const activeFilters = FILTERS.filter((f) => routeSearch[f.key]);

  const now = Date.now();
  const inConversations = groups.filter((g) => g.turns.length > 0);
  const byField = groups.filter((g) => g.turns.length === 0);

  return (
    <Box>
      {/* Header */}
      <Stack
        direction="row"
        sx={{
          alignItems: "baseline",
          justifyContent: "space-between",
          mb: 0.5,
          flexWrap: "wrap",
          gap: 1,
        }}
      >
        <Typography variant="h6">
          Results for <Chip size="small" label={q} sx={{ fontFamily: MONO }} />
        </Typography>
        <Link
          to="/"
          style={{ color: theme.palette.primary.main, textDecoration: "none", fontSize: 13 }}
        >
          ↩ narrow the list instead
        </Link>
      </Stack>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 2 }}>
        about {formatCount(totals.turns)} match{totals.turns === 1 ? "" : "es"}{" "}
        {routeSearch.session
          ? "in this session"
          : `in conversations · ${formatCount(totals.sessions)} session${
              totals.sessions === 1 ? "" : "s"
            } matched by project, model, host or tool`}
        {isFetching ? " · updating…" : ""}
      </Typography>

      {/* Filters */}
      <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", mb: 2 }}>
        {FILTERS.map((f) => {
          const options = facets?.[f.key] ?? [];
          if (options.length === 0) return null;
          const current = routeSearch[f.key] ?? "";
          return (
            <FormControl key={f.key} size="small" sx={{ minWidth: 160 }}>
              <InputLabel id={`filter-${f.key}`}>{f.label}</InputLabel>
              <Select
                labelId={`filter-${f.key}`}
                label={f.label}
                value={current}
                onChange={(e) => setParam(f.key, String(e.target.value))}
              >
                <MenuItem value="">
                  <em>Any</em>
                </MenuItem>
                {options.map((o) => (
                  <MenuItem key={o} value={o}>
                    {"format" in f && f.format ? f.format(o) : o}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          );
        })}
        {routeSearch.session && (
          <Chip
            size="small"
            color="primary"
            variant="outlined"
            label={`in session ${routeSearch.session.slice(0, 8)}`}
            onDelete={() => setParam("session", "")}
            sx={{ alignSelf: "center" }}
          />
        )}
        {activeFilters.map((f) => (
          <Chip
            key={`clear-${f.key}`}
            size="small"
            label={`${f.label}: ${routeSearch[f.key]}`}
            onDelete={() => setParam(f.key, "")}
            sx={{ alignSelf: "center" }}
          />
        ))}
      </Stack>

      {groups.length === 0 ? (
        <EmptyState title="No matches">
          {routeSearch.session
            ? "Nothing in this session for that query."
            : "No results for that query."}
        </EmptyState>
      ) : (
        <Stack spacing={3}>
          <ResultSection
            title="In conversations"
            groups={inConversations}
            query={q}
            now={now}
            expanded={routeSearch.session !== undefined}
          />
          <ResultSection
            title="Matched by project, model, host or tool"
            groups={byField}
            query={q}
            now={now}
          />
          {pages > 1 && (
            <Pagination
              count={pages}
              page={page}
              onChange={(_, next) =>
                navigate({
                  to: "/search",
                  search: (old: SearchRouteSearch) => ({
                    ...old,
                    page: next === 1 ? undefined : next,
                  }),
                })
              }
              sx={{ alignSelf: "center" }}
            />
          )}
        </Stack>
      )}
    </Box>
  );
}
