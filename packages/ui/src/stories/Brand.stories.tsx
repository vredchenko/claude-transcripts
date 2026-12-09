/**
 * The Claude Transcripts brand, as `brand/` ships it: generated from `brand/source/` by
 * `bun run gen:brand` (see brand/README.md). These stories show the files themselves, so
 * a change to the masters shows up here.
 */
import { Box, Stack, Typography } from "@mui/material";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReactNode } from "react";
import favicon from "../../../../brand/favicon.ico?url";
import glyphFont from "../../../../brand/font/claude-transcripts-glyph.ttf?url";
import logoDark from "../../../../brand/logo-dark.svg?url";
import logoLight from "../../../../brand/logo-light.svg?url";
import markDark from "../../../../brand/mark/mark-dark.svg?url";
import markFaviconDark from "../../../../brand/mark/mark-favicon-dark.svg?url";
import markFaviconLight from "../../../../brand/mark/mark-favicon-light.svg?url";
import markLight from "../../../../brand/mark/mark-light.svg?url";
import icon512 from "../../../../brand/png/icon-512.png?url";
import icon512Dark from "../../../../brand/png/icon-512-dark.png?url";
import iconMaskable from "../../../../brand/png/icon-maskable-512.png?url";
import palette from "../../../../brand/source/palette.json";

const meta = {
  title: "Brand/Identity",
  parameters: { layout: "padded", a11y: { test: "off" } },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Tile({ bg, label, children }: { bg: string; label: string; children: ReactNode }) {
  return (
    <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
      <Box sx={{ bgcolor: bg, p: 3, borderRadius: 1, border: 1, borderColor: "divider" }}>
        {children}
      </Box>
      <Typography variant="caption" color="textSecondary">
        {label}
      </Typography>
    </Stack>
  );
}

/** Mark and wordmark. `logo-light` is for light backgrounds, `logo-dark` for dark ones. */
export const Logo: Story = {
  render: () => (
    <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: "wrap" }}>
      <Tile bg={palette.light.paper} label="brand/logo-light.svg">
        <img src={logoLight} alt="Claude Transcripts" height={56} />
      </Tile>
      <Tile bg={palette.dark.paper} label="brand/logo-dark.svg">
        <img src={logoDark} alt="Claude Transcripts" height={56} />
      </Tile>
    </Stack>
  ),
};

/** The mark: regular weight, and the heavier cut used at 48px and below. */
export const Mark: Story = {
  render: () => (
    <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: "wrap" }}>
      <Tile bg={palette.light.paper} label="mark/mark-light.svg">
        <img src={markLight} alt="" width={96} />
      </Tile>
      <Tile bg={palette.dark.paper} label="mark/mark-dark.svg">
        <img src={markDark} alt="" width={96} />
      </Tile>
      <Tile bg={palette.light.paper} label="mark/mark-favicon-light.svg">
        <img src={markFaviconLight} alt="" width={96} />
      </Tile>
      <Tile bg={palette.dark.paper} label="mark/mark-favicon-dark.svg">
        <img src={markFaviconDark} alt="" width={96} />
      </Tile>
    </Stack>
  ),
};

/** The favicon cut at the sizes browsers draw it, the .ico, and the PWA tiles. */
export const FaviconAndIcons: Story = {
  render: () => (
    <Stack spacing={3}>
      <Stack direction="row" spacing={3} sx={{ alignItems: "flex-end" }}>
        {[16, 24, 32, 48].map((size) => (
          <Tile key={size} bg={palette.dark.paper} label={`${size}px`}>
            <img src={markFaviconDark} alt="" width={size} height={size} />
          </Tile>
        ))}
        <Tile bg={palette.light.paper} label="brand/favicon.ico">
          <img src={favicon} alt="" width={32} height={32} />
        </Tile>
      </Stack>
      <Stack direction="row" spacing={3}>
        <Tile bg="transparent" label="png/icon-512.png">
          <img src={icon512} alt="" width={120} />
        </Tile>
        <Tile bg="transparent" label="png/icon-512-dark.png">
          <img src={icon512Dark} alt="" width={120} />
        </Tile>
        <Tile bg="transparent" label="png/icon-maskable-512.png">
          <img src={iconMaskable} alt="" width={120} />
        </Tile>
      </Stack>
    </Stack>
  ),
};

/** Brand colours, from brand/source/palette.json. */
export const Palette: Story = {
  render: () => (
    <Stack spacing={2}>
      {(["light", "dark"] as const).map((scheme) => (
        <Stack key={scheme} direction="row" spacing={2} sx={{ alignItems: "center" }}>
          <Typography sx={{ width: 48 }}>{scheme}</Typography>
          {(Object.entries(palette[scheme]) as [string, string][]).map(([name, hex]) => (
            <Stack key={name} spacing={0.5} sx={{ alignItems: "center" }}>
              <Box
                sx={{
                  width: 72,
                  height: 48,
                  bgcolor: hex,
                  borderRadius: 1,
                  border: 1,
                  borderColor: "divider",
                }}
              />
              <Typography variant="caption">
                {name} {hex}
              </Typography>
            </Stack>
          ))}
        </Stack>
      ))}
    </Stack>
  ),
};

/**
 * The mark as a terminal glyph: `brand/font/claude-transcripts-glyph.ttf`, U+E010
 * (regular) and U+E011 (favicon weight). Private Use Area, outside every Nerd Fonts v3
 * range, so it can be installed beside a Nerd Font or patched into one. The statusline
 * shows it with `claude-transcripts statusline install --glyph`.
 */
export const TerminalGlyph: Story = {
  render: () => (
    <Box>
      <style>{`@font-face { font-family: "Claude Transcripts Glyph"; src: url(${glyphFont}) format("truetype"); }`}</style>
      <Stack direction="row" spacing={4}>
        {[
          ["U+E010", "\u{E010}"],
          ["U+E011", "\u{E011}"],
        ].map(([code, char]) => (
          <Stack key={code} spacing={1} sx={{ alignItems: "center" }}>
            <Box
              sx={{
                fontFamily: '"Claude Transcripts Glyph"',
                fontSize: 72,
                lineHeight: 1,
                color: palette.dark.accent,
              }}
            >
              {char}
            </Box>
            <Typography variant="caption" color="textSecondary">
              {code}
            </Typography>
          </Stack>
        ))}
        <Box
          sx={{
            fontFamily: '"Claude Transcripts Glyph", ui-monospace, monospace',
            fontSize: 14,
            bgcolor: "#000",
            color: "#ddd",
            px: 2,
            py: 1,
            borderRadius: 1,
            alignSelf: "center",
          }}
        >
          {"\u{E010}"} ct · rec · 1.2M tok
        </Box>
      </Stack>
    </Box>
  ),
};
