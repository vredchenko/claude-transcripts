/**
 * Sessions as one flat table, newest start first, with infinite scroll.
 *
 * Columns: when (start → end on top; status, total and active time below; activity
 * strip under that) | project+host+cwd | activity (model; turns, tools, tokens, errors) |
 * id+copy+data links. A live session's whole row is tinted and edged in the live colour.
 *
 * A cell that holds several figures lays them out on a sub-grid shared with its column
 * header, so each figure has a header label of its own: the place a per-metric sort
 * will attach (`data-metric`).
 *
 * The per-day figures that day headers used to show are on the calendar's day headers.
 * Below `md` the grid gives way to a compact two-line row (see `CompactRow`).
 */
import {
  alpha,
  Box,
  Collapse,
  IconButton,
  Stack,
  type SxProps,
  type Theme,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { SessionSummary } from "../../api/generated";
import {
  durationSplitLabel,
  formatCompact,
  formatCount,
  formatDuration,
  formatTimestamp,
  modelsLabel,
  projectName,
  rowTime,
  statusTime,
  totalTools,
  wallClockMs,
} from "../../format";
import { toInterval } from "../../sessions-view";
import { MONO } from "../../theme";
import { SessionIdCopy, SessionLinksButton } from "../SessionIdentity";
import { StatusChip } from "../StatusChip";
import { ActivityStrip } from "./ActivityStrip";
import { SessionRowDetails } from "./SessionRowDetails";

/**
 * The row's columns: when | project · host | activity | session. When and Activity are
 * as wide as their sub-columns and no wider; Project · Host takes all the slack, since
 * it is the one cell whose text gets cut off.
 */
const GRID_TEMPLATE = "280px minmax(110px, 1fr) 216px 156px";

/** Sub-columns of the When cell: start → end on top; status, total, active below. */
const WHEN_TOP = "128px 14px 128px";
const WHEN_BOTTOM = "92px 68px 68px";
/** Sub-columns of the Activity cell's figures: turns, tools, tokens, errors. */
const ACTIVITY_FIGURES = "56px 56px 64px 40px";

const FIGURE_SX = { fontFamily: MONO, fontSize: 12 } as const;

/**
 * Below this width the Project · Host cell drops the working directory and moves the
 * host onto its line, where it has the cell's whole width instead of what the project
 * name leaves. The directory is still the project name's tooltip.
 */
const NARROW = "@media (max-width: 1099.95px)";
const WIDE = "@media (min-width: 1100px)";

/**
 * Failed tool calls/**
 * Failed tool calls, as a link to the session. A real link (not just the row's click
 * handler) so it can be opened in a new tab and is reachable by keyboard.
 */
function ErrorCount({ sessionId, count }: { sessionId: string; count: number }) {
  return (
    <Tooltip
      title={`${formatCount(count)} failed tool call${count === 1 ? "" : "s"}: open the session`}
    >
      <Link
        to="/sessions/$id"
        params={{ id: sessionId }}
        onClick={(e) => e.stopPropagation()}
        style={{ textDecoration: "none" }}
      >
        <Box component="span" sx={{ color: "error.main", fontWeight: 600 }}>
          {formatCount(count)}
        </Box>
      </Link>
    </Tooltip>
  );
}

/** "@ host", truncated, with the full name in a tooltip. */
function HostLabel({ hostname, sx }: { hostname: string; sx?: SxProps<Theme> }) {
  return (
    <Tooltip title={`Host: ${hostname}`}>
      <Typography variant="caption" color="textSecondary" noWrap sx={sx}>
        @ {hostname}
      </Typography>
    </Tooltip>
  );
}

/**
 * When: start → end on the top line; status, total (wall-clock) and active time on the
 * line below; the activity strip under both, drawn the way the calendar draws its bars.
 */
function WhenCell({ s, now }: { s: SessionSummary; now: number }) {
  const wallMs = wallClockMs(s, now);
  const interval = toInterval(s, now);
  const end = statusTime(s);
  const split = durationSplitLabel(wallMs, s.activeMs);
  return (
    <Stack spacing={0.5} sx={{ minWidth: 0 }}>
      <Box sx={{ display: "grid", gridTemplateColumns: WHEN_TOP, alignItems: "baseline" }}>
        <TimeCell iso={s.startTimestamp ?? s.timestamp} now={now} />
        <Typography variant="body2" color="textDisabled" sx={{ fontSize: 12 }}>
          →
        </Typography>
        <TimeCell iso={end?.iso} now={now} provisional={end?.label === "last write"} />
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: WHEN_BOTTOM, alignItems: "center" }}>
        <StatusChip status={s.status} />
        <Tooltip title={split}>
          <Typography variant="body2" noWrap sx={FIGURE_SX}>
            {formatDuration(wallMs)}
          </Typography>
        </Tooltip>
        <Tooltip title={split}>
          <Typography variant="body2" noWrap sx={FIGURE_SX}>
            {formatDuration(s.activeMs)}
          </Typography>
        </Tooltip>
      </Box>
      {interval && interval.end > interval.start && (
        <ActivityStrip
          session={s}
          from={interval.start}
          to={interval.end}
          sx={{ height: 6, width: "100%" }}
        />
      )}
    </Stack>
  );
}

/** Activity: the model on top, then turns, tool calls, tokens and failed calls. */
function ActivityCell({ s }: { s: SessionSummary }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="textSecondary" noWrap sx={{ display: "block" }}>
        {modelsLabel(s)}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: ACTIVITY_FIGURES, alignItems: "baseline" }}>
        <Typography variant="body2" noWrap sx={FIGURE_SX}>
          {formatCount(s.promptCount)}
        </Typography>
        <Typography variant="body2" noWrap sx={FIGURE_SX}>
          {formatCount(totalTools(s.toolCounts))}
        </Typography>
        {s.tokenUsage ? (
          <Tooltip title={`${formatCount(s.tokenUsage.total)} tokens`}>
            <Typography variant="body2" noWrap sx={FIGURE_SX}>
              {formatCompact(s.tokenUsage.total)}
            </Typography>
          </Tooltip>
        ) : (
          <Typography variant="body2" noWrap sx={FIGURE_SX}>
            —
          </Typography>
        )}
        <Typography variant="body2" noWrap sx={FIGURE_SX}>
          {s.errorCount > 0 ? <ErrorCount sessionId={s.sessionId} count={s.errorCount} /> : ""}
        </Typography>
      </Box>
    </Box>
  );
}

/**
 * Start or end time for a row. An end that is only the last write so far (a live or
 * abandoned session has no clean exit) is dimmed, and its tooltip says so.
 */
function TimeCell({
  iso,
  now,
  provisional,
}: {
  iso: string | undefined;
  now: number;
  provisional?: boolean;
}) {
  return (
    <Tooltip title={provisional ? `Last write: ${formatTimestamp(iso)}` : formatTimestamp(iso)}>
      <Typography
        variant="body2"
        noWrap
        sx={{
          fontFamily: MONO,
          fontSize: 12,
          color: provisional ? "text.disabled" : undefined,
        }}
      >
        {rowTime(iso, now)}
      </Typography>
    </Tooltip>
  );
}

/** The chevron that opens a row's details panel. */
function ExpandButton({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  return (
    <Tooltip title={expanded ? "Hide details" : "Show details"}>
      <IconButton
        size="small"
        aria-label={expanded ? "Hide details" : "Show details"}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        sx={{
          width: 24,
          height: 24,
          fontSize: 12,
          transition: "transform 150ms",
          transform: expanded ? "rotate(180deg)" : undefined,
        }}
      >
        ▾
      </IconButton>
    </Tooltip>
  );
}

/**
 * A session on a narrow screen, in two lines:
 *
 *   Mon 7 Dec 13:55  atlas            ● live  ⋯ ▾
 *                    35m · 4.2M tokens · 3 turns · @ build-agent-01
 *
 * The grid stacked its cells into a centred column a whole screen tall per session,
 * so a phone showed one or two sessions at a time. This keeps what you scan for —
 * when, which project, whether it's still going — on the first line, and the size of
 * it on the second; the rest is in the details panel or on the detail page.
 */
function CompactRow({
  s,
  now,
  expanded,
  onToggle,
}: {
  s: SessionSummary;
  now: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const facts = [
    formatDuration(s.durationMs),
    s.tokenUsage ? `${formatCompact(s.tokenUsage.total)} tokens` : null,
    `${formatCount(s.promptCount)} turn${s.promptCount === 1 ? "" : "s"}`,
    s.errorCount > 0 ? `${formatCount(s.errorCount)} err` : null,
    s.hostname ? `@ ${s.hostname}` : null,
  ].filter(Boolean);
  return (
    <Box
      sx={{
        display: { xs: "grid", md: "none" },
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        columnGap: 1,
        alignItems: "center",
      }}
    >
      <Typography variant="body2" noWrap sx={{ fontFamily: MONO, fontSize: 12 }}>
        {rowTime(s.startTimestamp ?? s.timestamp, now)}
      </Typography>
      <Typography
        variant="body2"
        noWrap
        sx={{ fontWeight: 600, color: theme.palette.primary.main, minWidth: 0 }}
      >
        {projectName(s.cwd)}
      </Typography>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
        <StatusChip status={s.status} />
        <SessionLinksButton session={s} />
        <ExpandButton expanded={expanded} onToggle={onToggle} />
      </Stack>
      <Typography
        variant="caption"
        color="textSecondary"
        noWrap
        sx={{ gridColumn: "2 / -1", minWidth: 0 }}
      >
        {facts.join(" · ")}
      </Typography>
    </Box>
  );
}

function SessionRow({ s, now }: { s: SessionSummary; now: number }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);
  const toggle = () => setExpanded((x) => !x);
  const live = s.status === "running";
  const liveTint = alpha(theme.palette.success.main, 0.07);
  return (
    <>
      <Box
        data-testid="session-row"
        data-status={s.status}
        aria-expanded={expanded}
        onClick={() => navigate({ to: "/sessions/$id", params: { id: s.sessionId } })}
        sx={{
          px: 1.5,
          py: 1,
          cursor: "pointer",
          textDecoration: "none",
          color: "text.primary",
          borderBottom: 1,
          borderColor: "divider",
          // A live session stands out across the whole row: an edge in the live colour
          // and a faint wash of it, kept under hover so the row still answers the pointer.
          borderLeft: 3,
          borderLeftColor: live ? "success.main" : "transparent",
          bgcolor: live ? liveTint : undefined,
          "&:hover": {
            bgcolor: live ? alpha(theme.palette.success.main, 0.12) : "action.hover",
          },
        }}
      >
        <CompactRow s={s} now={now} expanded={expanded} onToggle={toggle} />
        <Box
          sx={{
            display: { xs: "none", md: "grid" },
            gridTemplateColumns: GRID_TEMPLATE,
            gap: 1.5,
            alignItems: "center",
          }}
        >
          <WhenCell s={s} now={now} />

          {/* Project + host + cwd; below 1100px, project over host */}
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", minWidth: 0 }}>
              <Tooltip title={s.cwd}>
                <Typography
                  variant="body2"
                  noWrap
                  sx={{
                    fontWeight: 600,
                    color: theme.palette.primary.main,
                    flexShrink: 0,
                    maxWidth: "70%",
                    [NARROW]: { maxWidth: "100%", flexShrink: 1 },
                  }}
                >
                  {projectName(s.cwd)}
                </Typography>
              </Tooltip>
              {s.hostname && (
                <HostLabel
                  hostname={s.hostname}
                  sx={{ minWidth: 0, [NARROW]: { display: "none" } }}
                />
              )}
            </Stack>
            <Tooltip title={s.cwd}>
              <Typography
                variant="caption"
                color="textSecondary"
                sx={{
                  fontFamily: MONO,
                  fontSize: 10,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  display: "block",
                  [NARROW]: { display: "none" },
                }}
              >
                {s.cwd}
              </Typography>
            </Tooltip>
            {s.hostname && (
              <HostLabel
                hostname={s.hostname}
                sx={{ display: "block", minWidth: 0, [WIDE]: { display: "none" } }}
              />
            )}
          </Box>

          <ActivityCell s={s} />

          {/* Session id + copy + data links */}
          <Stack direction="row" spacing={0.25} sx={{ alignItems: "center", justifySelf: "end" }}>
            <SessionIdCopy sessionId={s.sessionId} />
            <SessionLinksButton session={s} />
            <ExpandButton expanded={expanded} onToggle={toggle} />
          </Stack>
        </Box>
      </Box>
      <Collapse in={expanded} unmountOnExit>
        <SessionRowDetails s={s} />
      </Collapse>
    </>
  );
}

/**
 * Column header bar.
 *
 * Each figure in a multi-figure cell gets its own label, on the same sub-grid as the
 * cell, so it sits over the figure it names. The labels are inert for now: the list has
 * one order, newest start first. They carry `data-metric` for the sort that will
 * attach to them.
 */
export function SessionsListHeader() {
  return (
    <Box
      sx={{
        display: { xs: "none", md: "grid" },
        gridTemplateColumns: GRID_TEMPLATE,
        alignItems: "end",
        gap: 1.5,
        px: 1.5,
        // Matches the rows' left edge, which leaves room for the live marker.
        borderLeft: 3,
        borderLeftColor: "transparent",
        py: 0.75,
        borderBottom: 2,
        borderBottomColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      <Box>
        <Box sx={{ display: "grid", gridTemplateColumns: WHEN_TOP }}>
          <HeaderLabel metric="start">Start</HeaderLabel>
          <span />
          <HeaderLabel metric="end">End</HeaderLabel>
        </Box>
        <Box sx={{ display: "grid", gridTemplateColumns: WHEN_BOTTOM }}>
          <HeaderLabel metric="status">Status</HeaderLabel>
          <HeaderLabel metric="total">Total</HeaderLabel>
          <HeaderLabel metric="active">Active</HeaderLabel>
        </Box>
      </Box>
      <HeaderLabel>Project · Host</HeaderLabel>
      <Box>
        <HeaderLabel metric="model">Model</HeaderLabel>
        <Box sx={{ display: "grid", gridTemplateColumns: ACTIVITY_FIGURES }}>
          <HeaderLabel metric="turns">Turns</HeaderLabel>
          <HeaderLabel metric="tools">Tools</HeaderLabel>
          <HeaderLabel metric="tokens">Tokens</HeaderLabel>
          <HeaderLabel metric="errors">Errors</HeaderLabel>
        </Box>
      </Box>
      <HeaderLabel align="right">Session</HeaderLabel>
    </Box>
  );
}

function HeaderLabel({
  children,
  align,
  metric,
}: {
  children: React.ReactNode;
  align?: "right";
  /** The figure this label names, for the per-metric sort to come. */
  metric?: string;
}) {
  return (
    <Typography
      variant="caption"
      color="textSecondary"
      data-metric={metric}
      sx={{ display: "block", textAlign: align, lineHeight: 1.5 }}
    >
      {children}
    </Typography>
  );
}

export function SessionsList({
  sessions,
  now,
}: {
  /** Newest start first. */
  sessions: SessionSummary[];
  now: number;
}) {
  return (
    <Box
      data-testid="sessions-list"
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}
    >
      {sessions.map((s) => (
        <SessionRow key={s.sessionId} s={s} now={now} />
      ))}
    </Box>
  );
}
