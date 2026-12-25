/**
 * The pure parts of the search results page: URL state → API params, paging
 * math, and hits → sessions.
 *
 * Kept out of the component so they can be tested without a DOM. These are exactly the
 * bits worth testing — an off-by-one in the offset silently skips or repeats a row, and
 * a wrong page count either hides results or offers an empty page.
 */
import type { SearchParams, SearchResponse, SearchSession, TurnHit } from "./api/generated";

/** Results per page, per index. Enough to scan, small enough to render instantly. */
export const PAGE_SIZE = 20;

/** The query-string state the `/search` route owns. */
export interface SearchRouteSearch {
  q?: string;
  page?: number;
  cwd?: string;
  model?: string;
  hostname?: string;
  source?: string;
  /** Search inside this one session (its full id) instead of all of them. */
  session?: string;
}

/** Filter keys, in the order the page renders their controls. */
export const FILTER_KEYS = ["cwd", "model", "hostname", "source"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

/**
 * Project URL state onto the API's query parameters.
 *
 * Empty filters are omitted rather than sent blank: they're part of the react-query
 * cache key, so `?model=` and no model at all must not look like two different queries.
 */
export function toSearchParams(state: SearchRouteSearch, pageSize = PAGE_SIZE): SearchParams {
  const page = pageNumber(state);
  const params: SearchParams = {
    q: (state.q ?? "").trim(),
    limit: pageSize,
    offset: (page - 1) * pageSize,
  };
  for (const key of FILTER_KEYS) {
    const value = state[key];
    if (value) params[key] = value;
  }
  if (state.session) params.session = state.session;
  return params;
}

/** Current page, 1-based, defended against junk in the URL. */
export function pageNumber(state: SearchRouteSearch): number {
  const raw = Number(state.page);
  return Number.isFinite(raw) && raw > 1 ? Math.floor(raw) : 1;
}

/**
 * How many pages the pager should offer.
 *
 * Sessions and turns are paged together by one offset, so the count follows whichever
 * index has more matches — stopping at the shorter one would strand the tail of the
 * longer. Always at least 1, so the pager never renders a zero-page control.
 */
export function pageCount(
  totals: { sessions: number; turns: number },
  pageSize = PAGE_SIZE,
): number {
  const most = Math.max(totals.sessions ?? 0, totals.turns ?? 0);
  return Math.max(1, Math.ceil(most / pageSize));
}

/** Everything one page of results has about one session. */
export interface SessionResult {
  session: SearchSession;
  /** Its matching turns, best first. */
  turns: TurnHit[];
  /** Its own fields that matched. */
  matchedIn: string[];
}

/**
 * A page of hits as one entry per session, in the order the index ranked them:
 * sessions with matching turns first, by their best turn, then those that matched on
 * their fields alone. A hit whose session the store no longer has is dropped, since
 * there is nothing left to open.
 */
export function groupBySession(
  data: Pick<SearchResponse, "hits" | "turns" | "sessions"> | undefined,
): SessionResult[] {
  if (!data) return [];
  const sessions = new Map(data.sessions.map((s) => [s.sessionId, s]));
  const groups = new Map<string, SessionResult>();
  const groupOf = (id: string): SessionResult | undefined => {
    const session = sessions.get(id);
    if (!session) return undefined;
    const group = groups.get(id) ?? { session, turns: [], matchedIn: [] };
    groups.set(id, group);
    return group;
  };
  for (const turn of data.turns) groupOf(turn.sessionId)?.turns.push(turn);
  for (const hit of data.hits) groupOf(hit.sessionId)?.matchedIn.push(...(hit.matchedIn ?? []));
  return [...groups.values()];
}
