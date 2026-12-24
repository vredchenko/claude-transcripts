import { ErrorState, Loading, SpeakerTurnsView } from "@claude-transcripts/ui";
import { type SpeakerRole, useGetSessionTurns } from "../api/generated";

/**
 * One side of a session's conversation (`GET /api/sessions/{id}/turns`), fetched here
 * and drawn by the UI library's `SpeakerTurnsView`.
 */
export function SessionSpeakerTurns({
  sessionId,
  role,
  query,
}: {
  sessionId: string;
  role: SpeakerRole;
  query?: string;
}) {
  const { data, isPending, isLoadingError, error } = useGetSessionTurns(sessionId, { role });

  if (isPending) return <Loading label="Loading turns…" />;
  if (isLoadingError) return <ErrorState error={error} />;
  return (
    <SpeakerTurnsView turns={data?.turns ?? []} role={role} query={query} hasMore={data?.hasMore} />
  );
}
