import { matchesQuery } from "@claude-transcripts/shared";
import { Box, Button, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { type Ref, useMemo, useState } from "react";
import { formatCount } from "../../format";
import {
  buildTimeline,
  countTurns,
  inOrder,
  isInternal,
  type TranscriptOrder,
  toolNamesById,
} from "../../transcript-timeline";
import type { TranscriptEntry, TranscriptSource } from "../../types";
import { EmptyState } from "../states";
import { TranscriptEntryRow } from "./TranscriptEntryRow";
import { TranscriptTimeline } from "./TranscriptTimeline";

/**
 * Which reader is on screen.
 *
 * `timeline` is the default because it answers the question people open a session
 * with — what was said — and the stored lines mostly don't. `raw` is every line in
 * order, which is what you want when you're debugging the recording rather than
 * reading the session.
 */
export type TranscriptMode = "timeline" | "raw";

/** Where paging stands. The app does the paging; the reader only reports on it. */
export interface TranscriptPaging {
  /** The transcript has entries not loaded yet, before or after the loaded ones. */
  hasNextPage: boolean;
  /** A page is on its way. */
  isFetchingNextPage: boolean;
  /**
   * The app will pull the next page without being asked. False with pages left means
   * the auto-load ceiling stopped it, and the reader offers "Load the rest".
   */
  mayAutoLoad: boolean;
}

/** Does this entry's text contain the query? Drives highlighting and auto-scroll. */
function entryMatches(entry: TranscriptEntry, query: string | undefined): boolean {
  return Boolean(query) && matchesQuery(entry.text ?? "", query ?? "");
}

/**
 * A session's transcript as far as it has loaded: the timeline or the raw lines, the
 * readout above them, and what to do about the rest.
 *
 * Given a `query` — set when the reader arrived from a search result — it also marks
 * the matching terms and opens and scrolls to the first matching entry, and says so
 * when the match isn't among the entries loaded yet.
 */
export function TranscriptReader({
  entries,
  totalCount,
  start = 0,
  source,
  mode,
  order = "oldest",
  query,
  seekMatch = true,
  paging,
  onLoadRest,
  sentinelRef,
}: {
  entries: TranscriptEntry[];
  /** Entries in the whole transcript, loaded or not. */
  totalCount: number;
  /** Transcript position of `entries[0]`; above 0, the entries before it aren't loaded. */
  start?: number;
  source?: TranscriptSource;
  mode: TranscriptMode;
  /** Which end of the transcript is at the top. `entries` is oldest first either way. */
  order?: TranscriptOrder;
  query?: string;
  /** Go to the first match. False once the reader has gone elsewhere by themselves. */
  seekMatch?: boolean;
  paging: TranscriptPaging;
  /** "Load the remaining N entries": lift the auto-load ceiling. */
  onLoadRest?: () => void;
  /** Placed a little before the end; the app loads the next page when it scrolls into view. */
  sentinelRef?: Ref<HTMLDivElement>;
}) {
  const { hasNextPage, isFetchingNextPage, mayAutoLoad } = paging;
  /** Show Claude Code's bookkeeping lines in the timeline's folds. The raw view always does. */
  const [showInternal, setShowInternal] = useState(false);

  /** Transcript position of the first entry containing the query, or -1. */
  const firstMatch = useMemo(() => {
    if (!query || !seekMatch) return -1;
    const i = entries.findIndex((entry) => entryMatches(entry, query));
    return i === -1 ? -1 : start + i;
  }, [entries, query, seekMatch, start]);

  const nodes = useMemo(
    () => buildTimeline(entries, { hideInternal: !showInternal, start }),
    [entries, showInternal, start],
  );
  const internalCount = useMemo(() => entries.filter(isInternal).length, [entries]);
  const toolNames = useMemo(() => toolNamesById(entries), [entries]);

  if (entries.length === 0) {
    return <EmptyState>No transcript stored for this session.</EmptyState>;
  }

  /**
   * What to say when the reader arrived from a search hit and we haven't reached it.
   *
   * "searching…" is only honest while pages are still coming; once the auto-load
   * ceiling stops us the match may well be further in, and saying there is none would
   * be wrong — the button below says how to keep looking.
   */
  const searchStatus =
    isFetchingNextPage || mayAutoLoad
      ? " · searching…"
      : hasNextPage
        ? " · no match yet — load the rest to keep looking"
        : " · no match in this transcript";

  const turns = countTurns(nodes);
  const hiddenInternal = showInternal ? 0 : internalCount;
  const folded = entries.length - turns - hiddenInternal;
  const remaining = Math.max(totalCount - entries.length, 0);
  /** Stopped short of the end because the ceiling was reached, not because we're done. */
  const capped = hasNextPage && !mayAutoLoad && !isFetchingNextPage;
  /** The entries not loaded belong above the ones on screen, rather than below. */
  const restAbove = start > 0 === (order === "oldest") && hasNextPage;
  const loadRest = capped && (
    <Box sx={{ textAlign: "center", ...(restAbove ? { mb: 2 } : { mt: 2 }) }}>
      <Button variant="outlined" onClick={onLoadRest}>
        Load the remaining {formatCount(remaining)} entr{remaining === 1 ? "y" : "ies"}
      </Button>
    </Box>
  );

  return (
    <Box>
      <Stack
        direction="row"
        sx={{
          alignItems: "center",
          justifyContent: "space-between",
          mb: 1,
          flexWrap: "wrap",
          gap: 1,
        }}
      >
        <Typography variant="body2" color="textSecondary">
          {mode === "timeline"
            ? `${formatCount(turns)} turn${turns === 1 ? "" : "s"} · ${formatCount(folded)} line${
                folded === 1 ? "" : "s"
              } folded${hiddenInternal > 0 ? ` · ${formatCount(hiddenInternal)} internal hidden` : ""}`
            : `Showing ${formatCount(entries.length)} of ${formatCount(totalCount)} entries`}
          {/* Which store answered: `chunks` means this is readable mid-session and will
                keep growing; `s3` means the session's finalised transcript. */}
          {source === "chunks" ? " · live from chunks" : " · from stored transcript"}
          {start > 0 && ` · from entry #${formatCount(start)}`}
          {query && seekMatch && firstMatch === -1 && searchStatus}
        </Typography>
        {mode === "timeline" && internalCount > 0 && (
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={showInternal}
                onChange={(e) => setShowInternal(e.target.checked)}
              />
            }
            label={<Typography variant="body2">Internal events</Typography>}
            sx={{ mr: 0 }}
          />
        )}
      </Stack>

      {/* Every line folded away and none left to load: a session that was opened
          and closed without a prompt. Say so, rather than show a lone fold. */}
      {mode === "timeline" && turns === 0 && !hasNextPage && (
        <EmptyState title="No conversation recorded">
          This session stored {formatCount(entries.length)} system record
          {entries.length === 1 ? "" : "s"} but no prompts or replies — usually one that was opened
          and closed without a prompt. They are listed under Raw
          {hiddenInternal > 0 ? ", or folded below with internal events on" : ", or folded below"}.
        </EmptyState>
      )}

      {restAbove && loadRest}

      {mode === "timeline" ? (
        <TranscriptTimeline
          nodes={nodes}
          toolNames={toolNames}
          query={query}
          firstMatch={firstMatch}
          order={order}
        />
      ) : (
        <Stack spacing={0.5} data-testid="transcript-raw">
          {inOrder(
            entries.map((entry, i) => (
              // A transcript is append-only, so an entry's position in it is a valid key.
              <TranscriptEntryRow
                key={start + i}
                entry={entry}
                index={start + i}
                query={query}
                isFirstMatch={start + i === firstMatch}
              />
            )),
            order,
          )}
        </Stack>
      )}

      {/* Sentinel for infinite scroll — kept ahead of the status line so the reader
          reaches it a little before the actual end of the entries. */}
      <div ref={sentinelRef} style={{ height: 1 }} />

      {/* Only below: coming and going above, it would nudge what is being read. */}
      {isFetchingNextPage && !restAbove && (
        <Typography
          variant="caption"
          color="textSecondary"
          sx={{ display: "block", textAlign: "center", py: 2 }}
        >
          Loading more entries…
        </Typography>
      )}

      {!restAbove && loadRest}
    </Box>
  );
}
