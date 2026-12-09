import { Paper, Stack } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import {
  ABOUT_LINKS,
  DATABASE_VIEWS,
  DEV_SECTIONS,
  FOSSIL_NO_ADMIN,
  SERVICE_GROUPS,
  TITLE,
  VERSION,
} from "../../stories/nav-fixtures";
import {
  ABOUT_MENU_WIDTH,
  AboutMenu,
  AboutMenuItems,
  DatabaseViewChips,
  DEV_MENU_WIDTH,
  DevMenu,
  DevMenuItems,
  SERVICES_MENU_WIDTH,
  ServicesMenu,
  ServicesMenuItems,
} from "./HeaderMenus";

const close = () => {};

/** An open menu's panel, as its popover draws it, without having to click. */
function Panel({ width, children }: { width: number; children: ReactNode }) {
  return (
    <Paper sx={{ width, maxWidth: "100%", py: 0.5, border: 1, borderColor: "divider" }}>
      {children}
    </Paper>
  );
}

/**
 * The header's Services, Dev and About menus. The webui projects what they list from
 * the blueprint; here it is made up (`stories/nav-fixtures.ts`).
 */
const meta = {
  title: "Navigation/HeaderMenus",
  component: ServicesMenuItems,
  args: { groups: SERVICE_GROUPS, onClose: close },
} satisfies Meta<typeof ServicesMenuItems>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The three buttons, closed, as they sit in the header. */
export const Buttons: Story = {
  render: () => (
    <Stack direction="row" spacing={0.5}>
      <ServicesMenu groups={SERVICE_GROUPS} />
      <DevMenu sections={DEV_SECTIONS} />
      <AboutMenu title={TITLE} version={VERSION} links={ABOUT_LINKS} />
    </Stack>
  ),
};

/** Every bundled service, its admin UI, its stores, a database's views, and "Other". */
export const Services: Story = {
  render: (args) => (
    <Panel width={SERVICES_MENU_WIDTH}>
      <ServicesMenuItems
        {...args}
        renderDatabaseViews={(_db, onClose) => (
          <DatabaseViewChips views={DATABASE_VIEWS} onClose={onClose} />
        )}
      />
    </Panel>
  ),
};

/** A service with no admin UI linked: only its stores are listed. */
export const ServiceWithoutAdminUi: Story = {
  args: { groups: [FOSSIL_NO_ADMIN] },
  render: (args) => (
    <Panel width={SERVICES_MENU_WIDTH}>
      <ServicesMenuItems {...args} />
    </Panel>
  ),
};

/** A blueprint that describes no services (an older webapi, or one still loading). */
export const ServicesEmpty: Story = {
  args: { groups: [] },
  render: (args) => (
    <Panel width={SERVICES_MENU_WIDTH}>
      <ServicesMenuItems {...args} />
    </Panel>
  ),
};

/** The gateway's browsable routes by section, then the plugin placeholder. */
export const Dev: Story = {
  render: () => (
    <Panel width={DEV_MENU_WIDTH}>
      <DevMenuItems sections={DEV_SECTIONS} onClose={close} />
    </Panel>
  ),
};

/** No routes marked for the menu: only the plugin placeholder. */
export const DevEmpty: Story = {
  render: () => (
    <Panel width={DEV_MENU_WIDTH}>
      <DevMenuItems sections={[]} onClose={close} />
    </Panel>
  ),
};

export const About: Story = {
  render: () => (
    <Panel width={ABOUT_MENU_WIDTH}>
      <AboutMenuItems title={TITLE} version={VERSION} links={ABOUT_LINKS} onClose={close} />
    </Panel>
  ),
};

/** No repository in the blueprint and no version yet: the name alone. */
export const AboutEmpty: Story = {
  render: () => (
    <Panel width={ABOUT_MENU_WIDTH}>
      <AboutMenuItems links={[]} onClose={close} />
    </Panel>
  ),
};
