import { describe, expect, test } from "bun:test";
import template from "../../../../config/config.template.json";
import { buildAppBlueprint } from "./build";
import { resolveStorage } from "./storage";
import type { AppConfigFile } from "./types";

const config = (storage?: AppConfigFile["storage"]) =>
  ({ ...template, ...(storage ? { storage } : {}) }) as unknown as AppConfigFile;

describe("storage", () => {
  test("is the servers unless the config says otherwise", () => {
    expect(resolveStorage(config())).toBe("server");
    expect(buildAppBlueprint(config()).storage).toBe("server");
    expect(buildAppBlueprint(config("server"))).toEqual(buildAppBlueprint(config()));
  });

  test("an unknown value is an error", () => {
    expect(() => resolveStorage({ storage: "sqlite" as "folder" })).toThrow('"sqlite"');
  });

  test("a folder instance has no servers in its picture, services or stores", () => {
    const app = buildAppBlueprint(config("folder"));
    const text = JSON.stringify([app.services, app.topology, app.servicesMenu]);
    expect(text).not.toMatch(/"(couchdb|garage|fossil|meilisearch)/);
    expect(app.stores).toMatchObject({ databases: {}, indexes: {}, repositories: {} });
    expect(app.features.meilisearch).toBe(false);
    const keys = new Set(app.topology.nodes.map((n) => n.key));
    expect(keys.has("folder")).toBe(true);
    expect(app.topology.edges.every((e) => keys.has(e.from) && keys.has(e.to))).toBe(true);
  });

  test("it searches with a Meilisearch it is pointed at", () => {
    const app = buildAppBlueprint(config("folder"), { MEILI_HOST: "http://127.0.0.1:7700" });
    expect(app.features.meilisearch).toBe(true);
    expect(app.services.some((s) => s.key === "meilisearch")).toBe(true);
  });
});
