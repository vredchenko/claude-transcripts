import { Box, Button, Chip, Stack, Typography, useTheme } from "@mui/material";
import { appHref, useUiBridge } from "../../bridge";
import { formatCount, formatTimestamp, roleLabel } from "../../format";
import { MONO } from "../../theme";
import type { SpeakerTurn, TranscriptRole } from "../../types";
import { TermHighlight } from "../HighlightedText";
import { EmptyState } from "../states";

/**
 * Speaker-split reader — one side of a session's conversation, from the
 * `speaker_split/by_role` view (`GET /api/sessions/{id}/turns`). Empty for sessions
 * logged without full-content chunks (`couchFullContentChunks`).
 */
export function SpeakerTurnsView({
  turns,
  role,
  query,
  hasMore = false,
}: {
  turns: SpeakerTurn[];
  role: TranscriptRole;
  query?: string;
  /** More turns exist than were returned: the list is cut short. */
  hasMore?: boolean;
}) {
  const theme = useTheme();
  const { Link } = useUiBridge();

  if (turns.length === 0) {
    return (
      <EmptyState
        title="No chat turns were recorded"
        action={
          <Stack direction="row" spacing={1} sx={{ justifyContent: "center" }}>
            <Button component={Link} href={appHref.sessions()} size="small" variant="outlined">
              Back to sessions
            </Button>
          </Stack>
        }
      >
        Speaker-split needs full-content chunks — sessions logged with
        <code> couchFullContentChunks</code> off have none.
      </EmptyState>
    );
  }

  const borderColor =
    role === "user" ? theme.palette.speaker.user : theme.palette.speaker.assistant;

  return (
    <Box>
      <Typography variant="body2" color="textSecondary" sx={{ mb: 1 }}>
        {formatCount(turns.length)} turn{turns.length === 1 ? "" : "s"} by{" "}
        {role === "user" ? "you" : roleLabel(role)}
        {hasMore ? " (truncated)" : ""}
      </Typography>
      <Stack spacing={1}>
        {turns.map((turn, i) => (
          <Box
            key={i}
            sx={{
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
              p: 1.5,
              bgcolor: "background.paper",
              borderLeft: 3,
              borderLeftColor: borderColor,
            }}
          >
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
              {turn.isError && <Chip size="small" color="error" label="error" />}
              <Typography variant="caption" color="textSecondary" sx={{ fontFamily: MONO }}>
                {turn.timestamp ? formatTimestamp(turn.timestamp) : "—"}
              </Typography>
            </Stack>
            <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {turn.text ? <TermHighlight text={turn.text} query={query} /> : <em>(no text)</em>}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Box>
  );
}
