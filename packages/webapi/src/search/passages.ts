/** What of a session is embedded for search by meaning, and in what pieces (ADR 0041). */
import { isSyntheticUserText, stripSystemReminders } from "@claude-transcripts/shared";

/** Long enough to be about something, short enough to be about one thing. */
export const PASSAGE_CHARS = 800;

/** "yes", "go on": nothing to find, and similar to everything. */
const MIN_CHARS = 20;

/**
 * One turn as passages: split at blank lines and packed up to {@link PASSAGE_CHARS}. A
 * longer paragraph is cut at a line or word. Empty for tool output, which exact words
 * find better, and for turns nobody typed.
 */
export function passagesOf(turn: { role: string; text: string }): string[] {
  if (turn.role !== "user" && turn.role !== "assistant") return [];
  if (turn.role === "user" && isSyntheticUserText(turn.text)) return [];
  const out: string[] = [];
  let current = "";
  const flush = () => {
    if (current.length >= MIN_CHARS) out.push(current);
    current = "";
  };
  for (const paragraph of stripSystemReminders(turn.text).split(/\n\s*\n/)) {
    let rest = paragraph.trim();
    if (current && current.length + 2 + rest.length > PASSAGE_CHARS) flush();
    while (rest.length > PASSAGE_CHARS) {
      const window = rest.slice(0, PASSAGE_CHARS);
      // A break in the first half would leave a stub; cut hard rather than do that.
      const at = [window.lastIndexOf("\n"), window.lastIndexOf(" ")].find(
        (i) => i > PASSAGE_CHARS / 2,
      );
      current = rest.slice(0, at ?? PASSAGE_CHARS).trim();
      flush();
      rest = rest.slice(at ?? PASSAGE_CHARS).trim();
    }
    if (rest) current += (current ? "\n\n" : "") + rest;
  }
  flush();
  return out;
}
