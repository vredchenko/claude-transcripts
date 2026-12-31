/**
 * Export: every session doc, a page at a time, whatever store holds them. The CLI's
 * `export` writes a bundle from it (docs/design/bundles.md); transcripts come from
 * `/api/s3`.
 */
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppContext } from "../context";
import { validationHook } from "./validation";

const ErrorSchema = z.object({ error: z.string() }).openapi("ApiError");

const ExportPageSchema = z
  .object({
    /** Docs as stored: events, summaries and chunks, of every version that wrote one. */
    docs: z.array(z.record(z.string(), z.unknown())),
    /** Pass as `after` for the next page; null on the last one. */
    next: z.string().nullable(),
  })
  .openapi("ExportPage");

const docsRoute = createRoute({
  method: "get",
  path: "/export/docs",
  operationId: "exportDocs",
  summary: "Every event, summary and chunk doc, a page at a time",
  request: {
    query: z.object({
      after: z.string().optional().openapi({ description: "`next` from the previous page." }),
      limit: z.coerce
        .number()
        .int()
        .positive()
        .max(1000)
        .default(500)
        .openapi({ description: "Page size. A page can hold fewer docs and not be the last." }),
    }),
  },
  responses: {
    200: { content: { "application/json": { schema: ExportPageSchema } }, description: "A page" },
    400: {
      content: { "application/json": { schema: ErrorSchema } },
      description: "Invalid request",
    },
    500: { content: { "application/json": { schema: ErrorSchema } }, description: "Error" },
  },
});

export function exportRoutes(ctx: AppContext) {
  const app = new OpenAPIHono({ defaultHook: validationHook });
  app.openapi(docsRoute, async (c) =>
    c.json(await ctx.store.exportPage(c.req.valid("query")), 200),
  );
  return app;
}
