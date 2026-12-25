/**
 * One session in the search results: which session it is, then what matched in it.
 *
 * A project's sessions share a directory, a host and usually a model, so the header
 * leads with what differs: when it ran and the prompt it was opened with. Under it,
 * each match is one link that opens the session at that turn.
 */

import { Box, Button, Chip, Stack, Tooltip, Typography } from "@mui/material";
import { useState } from "react";
import { appHref, useUiBridge } from "../../bridge";
import {
  clockTime,
  durationSplitLabel,
  formatAgo,
  formatCompact,
  formatCount,
  formatDuration,
  formatTimestamp,
  modelsLabel,
  projectName,
  roleLabel,
  rowTime,
  totalTools,
  wallClockMs,
} from "../../format";
import { MONO } from "../../theme";
import type { SearchedSession, SearchedTurn } from "../../types";
import { MarkedSnippet } from "../HighlightedText";
import { StatusChip } from "../StatusChip";
import { SessionIdCopy } from "../sessions/SessionIdentity";

/** Matches shown before the rest wait behind a button, so one session can't fill the page. */
const SHOWN_TURNS = 3;

/** Lines of a match shown. The snippet is cropped around the match, which stays in view. */
const SNIPPET_LINES = 3;

/** How the index's field names read to a person. */
const MATCHED_FIELD: Record<string, string> = {
  cwd: "project",
  endReason: "end reason",
  hostname: "host",
};

const clamp = (lines: number) =>
  ({
    display: "-webkit-box",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: lines,
    overflow: "hidden",
    overflowWrap: "anywhere",
  }) as const;

function counted(n: number, noun: string): string {
  return `${formatCount(n)} ${noun}${n === 1 ? "" : "s"}`;
}

/** The session's size and setting, on one line that wraps. */
function Facts({ s, now }: { s: SearchedSession; now: number }) {
  const wallMs = wallClockMs(s, now);
  const tools = totalTools(s.toolCounts);
  const duration = [
    wallMs ? formatDuration(wallMs) : null,
    s.activeMs ? `${formatDuration(s.activeMs)} active` : null,
  ].filter(Boolean);
  const rest = [
    counted(s.promptCount, "prompt"),
    tools > 0 ? counted(tools, "tool call") : null,
    s.tokenUsage ? `${formatCompact(s.tokenUsage.total)} tokens` : null,
    s.errorCount > 0 ? counted(s.errorCount, "error") : null,
    s.model ? modelsLabel(s) : null,
    s.hostname ? `@ ${s.hostname}` : null,
  ].filter(Boolean);
  return (
    <Typography variant="caption" color="textSecondary" component="div">
      {duration.length > 0 && (
        <>
          <Tooltip title={durationSplitLabel(wallMs, s.activeMs)}>
            <span>{duration.join(", ")}</span>
          </Tooltip>
          {" · "}
        </>
      )}
      {rest.join(" · ")}
    </Typography>
  );
}

function TurnLink({ s, turn, query }: { s: SearchedSession; turn: SearchedTurn; query: string }) {
  const { Link } = useUiBridge();
  return (
    <Box
      data-testid="search-turn-result"
      sx={{
        borderTop: 1,
        borderColor: "divider",
        "& a": { display: "block", color: "inherit", textDecoration: "none" },
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      <Link href={appHref.session(s.sessionId, { q: query, entry: turn.entryIndex })}>
        <Stack direction="row" spacing={1.5} sx={{ px: 1.5, py: 1, alignItems: "baseline" }}>
          <Box sx={{ width: { xs: 76, sm: 96 }, flexShrink: 0 }}>
            <Typography variant="caption" component="div" sx={{ fontWeight: 700 }}>
              {roleLabel(turn.role)}
            </Typography>
            <Typography
              variant="caption"
              component="div"
              color="textSecondary"
              title={formatTimestamp(turn.timestamp)}
              sx={{ fontFamily: MONO, fontSize: 11 }}
            >
              {clockTime(turn.timestamp, s.startTimestamp ?? s.timestamp)}
            </Typography>
          </Box>
          <Typography variant="body2" sx={{ minWidth: 0, ...clamp(SNIPPET_LINES) }}>
            <MarkedSnippet snippet={turn.snippet} />
          </Typography>
        </Stack>
      </Link>
    </Box>
  );
}

export function SearchResult({
  session: s,
  turns = [],
  matchedIn = [],
  query,
  now,
  expanded = false,
}: {
  session: SearchedSession;
  /** The turns that matched, best first. */
  turns?: SearchedTurn[];
  /** Which of the session's own fields matched: `cwd`, `model`, `hostname`, `tools`, … */
  matchedIn?: string[];
  query: string;
  now: number;
  /** Start with every match listed: the page is about this one session. */
  expanded?: boolean;
}) {
  const { Link } = useUiBridge();
  const [showAll, setShowAll] = useState(expanded);
  const shown = showAll ? turns : turns.slice(0, SHOWN_TURNS);
  const hidden = turns.length - shown.length;
  const startedAt = s.startTimestamp ?? s.timestamp;
  const started = Date.parse(startedAt);
  const best = turns[0];

  return (
    <Box
      data-testid="search-result"
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}
    >
      <Stack spacing={0.5} sx={{ px: 1.5, py: 1.25 }}>
        <Stack
          direction="row"
          sx={{ alignItems: "center", flexWrap: "wrap", columnGap: 1.5, rowGap: 0.5 }}
        >
          <Tooltip title={s.cwd}>
            <Typography
              component="span"
              variant="body2"
              sx={{ fontWeight: 600, color: "primary.main", overflowWrap: "anywhere" }}
            >
              {projectName(s.cwd)}
            </Typography>
          </Tooltip>
          <Typography
            component="span"
            variant="body2"
            title={formatTimestamp(startedAt)}
            sx={{ fontFamily: MONO, fontSize: 12 }}
          >
            {rowTime(startedAt, now)}
            {!Number.isNaN(started) && (
              <Box component="span" sx={{ color: "text.secondary" }}>
                {" "}
                · {formatAgo(started, now)}
              </Box>
            )}
          </Typography>
          <StatusChip status={s.status} />
          {matchedIn.map((field) => (
            <Chip
              key={field}
              size="small"
              variant="outlined"
              color="warning"
              label={`matched ${MATCHED_FIELD[field] ?? field}`}
              sx={{ height: 18, fontSize: 10 }}
            />
          ))}
          <Box sx={{ ml: "auto" }}>
            <SessionIdCopy sessionId={s.sessionId} />
          </Box>
        </Stack>
        <Box
          sx={{
            "& a": { color: "text.primary", textDecoration: "none" },
            "& a:hover": { textDecoration: "underline" },
          }}
        >
          {/* Opens at the best match, like the match itself. A session that matched on its
              own fields has no place in the transcript to go to, and opens at the top. */}
          <Link
            href={appHref.session(
              s.sessionId,
              best ? { q: query, entry: best.entryIndex } : undefined,
            )}
          >
            <Typography component="span" sx={{ fontWeight: 600, ...clamp(2) }}>
              {s.firstPrompt ?? "No opening prompt recorded"}
            </Typography>
          </Link>
        </Box>
        <Facts s={s} now={now} />
      </Stack>
      {shown.map((turn, i) => (
        <TurnLink key={turn.entryIndex ?? `n${i}`} s={s} turn={turn} query={query} />
      ))}
      {hidden > 0 && (
        <Box sx={{ borderTop: 1, borderColor: "divider", px: 1, py: 0.25 }}>
          <Button size="small" onClick={() => setShowAll(true)}>
            Show {formatCount(hidden)} more in this session
          </Button>
        </Box>
      )}
    </Box>
  );
}
