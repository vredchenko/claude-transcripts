import {
  ErrorState,
  Loading,
  type TranscriptMode,
  type TranscriptOrder,
  TranscriptReader,
} from "@claude-transcripts/ui";
import { useCallback, useEffect, useState } from "react";
import { useUserSettings } from "../api/blueprint";
import { type TranscriptEnd, useInfiniteTranscript } from "../hooks/useInfiniteTranscript";
import { useIntersectionObserver } from "../hooks/useIntersectionObserver";
import { useKeepPlace } from "../hooks/useKeepPlace";
import { TranscriptJump } from "./TranscriptJump";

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
 * Latest first, and a jump to an end that isn't loaded, start over from that end of the
 * transcript: the newest entries load first and the background prefetch then works
 * backwards from them. New entries keep arriving past the ceiling in that case, since
 * the end is what the reader asked to see.
 *
 * This is the container: it pages and decides when to pull. The drawing, from the
 * readout to the "load the rest" button, is the UI library's `TranscriptReader`.
 */
export function TranscriptView({
  sessionId,
  query,
  mode,
  order,
}: {
  sessionId: string;
  query?: string;
  /** Which reader; the toggle lives in the page's transcript toolbar. */
  mode: TranscriptMode;
  order: TranscriptOrder;
}) {
  const { transcriptAutoLoadMax } = useUserSettings();
  /** Set by "Load the rest" — lifts the auto-load ceiling for this mount only. */
  const [unbounded, setUnbounded] = useState(false);

  const {
    entries,
    start,
    followsEnd,
    moveTo,
    totalCount,
    source,
    hasNextPage,
    hasPreviousPage,
    fetchNextPage,
    fetchPreviousPage,
    loadedPages,
    isFetching,
    isFetchingMore,
    isPending,
    isError,
    error,
  } = useInfiniteTranscript(sessionId);

  /**
   * May we pull another page without being asked? Not while any fetch is running: during
   * a full re-read, asking for the next page would cancel it.
   */
  const belowCeiling = unbounded || entries.length < transcriptAutoLoadMax;
  const pullNext = hasNextPage && (belowCeiling || followsEnd);
  const canPull = pullNext || (hasPreviousPage && belowCeiling);
  const mayAutoLoad = canPull && !isFetching;
  const fetchPage = pullNext ? fetchNextPage : fetchPreviousPage;
  /** The sentinel and the prefetch can both ask: join a fetch under way, not restart it. */
  const pullPage = useCallback(() => fetchPage({ cancelRefetch: false }), [fetchPage]);

  const sentinelRef = useIntersectionObserver(() => pullPage(), mayAutoLoad);

  /**
   * The loaded entries were replaced by the ones at an end the reader asked for, so the
   * search match they arrived for no longer decides where to be.
   */
  const [moved, setMoved] = useState(false);
  const goTo = useCallback(
    async (end: TranscriptEnd) => {
      try {
        if (await moveTo(end)) setMoved(true);
      } catch (err) {
        // What is loaded stays on screen, and the jump goes as far as that allows.
        console.warn("[transcript] could not load the end:", err);
      }
    },
    [moveTo],
  );

  /**
   * The order on screen. It follows `order` once the entries that order starts with are
   * loaded, so the page doesn't show the wrong end of a long session in between. Arriving
   * from a search is different: the match decides what to load, whichever way it reads.
   */
  const [shownOrder, setShownOrder] = useState<TranscriptOrder | undefined>(
    order === "oldest" || query ? order : undefined,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on a change of order only; `goTo` changes with every page.
  useEffect(() => {
    if (order === shownOrder) return;
    let current = true;
    goTo(order === "newest" ? "end" : "start").then(() => {
      if (current) setShownOrder(order);
    });
    return () => {
      current = false;
    };
  }, [order, shownOrder]);

  const readerRef = useKeepPlace();

  // Background prefetch. One page per effect run: the fetch flips `isFetching`, which
  // closes `mayAutoLoad`, and settling re-opens it — so this walks on a page at a time
  // rather than firing a burst of requests. `loadedPages` says a page settled when the
  // answer came too fast for the fetch to ever be rendered as running.
  //
  // A hidden tab doesn't prefetch, and the listener is what lets it pick up again when
  // the reader comes back: without it, a session opened in a background tab would sit
  // on its first page until something else re-rendered the view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loadedPages` is a trigger, see above.
  useEffect(() => {
    if (!mayAutoLoad) return;
    const pull = () => {
      if (document.visibilityState !== "hidden") pullPage();
    };
    pull();
    document.addEventListener("visibilitychange", pull);
    return () => document.removeEventListener("visibilitychange", pull);
  }, [mayAutoLoad, pullPage, loadedPages]);

  if (isPending || shownOrder === undefined) return <Loading label="Loading transcript…" />;
  if (isError) return <ErrorState error={error} />;

  return (
    <div ref={readerRef}>
      <TranscriptReader
        entries={entries}
        start={start}
        totalCount={totalCount}
        source={source}
        mode={mode}
        order={shownOrder}
        query={query}
        seekMatch={!moved}
        paging={{
          hasNextPage: hasNextPage || hasPreviousPage,
          isFetchingNextPage: isFetchingMore,
          // What the reader shows depends on the ceiling, not on whether a fetch is running.
          mayAutoLoad: canPull,
        }}
        // Lifting the ceiling is enough: the prefetch above takes it from there.
        onLoadRest={() => setUnbounded(true)}
        sentinelRef={sentinelRef}
      />
      <TranscriptJump order={shownOrder} onJump={goTo} />
    </div>
  );
}
