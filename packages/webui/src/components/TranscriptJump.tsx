import { JumpControls, type TranscriptOrder } from "@claude-transcripts/ui";
import type { TranscriptEnd } from "../hooks/useInfiniteTranscript";
import { usePageEnds } from "../hooks/usePageEnds";

/**
 * The library's `JumpControls` on the page's own scrolling: load that end of the
 * transcript if need be, then go there. Absent when everything fits the window.
 */
export function TranscriptJump({
  order,
  onJump,
}: {
  order: TranscriptOrder;
  /** Make sure this end of the transcript is loaded. */
  onJump: (end: TranscriptEnd) => Promise<void>;
}) {
  const { atTop, atBottom, scrollToTop, scrollToBottom } = usePageEnds();
  if (atTop && atBottom) return null;
  const newest = order === "newest";
  return (
    <JumpControls
      order={order}
      atTop={atTop}
      atBottom={atBottom}
      onTop={() => onJump(newest ? "end" : "start").then(scrollToTop)}
      onBottom={() => onJump(newest ? "start" : "end").then(scrollToBottom)}
    />
  );
}
