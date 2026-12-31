import type { AppConfigFile, EnvLike, ServiceDef, TopologyModel, TopologyNodeDef } from "./types";

/**
 * Where sessions are kept (ADR 0040): `server` is CouchDB and S3, `folder` is a directory
 * of files the webapi manages itself.
 */
export type StorageKind = "server" | "folder";

/** The configured backend. An unknown one is an error: guessing could record history where nobody looks. */
export function resolveStorage(config: Pick<AppConfigFile, "storage">): StorageKind {
  const { storage = "server" } = config;
  if (storage === "server" || storage === "folder") return storage;
  throw new Error(`config: storage = ${JSON.stringify(storage)} — use "server" or "folder"`);
}

/**
 * Whether to search with Meilisearch. A folder instance is meant to need no server, so
 * there it takes an address as well as the feature flag, which is on by default.
 */
export function usesMeilisearch(config: AppConfigFile, env: EnvLike): boolean {
  if (config.features.meilisearch !== true) return false;
  return resolveStorage(config) === "server" || Boolean(env.MEILI_HOST);
}

const FOLDER_NODE: TopologyNodeDef = {
  key: "folder",
  label: "History folder",
  caption: "source of truth",
  role: "store",
  rank: 3,
  lane: "store",
  level: "compact",
  ref: "design/decisions/0040-session-files-as-the-record.md",
  summary: "Docs and transcripts as files, with an index that is rebuilt from them.",
};

/** The services and picture of an instance that keeps its history in a folder. */
export function folderInstance(
  services: ServiceDef[],
  topology: TopologyModel,
  meilisearch: boolean,
): { services: ServiceDef[]; topology: TopologyModel } {
  const isAbsent = (key?: string) =>
    /^(couchdb|garage|fossil)/.test(key ?? "") ||
    (!meilisearch && (key ?? "").startsWith("meilisearch"));
  const nodes = [...topology.nodes.filter((n) => !isAbsent(n.serviceKey)), FOLDER_NODE];
  const keys = new Set(nodes.map((n) => n.key));
  return {
    services: services
      .filter((s) => !isAbsent(s.key))
      .map((s) =>
        s.dependsOn ? { ...s, dependsOn: s.dependsOn.filter((key) => !isAbsent(key)) } : s,
      ),
    topology: {
      ...topology,
      nodes,
      edges: [
        ...topology.edges.filter((e) => keys.has(e.from) && keys.has(e.to)),
        {
          from: "webapi",
          to: FOLDER_NODE.key,
          kind: "curated-write",
          label: "reads + writes",
          level: "compact",
        },
      ],
      groups: topology.groups.map((g) => ({
        ...g,
        members: [
          ...g.members.filter((m) => keys.has(m)),
          ...(g.key === "stores" ? [FOLDER_NODE.key] : []),
        ],
      })),
    },
  };
}
