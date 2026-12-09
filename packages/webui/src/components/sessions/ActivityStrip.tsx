/**
 * A session's activity over a stretch of time, as a strip: faint for the time it was
 * open, filled where it was active. The calendar draws each bar with it and the list
 * draws each row's strip with it, so the two projections show activity the same way.
 *
 * Without spans (too few events, an older instance) the strip is one solid block,
 * brighter for a larger active share.
 */
import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { segmentsIn, sessionSpans } from "../../activity";
import type { SessionSummary } from "../../api/generated";
import { durationSplit } from "../../format";

/** Stable colour per project via golden-angle-stepped hue hash. */
function projectHue(cwd: string | undefined): number {
  let hash = 0;
  for (const char of cwd ?? "") hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash * 137.508) % 360;
}

/** Bar colour for a project, at a given opacity. */
export function projectColour(cwd: string | undefined, opacity: number): string {
  return `hsla(${projectHue(cwd)}, 45%, 50%, ${opacity})`;
}

export function ActivityStrip({
  session,
  from,
  to,
  children,
  sx,
}: {
  session: SessionSummary;
  /** The stretch the strip covers, epoch ms: a day's slice of the session, or all of it. */
  from: number;
  to: number;
  /** Drawn above the activity, e.g. the calendar bar's project label. */
  children?: ReactNode;
  sx?: SxProps<Theme>;
}) {
  const spans = sessionSpans(session);
  const segments = spans ? segmentsIn(spans, from, to) : undefined;
  const split = durationSplit(session.durationMs, session.activeMs);
  const activeRatio = split.activePct !== undefined ? split.activePct / 100 : 0.5;
  const opacity = segments ? 0.12 : 0.2 + 0.35 * activeRatio;
  return (
    <Box
      data-activity={segments ? "spans" : "share"}
      sx={[
        {
          position: "relative",
          overflow: "hidden",
          borderRadius: 0.5,
          bgcolor: projectColour(session.cwd, opacity),
          ...(segments && {
            boxShadow: `inset 0 0 0 1px ${projectColour(session.cwd, 0.35)}`,
          }),
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {segments?.map((seg) => (
        <Box
          key={seg.leftPct}
          data-testid="activity-span"
          sx={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${seg.leftPct}%`,
            width: `${seg.widthPct}%`,
            // A single event, or a burst too short to see at this scale.
            minWidth: 2,
            bgcolor: projectColour(session.cwd, 0.7),
            pointerEvents: "none",
          }}
        />
      ))}
      {children}
    </Box>
  );
}
