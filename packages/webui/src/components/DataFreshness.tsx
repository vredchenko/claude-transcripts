import { formatAgo, formatTimestamp } from "@claude-transcripts/ui";
import { Box, CircularProgress, IconButton, Tooltip, Typography } from "@mui/material";
import { notifyManager, useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/** How often the "loaded … ago" label re-reads the clock. */
const TICK_MS = 15_000;

/**
 * The newest successful fetch among the queries on screen. Inactive queries (a page you
 * navigated away from) don't count: their age says nothing about what you're looking at.
 *
 * Read as an external store, the way react-query's own `useIsFetching` reads the cache.
 * The cache notifies synchronously, and one of the things it announces is a query being
 * created — which happens while the component that asked for it is rendering. Setting
 * state straight from that callback updates this component in the middle of another
 * one's render, which React reports as an error. `batchCalls` hands the notification to
 * react-query's scheduler instead, so it arrives after the render that caused it.
 */
function useLastLoaded(): number | undefined {
  const cache = useQueryClient().getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => cache.subscribe(notifyManager.batchCalls(onChange)),
    [cache],
  );
  const read = useCallback(() => {
    let newest = 0;
    for (const q of cache.getAll()) {
      if (q.getObserversCount() > 0 && q.state.dataUpdatedAt > newest) {
        newest = q.state.dataUpdatedAt;
      }
    }
    return newest || undefined;
  }, [cache]);
  return useSyncExternalStore(subscribe, read);
}

/**
 * "loaded 2m ago" and a refresh button, for the header.
 *
 * The list, a session and search results are fetched once and then held (a 30s stale
 * time, no refetch on focus), so a page left open quietly goes out of date. This says
 * how old it is and refetches everything on screen in one click, without a full reload.
 */
export function DataFreshness() {
  const client = useQueryClient();
  const fetching = useIsFetching() > 0;
  const lastLoaded = useLastLoaded();
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.25 }}>
      {lastLoaded !== undefined && (
        <Tooltip title={`Data loaded ${formatTimestamp(new Date(lastLoaded).toISOString())}`}>
          <Typography
            variant="caption"
            color="textSecondary"
            noWrap
            sx={{ display: { xs: "none", md: "block" } }}
          >
            loaded {formatAgo(lastLoaded, Math.max(now, lastLoaded))}
          </Typography>
        </Tooltip>
      )}
      <Tooltip title="Refresh">
        <span>
          <IconButton
            size="small"
            color="inherit"
            aria-label="Refresh data"
            disabled={fetching}
            onClick={() => client.invalidateQueries({ refetchType: "active" })}
            sx={{ width: 30, height: 30 }}
          >
            {fetching ? <CircularProgress size={14} color="inherit" /> : "⟳"}
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  );
}
