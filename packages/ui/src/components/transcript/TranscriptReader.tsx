import { matchesQuery } from "@claude-transcripts/shared";
import { Box, Button, FormControlLabel, Stack, Switch, Typography } from "@mui/material";
import { type Ref, useMemo, useState } from "react";
import { formatCount } from "../../format";
import { buildTimeline, countTurns, isInternal, toolNamesById } from "../../transcript-timeline";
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
  /** The transcript has entries not loaded yet. */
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
 * the matching terms, and opens and scrolls to the match: the entry `targetEntry` names,
 * or without one the first entry containing any of the terms. It says so when the match
 * isn't among the entries loaded yet.
 */
export function TranscriptReader({
  entries,
  totalCount,
  source,
  mode,
  query,
  targetEntry,
  paging,
  onLoadRest,
  sentinelRef,
}: {
  entries: TranscriptEntry[];
  /** Entries in the whole transcript, loaded or not. */
  totalCount: number;
  source?: TranscriptSource;
  mode: TranscriptMode;
  query?: string;
  /** Transcript position of the entry the reader came for. */
  targetEntry?: number;
  paging: TranscriptPaging;
  /** "Load the remaining N entries": lift the auto-load ceiling. */
  onLoadRest?: () => void;
  /** Placed a little before the end; the app loads the next page when it scrolls into view. */
  sentinelRef?: Ref<HTMLDivElement>;
}) {
  const { hasNextPage, isFetchingNextPage, mayAutoLoad } = paging;
  /** Show Claude Code's bookkeeping lines in the timeline's folds. The raw view always does. */
  const [showInternal, setShowInternal] = useState(false);

  /** Does the transcript have the entry we were sent to? Not if it was re-imported shorter. */
  const target = targetEntry !== undefined && targetEntry < totalCount ? targetEntry : undefined;
  /** Index of the entry to open and scroll to, or -1. */
  const match = useMemo(() => {
    if (target !== undefined) return target < entries.length ? target : -1;
    if (!query) return -1;
    return entries.findIndex((entry) => entryMatches(entry, query));
  }, [entries, query, target]);

  const nodes = useMemo(
    () => buildTimeline(entries, { hideInternal: !showInternal }),
    [entries, showInternal],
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
          {query && match === -1 && searchStatus}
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

      {mode === "timeline" ? (
        <TranscriptTimeline nodes={nodes} toolNames={toolNames} query={query} firstMatch={match} />
      ) : (
        <Stack spacing={0.5} data-testid="transcript-raw">
          {entries.map((entry, i) => (
            // Transcript order is append-only + stable, so the index is a valid key.
            <TranscriptEntryRow
              key={i}
              entry={entry}
              index={i}
              query={query}
              isFirstMatch={i === match}
            />
          ))}
        </Stack>
      )}

      {/* Sentinel for infinite scroll — kept ahead of the status line so the reader
          reaches it a little before the actual end of the entries. */}
      <div ref={sentinelRef} style={{ height: 1 }} />

      {isFetchingNextPage && (
        <Typography
          variant="caption"
          color="textSecondary"
          sx={{ display: "block", textAlign: "center", py: 2 }}
        >
          Loading more entries…
        </Typography>
      )}

      {capped && (
        <Box sx={{ textAlign: "center", mt: 2 }}>
          <Button variant="outlined" onClick={onLoadRest}>
            Load the remaining {formatCount(remaining)} entr{remaining === 1 ? "y" : "ies"}
          </Button>
        </Box>
      )}
    </Box>
  );
}
