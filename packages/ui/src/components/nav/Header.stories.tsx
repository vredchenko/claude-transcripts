import { Box, InputBase } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { NOW } from "../../stories/fixtures";
import {
  ABOUT_LINKS,
  DATABASE_VIEWS,
  DEV_SECTIONS,
  SERVICE_GROUPS,
  TITLE,
  VERSION,
} from "../../stories/nav-fixtures";
import { DataFreshness } from "./DataFreshness";
import { Header } from "./Header";
import { AboutMenu, DatabaseViewChips, DevMenu, ServicesMenu } from "./HeaderMenus";
import { SettingsMenu } from "./SettingsMenu";

/** Stands in for the webui's omnibox, which reads the router and the API. */
function SearchBox() {
  return (
    <InputBase
      placeholder="Search sessions…"
      inputProps={{ "aria-label": "Search" }}
      sx={{
        width: "100%",
        maxWidth: 560,
        px: 1.5,
        py: 0.25,
        fontSize: 14,
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
      }}
    />
  );
}

/** The controls on the right, as the webui fills them. */
function Controls() {
  return (
    <>
      <DataFreshness lastLoaded={NOW - 2 * 60_000} now={NOW} onRefresh={() => {}} />
      <ServicesMenu
        groups={SERVICE_GROUPS}
        renderDatabaseViews={(_db, onClose) => (
          <DatabaseViewChips views={DATABASE_VIEWS} onClose={onClose} />
        )}
      />
      <DevMenu sections={DEV_SECTIONS} />
      <AboutMenu title={TITLE} version={VERSION} links={ABOUT_LINKS} />
      <SettingsMenu />
    </>
  );
}

/**
 * The app's top bar: the title and version link home, the search box sits in the
 * middle, the freshness label, menus and settings on the right. Below `sm` the toolbar
 * wraps and the search takes a row of its own.
 */
const meta = {
  title: "Navigation/Header",
  component: Header,
  args: { title: TITLE, version: VERSION },
  parameters: { layout: "fullscreen" },
  render: (args) => (
    <Box sx={{ minHeight: 120 }}>
      <Header {...args} search={<SearchBox />}>
        <Controls />
      </Header>
    </Box>
  ),
} satisfies Meta<typeof Header>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};
/** Phone width: the search drops to a full-width second row. */
export const Phone: Story = { globals: { viewport: { value: "mobile1" } } };
/** Before the blueprint loads: the default title, no version. */
export const Loading: Story = { args: { title: undefined, version: undefined } };
