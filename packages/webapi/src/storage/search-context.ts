/**
 * What a search hit needs beyond the index: where in its transcript it is, and what its
 * session opened with.
 *
 * Both are read from CouchDB when a search is answered rather than stored in
 * Meilisearch, so results for history indexed by an older version have them too,
 * without a reindex. Both are best-effort: a view that can't be read costs the reader
 * the extra detail, never the results.
 */
import { isSyntheticUserText, stripSystemReminders } from "@claude-transcripts/shared";
import type { ViewQueries } from "./couch";

/**
 * The chunk and the place in it that a turn's search document was made from: the last
 * two parts of its id (`toTurnSearchDocs`). Undefined for an id of any other shape.
 */
export function turnPosition(docId: string): { byteStart: number; index: number } | undefined {
  const match = /_(\d+)_(\d+)$/.exec(docId);
  return match ? { byteStart: Number(match[1]), index: Number(match[2]) } : undefined;
}

/**
 * Where each turn hit is in its session's transcript, as an entry offset: the `offset`
 * that `GET /api/sessions/{id}/transcript` would return it at. Undefined where it can't
 * be worked out.
 *
 * Counted from `chunks/entries_by_session`, whose keys are in transcript order, so the
 * answer is how many keys come before the turn's own. The `_count` reduce makes that a
 * walk down the btree, whatever the transcript's length.
 */
export async function entryIndexes(
  query: ViewQueries,
  hits: { id: string; sessionId: string }[],
): Promise<(number | undefined)[]> {
  const positions = hits.map((hit) => turnPosition(hit.id));
  const known = hits.flatMap((hit, i) => {
    const at = positions[i];
    return at ? [{ i, key: [hit.sessionId, at.byteStart, at.index] }] : [];
  });
  const out: (number | undefined)[] = hits.map(() => undefined);
  try {
    const results = await query(
      "chunks",
      "entries_by_session",
      known.map(({ key }) => ({
        startkey: [key[0]],
        endkey: key,
        inclusive_end: false,
        reduce: true,
      })),
    );
    known.forEach(({ i }, n) => {
      // No row at all is what `_count` returns for an empty range: the first entry.
      out[i] = Number(results[n]?.[0]?.value ?? 0);
    });
  } catch {
    // The hits still open their session; the reader looks for the words instead.
  }
  return out;
}

/** Longest opening prompt returned. Enough to recognise a session by, on one or two lines. */
const PROMPT_CHARS = 240;

/** How many of a session's first user turns to look through for one a person typed. */
const PROMPT_LOOKAHEAD = 8;

/** Sessions to remember the opening prompt of. */
const PROMPT_CACHE_LIMIT = 4000;

/** Opening prompts already read, by session id. Created per app, like the active-time memo. */
export type FirstPromptCache = Map<string, string>;

/** The first of these user turns that a person typed, on one line, cut to length. */
export function firstTypedPrompt(texts: string[]): string | undefined {
  const typed = texts.find((text) => !isSyntheticUserText(text));
  if (typed === undefined) return undefined;
  const line = stripSystemReminders(typed).replace(/\s+/g, " ").trim();
  return line.length > PROMPT_CHARS ? `${line.slice(0, PROMPT_CHARS - 1).trimEnd()}…` : line;
}

/**
 * What each session was opened with: the prompt a person typed first. A project's
 * sessions share its directory, host and usually its model, so this is what tells them
 * apart.
 *
 * Transcripts are append-only, so a prompt once found is final and is remembered. A
 * session without one is asked about again: it may only just have started.
 */
export async function firstPrompts(
  query: ViewQueries,
  sessionIds: string[],
  cache: FirstPromptCache,
): Promise<Map<string, string>> {
  const missing = sessionIds.filter((id) => !cache.has(id));
  try {
    const results = await query(
      "speaker_split",
      "by_role",
      missing.map((id) => ({
        startkey: [id, "user"],
        endkey: [id, "user", {}],
        reduce: false,
        limit: PROMPT_LOOKAHEAD,
      })),
    );
    missing.forEach((id, i) => {
      const texts = (results[i] ?? []).map((row) =>
        String((row.value as { text?: unknown } | null)?.text ?? ""),
      );
      const prompt = firstTypedPrompt(texts);
      if (!prompt) return;
      if (cache.size >= PROMPT_CACHE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(id, prompt);
    });
  } catch {
    // Results without the prompts are still results.
  }
  return new Map(
    sessionIds.flatMap((id) => {
      const prompt = cache.get(id);
      return prompt ? [[id, prompt] as const] : [];
    }),
  );
}
