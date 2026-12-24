import { Box, CircularProgress, IconButton, Tooltip, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { formatAgo, formatTimestamp } from "../../format";

/** How often the "loaded … ago" label re-reads the clock. */
const TICK_MS = 15_000;

export interface DataFreshnessProps {
  /** When the newest data on screen was loaded (epoch ms); none yet hides the label. */
  lastLoaded?: number;
  /** A fetch is in flight: the button spins and can't be pressed. */
  fetching?: boolean;
  /** Refetch everything on screen. */
  onRefresh: () => void;
  /** The time to measure against (epoch ms). Left out, the label follows the clock. */
  now?: number;
}

/**
 * "loaded 2m ago" and a refresh button, for the header.
 *
 * The list and a session refresh as they are recorded, but search results are fetched
 * once and then held, and live refresh can be out of reach (a proxy that buffers it).
 * This says how old the page is and refetches everything on screen in one click, without
 * a full reload.
 * The webui works out `lastLoaded` and `fetching` from its query cache.
 */
export function DataFreshness({
  lastLoaded,
  fetching = false,
  onRefresh,
  now,
}: DataFreshnessProps) {
  const [clock, setClock] = useState(Date.now);

  useEffect(() => {
    if (now !== undefined) return;
    const id = setInterval(() => setClock(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [now]);

  const at = now ?? clock;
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
            loaded {formatAgo(lastLoaded, Math.max(at, lastLoaded))}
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
            onClick={onRefresh}
            sx={{ width: 30, height: 30 }}
          >
            {fetching ? <CircularProgress size={14} color="inherit" /> : "⟳"}
          </IconButton>
        </span>
      </Tooltip>
    </Box>
  );
}
