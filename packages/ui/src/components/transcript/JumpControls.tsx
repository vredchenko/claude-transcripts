import { IconButton, Paper, Tooltip } from "@mui/material";
import type { TranscriptOrder } from "../../transcript-timeline";

export interface JumpControlsProps {
  /** Which end is at the top, so each arrow can say what it leads to. */
  order: TranscriptOrder;
  /** Already at the top: nothing further up to jump to. */
  atTop: boolean;
  /** Already at the bottom. */
  atBottom: boolean;
  onTop: () => void;
  onBottom: () => void;
}

/**
 * Up and down arrows in the corner of the window, for getting to either end of a
 * transcript from anywhere in it. The app does the scrolling, and the loading when that
 * end of a long session isn't on the page yet.
 */
export function JumpControls({ order, atTop, atBottom, onTop, onBottom }: JumpControlsProps) {
  const [top, bottom] = order === "newest" ? ["latest", "earliest"] : ["earliest", "latest"];
  const arrow = (label: string, glyph: string, disabled: boolean, onClick: () => void) => (
    <Tooltip title={label} placement="left">
      <span>
        <IconButton
          size="small"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          sx={{ width: 36, height: 36 }}
        >
          {glyph}
        </IconButton>
      </span>
    </Tooltip>
  );
  return (
    <Paper
      variant="outlined"
      role="group"
      aria-label="jump in transcript"
      sx={{
        position: "fixed",
        right: { xs: 8, sm: 24 },
        bottom: { xs: 8, sm: 24 },
        zIndex: "speedDial",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {arrow(`Jump to the ${top} entry`, "↑", atTop, onTop)}
      {arrow(`Jump to the ${bottom} entry`, "↓", atBottom, onBottom)}
    </Paper>
  );
}
