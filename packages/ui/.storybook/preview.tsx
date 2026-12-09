import { CssBaseline, ThemeProvider } from "@mui/material";
import type { Preview } from "@storybook/react-vite";
import { themes } from "storybook/theming";
import { theme } from "../src/theme";

const preview: Preview = {
  // The app's one theme (dark Gruvbox), exactly as the webui mounts it.
  decorators: [
    (Story) => (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <Story />
      </ThemeProvider>
    ),
  ],
  parameters: {
    layout: "padded",
    backgrounds: { disable: true },
    controls: { expanded: true },
    // Docs pages too: the components are drawn for the app's dark background.
    docs: { theme: themes.dark },
    // Fail the a11y panel's checks loudly rather than leaving them as hints.
    a11y: { test: "error" },
  },
  tags: ["autodocs"],
};

export default preview;
