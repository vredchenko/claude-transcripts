import type { IconKey } from "@claude-transcripts/shared";
import { Stack, Typography } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ServiceIcon } from "./ServiceIcon";

const ICONS: IconKey[] = ["couchdb", "garage", "meilisearch", "fossil", "claude", "mark"];

/** The backing services' marks, from `brand/icons/`; Claude's is tinted through a mask. */
const meta = {
  title: "Navigation/ServiceIcon",
  component: ServiceIcon,
  args: { icon: "couchdb" },
} satisfies Meta<typeof ServiceIcon>;
export default meta;
type Story = StoryObj<typeof meta>;

export const All: Story = {
  render: () => (
    <Stack direction="row" spacing={3}>
      {ICONS.map((icon) => (
        <Stack key={icon} spacing={0.5} sx={{ alignItems: "center" }}>
          <ServiceIcon icon={icon} size={28} />
          <Typography variant="caption" color="textSecondary">
            {icon}
          </Typography>
        </Stack>
      ))}
    </Stack>
  ),
};
export const Single: Story = {};
