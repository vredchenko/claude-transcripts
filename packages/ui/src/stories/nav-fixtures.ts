/**
 * Made-up header menus for the Navigation stories: the shapes the webui's `nav-menus.ts`
 * projects from a blueprint, for a bundled stack on example hosts. Fixed values, so
 * every render is the same.
 */
import type { NavLink, NavSection, ServiceGroup } from "../types";

export const TITLE = "Claude Transcripts";
export const VERSION = "0.16.0";

const COUCHDB: ServiceGroup = {
  key: "couchdb",
  label: "CouchDB",
  caption: "documents",
  icon: "couchdb",
  links: [
    {
      label: "Fauxton",
      href: "http://localhost:7652/_utils/",
      subline: "http://localhost:7652/_utils/",
      title: "CouchDB's own admin UI.",
      external: true,
    },
  ],
  stores: [
    {
      kind: "databases",
      key: "sessions",
      name: "claude_transcripts_sessions",
      href: "/api/couch/claude_transcripts_sessions/",
      adminHref: "http://localhost:7652/_utils/#database/claude_transcripts_sessions/_all_docs",
      adminLabel: "fauxton",
    },
  ],
};

const GARAGE: ServiceGroup = {
  key: "garage",
  label: "Garage",
  caption: "S3 blobs",
  icon: "garage",
  links: [
    {
      label: "Garage Web UI",
      href: "http://localhost:7654/",
      subline: "http://localhost:7654/",
      external: true,
    },
  ],
  stores: [{ kind: "buckets", key: "sessions", name: "claude-transcripts-sessions" }],
};

const MEILISEARCH: ServiceGroup = {
  key: "meilisearch",
  label: "Meilisearch",
  caption: "search",
  icon: "meilisearch",
  links: [
    {
      label: "Endpoint",
      href: "http://localhost:7656/",
      subline: "http://localhost:7656/",
      external: true,
    },
  ],
  stores: [
    {
      kind: "indexes",
      key: "turns",
      name: "claude_transcripts_turns",
      href: "http://localhost:7656/indexes/claude_transcripts_turns",
    },
  ],
};

/** A service with no admin UI linked: just its stores. */
export const FOSSIL_NO_ADMIN: ServiceGroup = {
  key: "fossil",
  label: "Fossil",
  caption: "git snapshots",
  icon: "fossil",
  links: [],
  stores: [
    {
      kind: "repositories",
      key: "snapshots",
      name: "snapshots",
      href: "/api/fossil/snapshots/json/timeline/checkin",
    },
  ],
};

const OTHER: ServiceGroup = {
  key: "other",
  label: "Other",
  links: [
    {
      label: "grafana",
      href: "https://grafana.example.org/",
      subline: "https://grafana.example.org/",
      external: true,
    },
  ],
  stores: [],
};

export const SERVICE_GROUPS: ServiceGroup[] = [
  COUCHDB,
  GARAGE,
  MEILISEARCH,
  FOSSIL_NO_ADMIN,
  OTHER,
];

/** The design views a database row lists under it, as the webui reads them. */
export const DATABASE_VIEWS: NavLink[] = ["by_session", "by_time", "errors"].map((view) => ({
  label: `events/${view}`,
  href: `/api/couch/claude_transcripts_sessions/_design/events/_view/${view}?limit=100`,
  external: true,
}));

export const DEV_SECTIONS: NavSection[] = [
  {
    heading: "API",
    links: [
      { label: "API reference", href: "/api/docs", subline: "/api/docs", title: "Scalar." },
      { label: "OpenAPI spec", href: "/api/openapi.json", subline: "/api/openapi.json" },
      { label: "Blueprint", href: "/api/blueprint", subline: "/api/blueprint" },
    ],
  },
  {
    heading: "Docs",
    links: [{ label: "Documentation", href: "/docs/", subline: "/docs/" }],
  },
];

const REPO = "https://github.com/example/claude-transcripts";
export const ABOUT_LINKS: NavLink[] = [
  { label: "Source repository", href: REPO, subline: "example/claude-transcripts", external: true },
  {
    label: "Issues",
    href: `${REPO}/issues`,
    subline: "example/claude-transcripts/issues",
    external: true,
  },
  { label: "Docs source", href: `${REPO}/tree/main/docs`, subline: "Markdown", external: true },
  { label: "License", href: `${REPO}/blob/main/LICENSE`, subline: "LICENSE", external: true },
];
