/**
 * "Export" on the session detail page: download the session as Markdown, or print it
 * (and so save it as PDF). The export itself is the webui's (it fetches the whole
 * transcript on demand); this draws the button and menu, and shows the export as busy
 * or failed while the promise `onExport` returns is pending or after it rejects.
 */
import {
  Button,
  Checkbox,
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
} from "@mui/material";
import { useState } from "react";
import type { ExportFormat } from "../../types";

export interface ExportMenuProps {
  /** Run the export. Rejecting shows the error on the button, which then retries. */
  onExport: (format: ExportFormat, options: { includeTools: boolean }) => Promise<void>;
  /** Nothing to export, e.g. a session with no transcript. */
  disabled?: boolean;
}

export function ExportMenu({ onExport, disabled = false }: ExportMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [includeTools, setIncludeTools] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (format: ExportFormat) => {
    setAnchor(null);
    setBusy(true);
    setError(null);
    try {
      await onExport(format, { includeTools });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        size="small"
        variant="outlined"
        disabled={busy || disabled}
        color={error ? "error" : "primary"}
        title={error ? `Export failed: ${error}` : undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="menu"
      >
        {busy ? "Exporting…" : error ? "Export failed — retry" : "Export"}
      </Button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => run("markdown")}>
          <ListItemText primary="Markdown" secondary="Download a .md file" />
        </MenuItem>
        <MenuItem onClick={() => run("print")}>
          <ListItemText primary="PDF" secondary="Print, then “Save as PDF”" />
        </MenuItem>
        <Divider />
        <MenuItem
          dense
          role="menuitemcheckbox"
          aria-checked={includeTools}
          onClick={() => setIncludeTools((v) => !v)}
        >
          <ListItemIcon>
            <Checkbox
              edge="start"
              size="small"
              checked={includeTools}
              disableRipple
              tabIndex={-1}
            />
          </ListItemIcon>
          <ListItemText primary="Include tool calls" />
        </MenuItem>
      </Menu>
    </>
  );
}
