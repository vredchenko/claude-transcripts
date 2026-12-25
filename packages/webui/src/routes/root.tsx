import { Box, Container } from "@mui/material";
import { Outlet } from "@tanstack/react-router";
import { AppHeader } from "../components/AppHeader";
import { useLiveUpdates } from "../hooks/useLiveUpdates";
import { WebuiBridge } from "../ui-bridge";

/**
 * App shell: thin header + routed content.
 *
 * The content is fluid: no `maxWidth` cap. The list and the calendar are wide tables
 * that cut off hosts, paths and timestamps when squeezed, and a 1536px cap left a
 * fifth of a 1920px screen as empty margin beside them. Long prose (transcript
 * messages) keeps a readable measure where it's drawn, not here.
 */
export function RootLayout() {
  useLiveUpdates();
  return (
    <WebuiBridge>
      <Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
        <AppHeader />
        <Container maxWidth={false} sx={{ py: 3 }}>
          <Outlet />
        </Container>
      </Box>
    </WebuiBridge>
  );
}
