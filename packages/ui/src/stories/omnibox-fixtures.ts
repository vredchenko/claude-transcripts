/**
 * Made-up omnibox data for the stories: a search preview, recent and saved searches,
 * and the inputs that put the box in each of its modes.
 */
import { HIGHLIGHT_POST, HIGHLIGHT_PRE } from "@claude-transcripts/shared";
import type { OmniboxResults, OmniboxSession, SavedFilter } from "../types";

const mark = (s: string) => `${HIGHLIGHT_PRE}${s}${HIGHLIGHT_POST}`;

export const TEXT_QUERY = "flaky test";

export const RESULTS: OmniboxResults = {
  enabled: true,
  hits: [
    {
      sessionId: "3f9c2a71-0d4e-4b8a-9e51-7c2d8a1f6b30",
      cwd: "/home/dev/projects/api",
      model: "claude-opus-5-5",
    },
    { sessionId: "a81e4d09-6c37-4f12-b0a8-52e9d7c1f4a6", cwd: "/home/dev/projects/webui" },
  ],
  turns: [
    {
      sessionId: "3f9c2a71-0d4e-4b8a-9e51-7c2d8a1f6b30",
      role: "user",
      snippet: `the ${mark("flaky")} ${mark("test")} in ingest.test.ts fails about one run in ten`,
      cwd: "/home/dev/projects/api",
    },
    {
      sessionId: "a81e4d09-6c37-4f12-b0a8-52e9d7c1f4a6",
      role: "assistant",
      snippet: `It was ${mark("flaky")} because the ${mark("test")} raced the debounce timer.`,
      cwd: "/home/dev/projects/webui",
    },
  ],
};

/** The session on screen, with more matches than the preview lists. */
export const SESSION: OmniboxSession = {
  sessionId: "3f9c2a71-0d4e-4b8a-9e51-7c2d8a1f6b30",
  results: {
    turns: [
      RESULTS.turns[0]!,
      {
        sessionId: "3f9c2a71-0d4e-4b8a-9e51-7c2d8a1f6b30",
        role: "tool_result",
        snippet: `ingest.test.ts: 1 ${mark("flaky")} ${mark("test")} retried, 41 passed`,
        cwd: "/home/dev/projects/api",
      },
    ],
    total: 14,
  },
};
export const SESSION_NO_MATCHES: OmniboxSession = {
  sessionId: SESSION.sessionId,
  results: { turns: [], total: 0 },
};

export const NO_RESULTS: OmniboxResults = { enabled: true, hits: [], turns: [] };
export const SEARCH_OFF: OmniboxResults = { enabled: false, hits: [], turns: [] };

export const RECENT: string[] = [
  "flaky test",
  "model:claude-opus-5-5",
  "yesterday",
  ">open fauxton",
];

export const SAVED: SavedFilter[] = [
  { name: "API on the workstation", query: "cwd:/home/dev/projects/api host:workstation" },
  { name: "Opus only", query: "model:claude-opus-5-5" },
];

export const FILTERS_QUERY = "cwd:/home/dev/projects/api model:claude-opus-5-5 host:workstation";
export const INVALID_FILTER_QUERY = "colour:red model:claude-opus-5-5";
export const SESSION_ID_QUERY = "3f9c2a71";

export const LONG_QUERY =
  "why does the ingest endpoint return 413 for transcripts over sixteen megabytes when the " +
  "chunking helper is supposed to split anything larger than the CouchDB attachment limit";
