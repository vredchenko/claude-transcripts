/**
 * Runs CouchDB view functions in this process, for a backend that has no CouchDB.
 *
 * The folder store indexes docs with the very functions the migrations install as design
 * docs, so what counts as a prompt, or which model came first, is written down once. The
 * source comes from `@claude-transcripts/shared` and is never input.
 */
import type { DesignDoc } from "@claude-transcripts/shared";

export interface ViewRow {
  key: any;
  value: any;
}

type Emit = (key: unknown, value: unknown) => void;
type Reduce = (keys: null, values: unknown[], rereduce: boolean) => any;

function sourceOf(design: DesignDoc, view: string): { map: string; reduce?: string } {
  const def = design.views[view];
  if (!def) throw new Error(`${design._id} has no view "${view}"`);
  return def;
}

/** The rows a view emits for one doc. A map that throws emits none, as in CouchDB. */
export function mapView(design: DesignDoc, view: string): (doc: unknown) => ViewRow[] {
  let rows: ViewRow[] = [];
  const emit: Emit = (key, value) => rows.push({ key, value });
  const map = new Function("emit", `return (${sourceOf(design, view).map});`)(emit) as (
    doc: unknown,
  ) => void;
  return (doc) => {
    rows = [];
    try {
      map(doc);
    } catch (err) {
      console.error(`[views] ${design._id}/${view} failed on a doc (skipped):`, err);
      return [];
    }
    return rows;
  };
}

/** Merge values a view emitted, or merged before, into one. */
export function reduceView(design: DesignDoc, view: string): (values: unknown[]) => any {
  const reduce = new Function(`return (${sourceOf(design, view).reduce});`)() as Reduce;
  return (values) => reduce(null, values, true);
}
