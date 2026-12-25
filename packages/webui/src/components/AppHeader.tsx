/**
 * The app's header: the UI library's `Header` and menus, filled from the blueprint
 * (`nav-menus.ts`) and the omnibox. The drawing is in
 * `@claude-transcripts/ui` (`components/nav/`); this file only supplies data.
 */
import {
  AboutMenu,
  DatabaseViewChips,
  DevMenu,
  Header,
  type NavLink,
  ServicesMenu,
  SettingsMenu,
} from "@claude-transcripts/ui";
import { useQuery } from "@tanstack/react-query";
import { couchProxyUrl, useAppBlueprint } from "../api/blueprint";
import { aboutLinks, devMenuSections, servicesMenuGroups } from "../nav-menus";
import { Omnibox } from "./Omnibox";

export function AppHeader() {
  const { data: model } = useAppBlueprint();
  const title = model?.identity?.title ?? "Claude Transcripts";
  const version = model?.identity?.version;
  return (
    <Header title={title} version={version} search={<Omnibox />}>
      <ServicesMenu
        groups={servicesMenuGroups(model)}
        renderDatabaseViews={(db, onClose) => <DatabaseViews db={db} onClose={onClose} />}
      />
      <DevMenu sections={devMenuSections(model)} />
      <AboutMenu title={title} version={version} links={aboutLinks(model)} />
      <SettingsMenu />
    </Header>
  );
}

interface DesignDocsResponse {
  rows?: { doc?: { _id?: string; views?: Record<string, unknown> } }[];
}

/**
 * A database's design views, read from the database itself through the read-only
 * proxy — so the list is whatever the migrations actually installed, not a copy of
 * it. Fetched only while the menu is open (the popover mounts its content lazily).
 */
function DatabaseViews({ db, onClose }: { db: string; onClose: () => void }) {
  const { data } = useQuery({
    queryKey: ["couch-design-docs", db],
    queryFn: async () => {
      const path = `_all_docs?startkey=${encodeURIComponent('"_design/"')}&endkey=${encodeURIComponent('"_design0"')}&include_docs=true`;
      const res = await fetch(couchProxyUrl(db, path));
      if (!res.ok) throw new Error(`${res.status}`);
      return (await res.json()) as DesignDocsResponse;
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
  const views: NavLink[] = (data?.rows ?? []).flatMap((r) => {
    const design = r.doc?._id?.replace(/^_design\//, "");
    return design
      ? Object.keys(r.doc?.views ?? {}).map((view) => ({
          label: `${design}/${view}`,
          href: couchProxyUrl(db, `_design/${design}/_view/${view}?limit=100`),
          external: true,
        }))
      : [];
  });
  return <DatabaseViewChips views={views} onClose={onClose} />;
}
