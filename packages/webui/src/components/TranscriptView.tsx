import { ErrorState, Loading, type TranscriptMode, TranscriptReader } from "@claude-transcripts/ui";
import { useCallback, useEffect, useState } from "react";
import { useUserSettings } from "../api/blueprint";
import { useInfiniteTranscript } from "../hooks/useInfiniteTranscript";
import { useIntersectionObserver } from "../hooks/useIntersectionObserver";

/**
 * Lazy transcript viewer: pages entries from the webapi and appends them, so a
 * session reads as one continuous transcript rather than a stack of pages.
 *
 * Three things pull the next page, in increasing order of how much the reader had to
 * do to get it:
 *
 * 1. **The scroll sentinel** — the next block starts loading 600px before the reader
 *    reaches the end, so scrolling never stalls on a request.
 * 2. **Background prefetch** — while the tab is visible the reader keeps pulling
 *    ahead even if nobody scrolls, so arriving at a session and immediately hitting
 *    ctrl-F, or jumping to a search match, finds the text already here. Gated on
 *    visibility: a session left open in a background tab shouldn't quietly drag the
 *    whole corpus down.
 * 3. **"Load the rest"** — past `transcriptAutoLoadMax` the reader stops on its own
 *    and says what's left. Nothing here is virtualised yet, so an unbounded loader
 *    would put tens of thousands of entries in the DOM; past that point pulling the
 *    remainder is the reader's explicit choice. (Virtual scrolling is the planned
 *    follow-up that removes the ceiling.)
 *
 * Given a `query` — set when the reader arrived from a search result — it also marks
 * the matching terms and opens and scrolls to the first matching entry. The paging
 * above is what makes that work on a match a thousand entries in; it used to need its
 * own bespoke auto-load loop.
 *
 * This is the container: it pages and decides when to pull. The drawing, from the
 * readout to the "load the rest" button, is the UI library's `TranscriptReader`.
 */
export function TranscriptView({
  sessionId,
  query,
  mode,
}: {
  sessionId: string;
  query?: string;
  /** Which reader; the toggle lives in the page's transcript toolbar. */
  mode: TranscriptMode;
}) {
  const { transcriptAutoLoadMax } = useUserSettings();
  /** Set by "Load the rest" — lifts the auto-load ceiling for this mount only. */
  const [unbounded, setUnbounded] = useState(false);

  const {
    entries,
    totalCount,
    source,
    hasNextPage,
    fetchNextPage,
    isFetching,
    isFetchingNextPage,
    isPending,
    isError,
    error,
  } = useInfiniteTranscript(sessionId);

  /**
   * May we pull another page without being asked? Not while any fetch is running: during
   * a full re-read, asking for the next page would cancel it.
   */
  const belowCeiling = unbounded || entries.length < transcriptAutoLoadMax;
  const mayAutoLoad = hasNextPage === true && !isFetching && belowCeiling;

  const sentinelRef = useIntersectionObserver(() => fetchNextPage(), mayAutoLoad);

  // Background prefetch. One page per effect run: the fetch flips
  // `isFetchingNextPage`, which closes `mayAutoLoad`, and settling re-opens it — so
  // this walks forward a page at a time rather than firing a burst of requests.
  //
  // A hidden tab doesn't prefetch, and the listener is what lets it pick up again when
  // the reader comes back: without it, a session opened in a background tab would sit
  // on its first page until something else re-rendered the view.
  useEffect(() => {
    if (!mayAutoLoad) return;
    const pull = () => {
      if (document.visibilityState !== "hidden") fetchNextPage();
    };
    pull();
    document.addEventListener("visibilitychange", pull);
    return () => document.removeEventListener("visibilitychange", pull);
  }, [mayAutoLoad, fetchNextPage]);

  const loadRest = useCallback(() => {
    setUnbounded(true);
    fetchNextPage();
  }, [fetchNextPage]);

  if (isPending) return <Loading label="Loading transcript…" />;
  if (isError) return <ErrorState error={error} />;

  return (
    <TranscriptReader
      entries={entries}
      totalCount={totalCount}
      source={source}
      mode={mode}
      query={query}
      paging={{
        hasNextPage: hasNextPage === true,
        isFetchingNextPage,
        // What the reader shows depends on the ceiling, not on whether a fetch is running.
        mayAutoLoad: hasNextPage === true && belowCeiling,
      }}
      onLoadRest={loadRest}
      sentinelRef={sentinelRef}
    />
  );
}
