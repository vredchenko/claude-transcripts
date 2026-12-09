/**
 * The header's Services, Dev and About menus. What they list is passed in: the webui
 * projects it from the app blueprint (`packages/webui/src/nav-menus.ts`); this file only
 * lays it out.
 *
 * Each menu is a header button and a popover; its contents are exported on their own
 * too (`ServicesMenuItems`, `DevMenuItems`, `AboutMenuItems`), so a story can show an
 * open menu without clicking.
 */

import { Box, Button, Chip, Popover, Stack, Tooltip, Typography } from "@mui/material";
import { type ReactNode, useState } from "react";
import { displayVersion } from "../../format";
import { MONO } from "../../theme";
import type { NavLink, NavSection, ServiceGroup, StoreEntry } from "../../types";
import { ServiceIcon } from "./ServiceIcon";

/** A header button that opens a popover panel; the panel closes on any link click. */
function HeaderMenu({
  label,
  width,
  children,
}: {
  label: string;
  width: number;
  children: (close: () => void) => ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = Boolean(anchor);
  const close = () => setAnchor(null);
  return (
    <>
      <Button
        size="small"
        color="inherit"
        onClick={(e) => setAnchor(e.currentTarget)}
        aria-haspopup="true"
        aria-expanded={open ? "true" : undefined}
        sx={{ fontWeight: 500, minWidth: 0, px: 1 }}
      >
        {label} ▾
      </Button>
      <Popover
        anchorEl={anchor}
        open={open}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          paper: {
            sx: {
              width,
              maxWidth: "calc(100vw - 32px)",
              maxHeight: "80vh",
              overflow: "auto",
              py: 0.5,
              border: 1,
              borderColor: "divider",
            },
          },
        }}
      >
        {children(close)}
      </Popover>
    </>
  );
}

function SectionHeading({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, pt: 1, pb: 0.25 }}>
      {icon}
      <Typography
        variant="caption"
        color="textSecondary"
        sx={{ fontWeight: 700, letterSpacing: 0.8, fontSize: 10, textTransform: "uppercase" }}
      >
        {children}
      </Typography>
    </Stack>
  );
}

/** One link on a single line: label left, subline right, both truncating. */
function LinkRow({
  link,
  onClose,
  icon,
}: {
  link: NavLink;
  onClose: () => void;
  icon?: ReactNode;
}) {
  const row = (
    <Box
      component="a"
      href={link.href}
      target={link.external ? "_blank" : undefined}
      rel={link.external ? "noopener noreferrer" : undefined}
      onClick={onClose}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        px: 1.5,
        py: 0.5,
        mx: 0.5,
        borderRadius: 1,
        textDecoration: "none",
        color: "text.primary",
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      {icon}
      <Typography variant="body2" noWrap sx={{ flexShrink: 0 }}>
        {link.label}
      </Typography>
      <Typography
        variant="caption"
        color="textSecondary"
        noWrap
        sx={{ fontFamily: MONO, fontSize: 10.5, flex: 1, minWidth: 0, textAlign: "right" }}
      >
        {link.subline}
      </Typography>
      {link.external && (
        <Typography variant="caption" color="textSecondary" sx={{ flexShrink: 0 }}>
          ↗
        </Typography>
      )}
    </Box>
  );
  return link.title ? (
    <Tooltip title={link.title} placement="left" enterDelay={600}>
      {row}
    </Tooltip>
  ) : (
    row
  );
}

/** A small link styled as a chip — views and per-store shortcuts. */
function LinkChip({ label, href, onClose }: { label: string; href: string; onClose: () => void }) {
  return (
    <Chip
      component="a"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClose}
      clickable
      size="small"
      variant="outlined"
      label={label}
      sx={{ fontFamily: MONO, fontSize: 10.5, height: 22 }}
    />
  );
}

/**
 * A database's design views, as chips. The webui reads them from the database itself,
 * only while the Services menu is open (see {@link ServicesMenuProps.renderDatabaseViews}).
 */
export function DatabaseViewChips({ views, onClose }: { views: NavLink[]; onClose: () => void }) {
  if (views.length === 0) return null;
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, px: 2, pt: 0.5, pb: 0.75 }}>
      {views.map((view) => (
        <LinkChip key={view.href} label={view.label} href={view.href} onClose={onClose} />
      ))}
    </Box>
  );
}

const STORE_NOUN: Record<StoreEntry["kind"], string> = {
  databases: "database",
  buckets: "bucket",
  indexes: "index",
  repositories: "repo",
};

/** Draws what lies under a database row: its design views. */
type RenderDatabaseViews = (db: string, onClose: () => void) => ReactNode;

function StoreRow({
  store,
  onClose,
  renderDatabaseViews,
}: {
  store: StoreEntry;
  onClose: () => void;
  renderDatabaseViews?: RenderDatabaseViews;
}) {
  return (
    <Box sx={{ mx: 0.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 0.25 }}>
        <Typography variant="caption" color="textSecondary" sx={{ flexShrink: 0, width: 56 }}>
          {STORE_NOUN[store.kind]}
        </Typography>
        <Tooltip title={`${store.key} → ${store.name}`} placement="left" enterDelay={600}>
          <Typography
            variant="caption"
            noWrap
            sx={{ fontFamily: MONO, fontSize: 11, flex: 1, minWidth: 0 }}
          >
            {store.name}
          </Typography>
        </Tooltip>
        {store.href && <LinkChip label="json" href={store.href} onClose={onClose} />}
        {store.adminHref && (
          <LinkChip label={store.adminLabel ?? "admin"} href={store.adminHref} onClose={onClose} />
        )}
      </Stack>
      {store.kind === "databases" && renderDatabaseViews?.(store.name, onClose)}
    </Box>
  );
}

function ServiceSection({
  group,
  onClose,
  renderDatabaseViews,
}: {
  group: ServiceGroup;
  onClose: () => void;
  renderDatabaseViews?: RenderDatabaseViews;
}) {
  return (
    <Box sx={{ pb: 0.5, "& + &": { borderTop: 1, borderColor: "divider" } }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, pt: 1, pb: 0.5 }}>
        {group.icon && <ServiceIcon icon={group.icon} />}
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          {group.label}
        </Typography>
        {group.caption && (
          <Typography variant="caption" color="textSecondary">
            {group.caption}
          </Typography>
        )}
      </Stack>
      {group.links.map((link) => (
        <LinkRow key={link.href} link={link} onClose={onClose} />
      ))}
      {group.stores.map((store) => (
        <StoreRow
          key={`${store.kind}:${store.key}`}
          store={store}
          onClose={onClose}
          renderDatabaseViews={renderDatabaseViews}
        />
      ))}
    </Box>
  );
}

export interface ServicesMenuProps {
  /** One group per backing service, then "Other": the webui's `servicesMenuGroups`. */
  groups: ServiceGroup[];
  /**
   * Draws a database's design views under its row. Called only while the menu is open,
   * so a fetch it starts waits until someone looks. Usually a {@link DatabaseViewChips}.
   */
  renderDatabaseViews?: RenderDatabaseViews;
}

/** The Services menu's contents: each service, its admin UIs and its stores. */
export function ServicesMenuItems({
  groups,
  renderDatabaseViews,
  onClose,
}: ServicesMenuProps & { onClose: () => void }) {
  if (groups.length === 0) {
    return (
      <Typography variant="body2" color="textSecondary" sx={{ px: 2, py: 1 }}>
        No services described by the blueprint.
      </Typography>
    );
  }
  return groups.map((g) => (
    <ServiceSection
      key={g.key}
      group={g}
      onClose={onClose}
      renderDatabaseViews={renderDatabaseViews}
    />
  ));
}

export const SERVICES_MENU_WIDTH = 460;
export const DEV_MENU_WIDTH = 340;
export const ABOUT_MENU_WIDTH = 340;

export function ServicesMenu(props: ServicesMenuProps) {
  return (
    <HeaderMenu label="Services" width={SERVICES_MENU_WIDTH}>
      {(close) => <ServicesMenuItems {...props} onClose={close} />}
    </HeaderMenu>
  );
}

export interface DevMenuProps {
  /** The gateway's browsable routes, by section: the webui's `devMenuSections`. */
  sections: NavSection[];
}

/** The Dev menu's contents: gateway routes by section, and the plugin placeholder. */
export function DevMenuItems({ sections, onClose }: DevMenuProps & { onClose: () => void }) {
  return (
    <>
      {sections.map((section) => (
        <Box key={section.heading}>
          <SectionHeading>{section.heading}</SectionHeading>
          {section.links.map((link) => (
            <LinkRow key={link.href} link={link} onClose={onClose} />
          ))}
        </Box>
      ))}
      {/* Placeholder until the plugin has a page of its own to link to. */}
      {!sections.some((s) => s.heading === "Install") && <SectionHeading>Install</SectionHeading>}
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: "center", px: 1.5, mx: 0.5, py: 0.5, opacity: 0.6 }}
      >
        <ServiceIcon icon="claude" size={14} />
        <Typography variant="body2">Claude Code plugin</Typography>
        <Typography
          variant="caption"
          color="textSecondary"
          sx={{ flex: 1, textAlign: "right", fontSize: 10.5 }}
        >
          coming soon
        </Typography>
      </Stack>
    </>
  );
}

export function DevMenu(props: DevMenuProps) {
  return (
    <HeaderMenu label="Dev" width={DEV_MENU_WIDTH}>
      {(close) => <DevMenuItems {...props} onClose={close} />}
    </HeaderMenu>
  );
}

export interface AboutMenuProps {
  title?: string;
  version?: string;
  /** Project links (repository, issues, docs, licence): the webui's `aboutLinks`. */
  links: NavLink[];
}

/** The About menu's contents: the app's name and version, and its project links. */
export function AboutMenuItems({
  title = "Claude Transcripts",
  version,
  links,
  onClose,
}: AboutMenuProps & { onClose: () => void }) {
  return (
    <>
      <Stack direction="row" spacing={1.25} sx={{ alignItems: "center", px: 1.5, pt: 1, pb: 0.5 }}>
        <ServiceIcon icon="mark" size={28} />
        <Box sx={{ minWidth: 0 }}>
          <Stack direction="row" spacing={0.75} sx={{ alignItems: "baseline" }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
              {title}
            </Typography>
            {version && (
              <Typography variant="caption" color="textSecondary" sx={{ fontFamily: MONO }}>
                {displayVersion(version)}
              </Typography>
            )}
          </Stack>
          <Typography variant="caption" color="textSecondary" sx={{ display: "block" }}>
            Self-hosted history for Claude Code sessions
          </Typography>
        </Box>
      </Stack>
      {links.length > 0 && <SectionHeading>Project</SectionHeading>}
      {links.map((link) => (
        <LinkRow key={link.href} link={link} onClose={onClose} />
      ))}
    </>
  );
}

export function AboutMenu(props: AboutMenuProps) {
  return (
    <HeaderMenu label="About" width={ABOUT_MENU_WIDTH}>
      {(close) => <AboutMenuItems {...props} onClose={close} />}
    </HeaderMenu>
  );
}
