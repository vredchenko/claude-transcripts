/**
 * Root route: the session list, in whichever projection you asked for.
 *
 * Two projections: a flat list (the default), newest start first, and a calendar. The
 * list uses infinite scroll; per-day figures live on the calendar's day headers. The
 * calendar scrolls the same way
 * through all of history, or — with `month` set — fetches just that month's range. All URL state is linkable and back-button-navigable.
 */

import {
  BELOW_HEADER_STICKY,
  browserTimeZone,
  dayKey,
  daylightPlace,
  EmptyState,
  ErrorState,
  formatCount,
  Loading,
  monthKey,
  monthWeeks,
  parseDay,
  parseMonth,
  SessionsCalendar,
  SessionsList,
  SessionsListHeader,
} from "@claude-transcripts/ui";
import { Box, Chip, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useNavigate, useSearch as useRouterSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { useUserSettings } from "../api/blueprint";
import { getListSessionsQueryKey, useListSessions } from "../api/generated";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useInfiniteSessionList } from "../hooks/useInfiniteSessionList";
import { useIntersectionObserver } from "../hooks/useIntersectionObserver";

/**
 * How many sessions the calendar will draw for one month. Far above any plausible
 * month and bounded so a pathological range can't ask the gateway for everything.
 */
const CALENDAR_LIMIT = 500;

export type SessionsView = "list" | "calendar";

/** Query-string state this route owns. */
export interface SessionsRouteSearch {
  view?: SessionsView;
  /**
   * Calendar only: `YYYY-MM` narrows it to one month (absent: all of history, loaded as
   * you scroll), and `YYYY-MM-DD` once a day is opened.
   */
  month?: string;
  day?: string;
  /** Filter params. */
  cwd?: string;
  model?: string;
  hostname?: string;
  source?: string;
  from?: string;
  to?: string;
}

/**
 * The filters a chip can show and delete, in the order they appear. `cwd`, `model`,
 * `hostname` and `source` are exact-match query params on `GET /api/sessions`;
 * `from`/`to` narrow it to a range.
 */
const FILTER_KEYS = ["cwd", "model", "hostname", "source", "from", "to"] as const;

const VIEWS: { value: SessionsView; label: string }[] = [
  { value: "list", label: "List" },
  { value: "calendar", label: "Calendar" },
];

export function SessionsListPage() {
  const routeSearch = useRouterSearch({ from: "/" }) as SessionsRouteSearch;
  const navigate = useNavigate();

  const view = routeSearch.view ?? "list";

  // Where the calendar's lanes are shaded for daylight: the configured location, else the
  // browser's time zone's reference point.
  const { location } = useUserSettings();
  const place = useMemo(() => daylightPlace(location, browserTimeZone()), [location]);

  /** The calendar's month, or undefined for the whole history. */
  const monthStart = useMemo(
    () => (routeSearch.month ? parseMonth(routeSearch.month, Date.now()) : undefined),
    [routeSearch.month],
  );
  const calendarMonth = view === "calendar" && monthStart !== undefined;
  /** The list, or the calendar across all of history: both scroll one infinite query. */
  const infinite = view === "list" || (view === "calendar" && monthStart === undefined);
  const daySelected = parseDay(routeSearch.day);
  useDocumentTitle(
    view !== "calendar"
      ? "Sessions"
      : monthStart === undefined
        ? "Calendar"
        : `Calendar · ${new Date(monthStart).toLocaleDateString(undefined, { month: "long", year: "numeric" })}`,
  );

  // ── Filters ─────────────────────────────────────────────────────────────────
  //
  // The four attribute filters go to the gateway, which matches them exactly, rather
  // than being applied to whatever pages happen to be loaded: the list is
  // infinite-scrolled, so a client-side filter would narrow the first page and let
  // the next one arrive unfiltered underneath it. `from`/`to` ride along on the
  // infinite views but not a calendar month, whose range *is* the month it is drawing.
  const filters = useMemo(
    () => ({
      cwd: routeSearch.cwd,
      model: routeSearch.model,
      hostname: routeSearch.hostname,
      source: routeSearch.source,
    }),
    [routeSearch.cwd, routeSearch.model, routeSearch.hostname, routeSearch.source],
  );

  // ── Calendar data ───────────────────────────────────────────────────────────
  const calendarRange = useMemo(() => {
    if (monthStart === undefined) return undefined;
    const weeks = monthWeeks(monthStart);
    const first = weeks[0]?.[0] ?? monthStart;
    const lastDay = weeks[5]?.[6] ?? monthStart;
    const end = new Date(
      new Date(lastDay).getFullYear(),
      new Date(lastDay).getMonth(),
      new Date(lastDay).getDate() + 1,
    ).getTime();
    return { from: new Date(first).toISOString(), to: new Date(end).toISOString() };
  }, [monthStart]);

  const calendarParams = useMemo(
    () => ({
      limit: CALENDAR_LIMIT,
      skip: 0,
      from: calendarRange?.from,
      to: calendarRange?.to,
      ...filters,
    }),
    [calendarRange, filters],
  );

  const calendarQuery = useListSessions(calendarParams, {
    query: {
      queryKey: getListSessionsQueryKey(calendarParams),
      placeholderData: (prev) => prev,
      enabled: calendarMonth,
    },
  });

  // ── List data (infinite scroll; also the all-time calendar) ─────────────────
  const listData = useInfiniteSessionList(
    infinite ? { from: routeSearch.from, to: routeSearch.to, ...filters } : undefined,
    { enabled: infinite },
  );

  const sentinelRef = useIntersectionObserver(
    () => listData.fetchNextPage(),
    // Not while a refresh is running: asking for the next page would cancel it.
    infinite && listData.hasNextPage === true && !listData.isFetching,
  );

  /**
   * One reading of the clock per answer from the webapi. A running session's extent is
   * measured against "now": re-reading the clock inside the layout maths would give a
   * different answer to each component in the same frame, and keeping the reading from
   * when the page opened would put a refreshed session's last write in the future.
   */
  const dataUpdatedAt = calendarMonth ? calendarQuery.dataUpdatedAt : listData.dataUpdatedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: new data is the reason to re-read the clock.
  const now = useMemo(() => Date.now(), [dataUpdatedAt]);

  /** Replace part of the query string, leaving the rest alone. */
  const setSearch = useCallback(
    (next: Partial<SessionsRouteSearch>) =>
      navigate({ to: "/", search: (old: SessionsRouteSearch) => ({ ...old, ...next }) }),
    [navigate],
  );

  // ── Active filter chips ─────────────────────────────────────────────────────
  const activeFilters = FILTER_KEYS.filter((k) => routeSearch[k]);

  // ── Pending / error states ──────────────────────────────────────────────────
  if (infinite && listData.isPending) return <Loading label="Loading sessions…" />;
  if (infinite && listData.isError) return <ErrorState error={listData.error!} />;
  if (calendarMonth && calendarQuery.isPending) return <Loading label="Loading sessions…" />;
  if (calendarMonth && calendarQuery.isLoadingError)
    return <ErrorState error={calendarQuery.error!} />;

  // Counts for whichever query is feeding the page. Only one of the two is enabled at
  // a time, so reading the other reports zero — which is what "N of M shown" did on a
  // filtered calendar.
  const shownCount = calendarMonth
    ? (calendarQuery.data?.sessions.length ?? 0)
    : listData.sessions.length;
  const totalCount = calendarMonth ? (calendarQuery.data?.totalCount ?? 0) : listData.totalCount;

  /** Infinite-scroll footer, shared by the list and the all-time calendar. */
  const scrollFooter = (
    <>
      <div ref={sentinelRef} style={{ height: 1 }} />
      {listData.isFetchingNextPage && (
        <Typography
          variant="caption"
          color="textSecondary"
          sx={{ display: "block", textAlign: "center", py: 2 }}
        >
          Loading more sessions…
        </Typography>
      )}
    </>
  );

  return (
    <Box>
      {/* Toolbar */}
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          justifyContent: "space-between",
          mb: 2,
          flexWrap: "wrap",
          gap: 1,
        }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline" }}>
          <Typography variant="h5">Sessions</Typography>
          <Chip
            size="small"
            label={
              activeFilters.length > 0
                ? `${formatCount(shownCount)} of ${formatCount(totalCount)} shown`
                : calendarMonth
                  ? // A calendar month fetches one month, so its total is the month's, not
                    // the corpus's: say so, or it reads as a different "sessions" count.
                    `${formatCount(totalCount)} this month`
                  : `${formatCount(totalCount)} sessions`
            }
            variant="outlined"
          />
        </Stack>

        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 0.5 }}>
          {/* Active filter chips */}
          {activeFilters.map((key) => (
            <Chip
              key={key}
              size="small"
              label={`${key}: ${routeSearch[key]}`}
              onDelete={() => setSearch({ [key]: undefined })}
            />
          ))}

          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            onChange={(_e, value: SessionsView | null) =>
              value &&
              setSearch({
                view: value === "list" ? undefined : value,
                day: undefined,
                // The calendar opens on all of history; a month is a narrowing you choose.
                month: value === "calendar" ? routeSearch.month : undefined,
              })
            }
            aria-label="session view"
          >
            {VIEWS.map((v) => (
              <ToggleButton key={v.value} value={v.value}>
                {v.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>
      </Stack>

      {/* Calendar renders even with nothing — its month nav must remain reachable. */}
      {view === "calendar" ? (
        <>
          <SessionsCalendar
            sessions={calendarMonth ? (calendarQuery.data?.sessions ?? []) : listData.sessions}
            monthStart={monthStart}
            daySelected={daySelected}
            now={now}
            place={place}
            onMonth={(next) =>
              setSearch({ month: next === undefined ? undefined : monthKey(next), day: undefined })
            }
            onDay={(next) => setSearch({ day: next === undefined ? undefined : dayKey(next) })}
          />
          {!calendarMonth && scrollFooter}
        </>
      ) : listData.sessions.length === 0 ? (
        <EmptyState>
          {activeFilters.length > 0
            ? "No sessions match these filters."
            : "No sessions recorded yet."}
        </EmptyState>
      ) : (
        <>
          <Box sx={{ ...BELOW_HEADER_STICKY, zIndex: 2, bgcolor: "background.default" }}>
            <SessionsListHeader />
          </Box>
          <SessionsList sessions={listData.sessions} now={now} />
          {scrollFooter}
        </>
      )}
    </Box>
  );
}
