/** Combining keyword results with results by meaning (ADR 0041). */

/** The usual constant: large enough that first place in one list can't outvote two lists. */
const K = 60;

/**
 * Reciprocal rank fusion: best first, scored by position alone, since a keyword score and
 * a cosine have no common scale. Ties keep the order of the first list.
 */
export function fuseRankings(...rankings: string[][]): string[] {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, i) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (K + i + 1));
    });
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/**
 * Is the query after exact words? Quoted, or holding something shaped like an identifier:
 * `snake_case`, `camelCase`, `ThreePartNames`, a path, a flag, a file name. Meaning only
 * adds noise to those. Names like GitHub and acronyms don't count: they turn up in
 * ordinary questions.
 */
export function wantsExactWords(query: string): boolean {
  return /"|[_/\\]|\b[a-z]+[A-Z]|\b(?:[A-Z][a-z]+){3}|(?:^|\s)--?\w|\w\.\w/.test(query);
}
