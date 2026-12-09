import { AppBar, Box, Toolbar, Typography } from "@mui/material";
import type { ReactNode } from "react";
// The app is dark-only (theme.ts), so the fixed dark variant, not the adaptive one —
// that would follow the OS scheme and draw dark ink on a dark header.
import logoMark from "../../../../../brand/mark/mark-dark.svg";
import { useUiBridge } from "../../bridge";
import { displayVersion } from "../../format";
import { MONO } from "../../theme";

/**
 * What the header draws. The webui fills it from the blueprint (`AppHeader`).
 */
export interface HeaderProps {
  /** The app's title, linked to the home page. */
  title?: string;
  /** The build version, shown beside the title when known. */
  version?: string;
  /** The search box, centred (a full-width second row on a phone). */
  search?: ReactNode;
  /** The controls on the right: data freshness, the menus, settings. */
  children?: ReactNode;
}

/**
 * The thin top header: app title + build version (left), a search box (centre), and
 * the controls passed as children (right): in the app, how fresh the data is + refresh,
 * the Services / Dev / About menus and settings. The webui fills it from
 * `GET /api/blueprint` and its own search box.
 */
export function Header({ title = "Claude Transcripts", version, search, children }: HeaderProps) {
  const { Link } = useUiBridge();
  return (
    <AppBar
      position="sticky"
      elevation={0}
      color="transparent"
      sx={{ bgcolor: "background.paper", borderBottom: 1, borderColor: "divider" }}
    >
      {/* Below `sm` the three cells don't fit on one line: shrinking the search field
          to make them fit leaves a ~20px input jammed against the settings button.
          So the toolbar wraps and the search takes a full-width second row, which is
          also where a phone user expects it. Above `sm` it stays inline and centred. */}
      <Toolbar
        variant="dense"
        sx={{
          gap: 1,
          rowGap: 1,
          minHeight: 48,
          flexWrap: { xs: "wrap", sm: "nowrap" },
          py: { xs: 1, sm: 0 },
        }}
      >
        <Box sx={{ order: 1, flexShrink: 0, flexGrow: { xs: 1, sm: 0 }, minWidth: 0 }}>
          <Link href="/" style={{ textDecoration: "none", color: "inherit" }}>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
              <Box
                component="img"
                src={logoMark}
                alt=""
                sx={{ width: 22, height: 22, display: "block", alignSelf: "center" }}
              />
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                {title}
              </Typography>
              {version && (
                <Typography variant="caption" color="textSecondary" sx={{ fontFamily: MONO }}>
                  {displayVersion(version)}
                </Typography>
              )}
            </Box>
          </Link>
        </Box>

        {/* `minWidth: 0` is load-bearing above `sm`: without it this flex cell won't
            shrink below the search field's intrinsic width, so it pushed the settings
            and links menus off the right edge and made every page scroll sideways. */}
        <Box
          sx={{
            order: { xs: 3, sm: 2 },
            flexGrow: 1,
            minWidth: 0,
            width: { xs: "100%", sm: "auto" },
            display: "flex",
            justifyContent: "center",
            px: { xs: 0, sm: 2 },
          }}
        >
          {search}
        </Box>

        <Box
          sx={{
            order: { xs: 2, sm: 3 },
            display: "flex",
            alignItems: "center",
            gap: 0.5,
            flexShrink: 0,
          }}
        >
          {children}
        </Box>
      </Toolbar>
    </AppBar>
  );
}
