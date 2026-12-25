import {
  ErrorState,
  Loading,
  SpeakerTurnsView,
  type TranscriptOrder,
} from "@claude-transcripts/ui";
import { keepPreviousData } from "@tanstack/react-query";
import { useState } from "react";
import { getGetSessionTurnsQueryKey, type SpeakerRole, useGetSessionTurns } from "../api/generated";
import { TranscriptJump } from "./TranscriptJump";

/**
 * One side of a session's conversation (`GET /api/sessions/{id}/turns`), fetched here
 * and drawn by the UI library's `SpeakerTurnsView`.
 *
 * One answer is all it loads. Where that isn't every turn, it is the first ones, or the
 * last ones when reading latest first or after a jump to the end.
 */
export function SessionSpeakerTurns({
  sessionId,
  role,
  query,
  order,
}: {
  sessionId: string;
  role: SpeakerRole;
  query?: string;
  order: TranscriptOrder;
}) {
  /** Which end the reader jumped to, overriding the one `order` starts with. */
  const [jumped, setJumped] = useState<{ order: TranscriptOrder; end: "start" | "end" }>();
  const end = jumped?.order === order ? jumped.end : order === "newest" ? "end" : "start";

  const first = useGetSessionTurns(sessionId, { role });
  const start =
    end === "end" && first.data?.hasMore ? first.data.totalCount - first.data.turns.length : 0;
  const params = { role, offset: start };
  const last = useGetSessionTurns(sessionId, params, {
    query: {
      queryKey: getGetSessionTurnsQueryKey(sessionId, params),
      enabled: start > 0,
      // In a running session the offset moves with every turn: keep the list meanwhile.
      placeholderData: keepPreviousData,
    },
  });
  const { data, isPending, isLoadingError, error } = start > 0 ? last : first;

  if (isPending) return <Loading label="Loading turns…" />;
  if (isLoadingError) return <ErrorState error={error} />;
  return (
    <>
      <SpeakerTurnsView
        turns={data?.turns ?? []}
        role={role}
        query={query}
        hasMore={data?.hasMore}
        start={start}
        order={order}
      />
      <TranscriptJump order={order} onJump={async (to) => setJumped({ order, end: to })} />
    </>
  );
}
