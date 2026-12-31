/**
 * Migration admin routes — drive the self-built CouchDB migration engine (ADR 0021)
 * over the webapi. The CLI's `migrate` command calls these; migrations run on the
 * sessions database. Status is a safe GET; up/down are POSTs and support `dryRun`.
 */

import { latestVersion, migrateDown, migrateStatus, migrateUp } from "@claude-transcripts/shared";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppContext } from "../context";
import { makeMigrationContext } from "../storage/migrations";
import { validationHook } from "./validation";

const StepSchema = z.object({ id: z.number(), name: z.string() }).openapi("MigrationStep");

const AppliedSchema = z
  .object({ id: z.number(), name: z.string(), at: z.string() })
  .openapi("AppliedMigration");

const StatusSchema = z
  .object({
    currentVersion: z.number(),
    latestVersion: z.number(),
    pending: z.array(StepSchema),
    history: z.array(AppliedSchema),
  })
  .openapi("MigrationStatus");

const RunResultSchema = z
  .object({
    direction: z.enum(["up", "down"]).openapi("MigrationDirection"),
    fromVersion: z.number(),
    toVersion: z.number(),
    applied: z.array(StepSchema),
    dryRun: z.boolean(),
    log: z.array(z.string()),
  })
  .openapi("MigrationRunResult");

const ErrorSchema = z.object({ error: z.string() }).openapi("ApiError");

const UpBodySchema = z.object({ to: z.number().optional(), dryRun: z.boolean().optional() });
const DownBodySchema = z.object({ steps: z.number().optional(), dryRun: z.boolean().optional() });

const statusRoute = createRoute({
  method: "get",
  path: "/migrate/status",
  operationId: "migrateStatus",
  responses: {
    200: {
      content: { "application/json": { schema: StatusSchema } },
      description: "Migration status",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const upRoute = createRoute({
  method: "post",
  path: "/migrate/up",
  operationId: "migrateUp",
  request: {
    body: { content: { "application/json": { schema: UpBodySchema } }, required: false },
  },
  responses: {
    200: { content: { "application/json": { schema: RunResultSchema } }, description: "Applied" },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

const downRoute = createRoute({
  method: "post",
  path: "/migrate/down",
  operationId: "migrateDown",
  request: {
    body: { content: { "application/json": { schema: DownBodySchema } }, required: false },
  },
  responses: {
    200: {
      content: { "application/json": { schema: RunResultSchema } },
      description: "Rolled back",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

export function migrateRoutes(ctx: AppContext) {
  const app = new OpenAPIHono({ defaultHook: validationHook });
  const route = app as unknown as {
    openapi: (r: unknown, h: (c: any) => unknown) => void;
  };

  // Migrations bring a database's views up to date. A folder has none: its index carries
  // the version it was built for and is rebuilt when that changes. So there it is always
  // at the latest version, with nothing to run.
  const latest = latestVersion();
  const upToDate = (direction: "up" | "down", dryRun = false) => ({
    direction,
    fromVersion: latest,
    toVersion: latest,
    applied: [],
    dryRun,
    log: ["nothing to migrate: this instance keeps its history in a folder"],
  });

  route.openapi(statusRoute, async (c: any) => {
    if (!ctx.couch) {
      return c.json({ currentVersion: latest, latestVersion: latest, pending: [], history: [] });
    }
    const lines: string[] = [];
    const mig = makeMigrationContext(ctx.couch.db("sessions"), (m) => lines.push(m));
    try {
      const status = await migrateStatus(mig);
      return c.json(status);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  route.openapi(upRoute, async (c: any) => {
    const body = (await c.req.json().catch(() => ({}))) as { to?: number; dryRun?: boolean };
    if (!ctx.couch) return c.json(upToDate("up", body.dryRun));
    const lines: string[] = [];
    const mig = makeMigrationContext(ctx.couch.db("sessions"), (m) => lines.push(m));
    try {
      const result = await migrateUp(mig, { to: body.to, dryRun: body.dryRun });
      return c.json({ ...result, log: lines });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  route.openapi(downRoute, async (c: any) => {
    const body = (await c.req.json().catch(() => ({}))) as { steps?: number; dryRun?: boolean };
    if (!ctx.couch) return c.json(upToDate("down", body.dryRun));
    const lines: string[] = [];
    const mig = makeMigrationContext(ctx.couch.db("sessions"), (m) => lines.push(m));
    try {
      const result = await migrateDown(mig, { steps: body.steps, dryRun: body.dryRun });
      return c.json({ ...result, log: lines });
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  return app;
}
