/**
 * Is this stored doc part of someone's history, or the instance's own bookkeeping?
 *
 * Bookkeeping never leaves an instance. `_design/*` belongs to migrations, and a stale
 * copy could overwrite the target's views. `schema_version` describes one database's
 * position; a bundle's manifest records the source's. `search_checkpoint` names an offset
 * in one particular CouchDB's change feed and means nothing anywhere else. The checkpoint
 * has been a `_local/` doc since #89, which listings leave out, so that clause only
 * catches the ordinary doc an older instance may still hold.
 */
export function isSessionDoc(id: string, type?: unknown): boolean {
  if (id.startsWith("_design/")) return false;
  if (id === "schema_version" || type === "schema_version") return false;
  if (id === "search_checkpoint" || type === "search_checkpoint") return false;
  return true;
}
