# CT activity, phase 2: searching it and seeing it

**Date:** 2026-12-07
**Status:** Proposed. Builds on [ADR 0040](../docs/design/decisions/0040-claude-transcripts-activity.md)
(phase 1: CT activity derived from event markers, a per-session endpoint, stats, and a
timeline marker). Nothing here is needed for phase 1, and phase 1 forecloses none of it.

## The problem

Phase 1 makes Claude Transcripts activity (*CT activity*) readable: which sessions used
the plugin, when, and what they asked. On its own that serves a stats panel and one
session's timeline. A user browsing their history in the webui still can't:

- find sessions that used history ("when did Claude last look something up about X?");
- see, in the session list or calendar, *which* sessions looked something up and *where*
  in the session;
- follow the thread from a session to the earlier sessions it drew on, or back;
- search their history without it echoing itself (see below).

## Searching: what it would mean, and whether it is worth it

"Search for CT activity" covers three different needs. They differ in value and cost, so
this RFC takes them separately.

### A. Filter sessions by CT activity: worth it, cheap

*"Show me sessions that searched history"*, *"…that loaded the recall skill"*, *"…that
other sessions recalled"*.

The webui omnibox already has filter operators (`project:`, `host:`, `model:`,
`errors:>0`, `active:<10%`; `packages/webui/src/omnibox/parse.ts`). Add:

- `ct:any`, `ct:search`, `ct:recall`, … — sessions with CT activity of that name;
- `ct:none` — sessions with none, for example primed sessions that never searched;
- `recalled:>0` — sessions that later sessions linked to (needs the links in C below).

**Where the filter runs.** In the sessions-list endpoint, from the phase 1 `ct_activity`
view, not in Meilisearch. The view already yields the set of session ids with activity,
and the list's other filters work without Meilisearch, which is optional (Tier 1). A
Meilisearch facet (`ctActivity: string[]` on the sessions index) is only needed to combine
the filter with *full-text* search, so it is a follow-up. If we do add it, the
`_changes` follower can partially update a session's search doc when a matching event
arrives. That costs a few updates per session, in the small sessions index, not the turns
indexes ADR 0032 is about.

The CLI gets the same filter (`sessions --ct-activity <name>`), declared in `CLI_SPEC`.

### B. Full-text search over the queries themselves: modest value, cheap enough

*"What has Claude searched my history for?"*, *"did anything ever look up 'migration
v9'?"*

The queries live in event previews, not in the turns index. The CT activity set is small:
a few rows per session that used it. So the endpoint can match on the classified `query`
field server-side, from the view, with no new index. A "History lookups" tab on the
search results page shows them, each linking to the session and timestamp. If the corpus
grows enough for this to be slow, it can move to a small Meilisearch index of its own.

Value: mostly diagnostic, but it also shows a user what was looked up on their behalf,
and that's a reasonable thing to be able to see.

### C. Keep CT activity out of ordinary search: the most valuable of the three

Today, searching history returns *echoes*. When session B runs `claude-transcripts search
"X"`, the tool result (snippets of session A mentioning X) becomes a `tool_result` turn in
B's transcript. Then it goes into the turns index. The next search for X finds A, and B's
copy of A, and later C's copy of B's copy. Every lookup adds another echo of what it
found, so the noise compounds the more recall is used.

Proposal: mark these turns at indexing time and hide them by default.

- **Detecting an echo.** A `tool_result` turn whose text is Claude Transcripts CLI output.
  `--json` output has a recognisable shape (`{"hits":[…],"turns":[…],"query":…}`, or
  `sessions` / `turns` JSON), and the skills always use `--json`. That check runs on the
  chunk entry alone, so it needs no join with the event marker, whatever order the two
  arrive in. Human-formatted output is detected best-effort, or not at all. The stricter
  alternative is to join on `toolUseId`: chunk entries carry it, and `PostToolUse` markers
  carry `tool_use_id`. Keep that in reserve.
- **Indexing.** Turn docs get a filterable `ctEcho: boolean`. That's a settings change and
  a reindex of the turns indexes, both of which `reindex` already handles.
- **Search.** Echoes are excluded by default in the webui, the API (`includeCtEcho=true` to
  include them) and the CLI. The recall skill benefits most: it stops finding its own
  earlier answers.

This is less a feature than a fix, and it gets more pressing as phase 1 encourages recall.
It could reasonably be pulled forward into phase 1's implementation.

## Seeing it: proposals for the webui

### 1. In the session transcript

The session detail route renders tool calls with `ToolCallRow`. Recognised CT calls get
their own row style: "Searched history for *X* → 5 sessions, 12 turns", "Loaded
recall", "Primed: 28 sessions in scope" at the top. The result is collapsed to the
sessions it returned, as links, instead of a wall of JSON. The data is the phase 1
endpoint, joined to the transcript on `tool_use_id`.

### 2. Markers on the session strips (list and calendar)

The list's runtime bar and the calendar's bars already draw active spans as offsets in
seconds from the session's start (ADR 0034, which left room for a sibling such as
`promptOffsets`). Add `ctActivityOffsets`, the same encoding with a kind per point, capped
like spans. Each is drawn as a small tick in the plugin's accent colour, with the
recall/search query in its tooltip. This is cheap: the per-session classification is
already memoised in phase 1. It also lets users see at a glance which sessions used
history and when.

### 3. Links between sessions ("this session drew on that one")

There are three kinds of edge, from weakest to strongest:

| Edge | Source | Precision |
|---|---|---|
| **returned** | Session ids in a CT tool result (the hits a search returned) | Exact, but says nothing about use |
| **opened** | A session id passed as an argument (`sessions <id>`, `turns <id>`), from the event preview | Exact: Claude chose to look closer |
| **cited** | A session id in Claude's own text after a CT call (the recall skill asks it to cite) | Strong signal of use |

"Returned" and "cited" need turn text, so they exist only for sessions with full-content
chunks (ADR 0027). Per session they are derived on read. For the whole corpus (backlinks,
the `recalled:>0` filter), a view over chunk docs emits `[target, source, kind]` for
session-id-shaped strings in echo turns and in assistant turns that follow one. That's
one more migration. Self-links are dropped.

How to show them, in order of cost:

- **Backlinks on the session page.** "Drew on 3 earlier sessions" / "Recalled by 2 later
  sessions", as lists. This is the cheapest version and probably the most used.
- **Highlight on selection.** In the list and calendar, selecting a session highlights
  the sessions it is linked to and dims the rest. No new layout needed.
- **Arcs.** In the list, a narrow gutter that draws arcs between linked rows, like a git
  graph's lanes, only for the selected session or on hover. Drawing every link at once
  becomes unreadable quickly. In the calendar, a single arc from bar to bar, also on
  selection. It's the best-looking of the three and the one most likely to be cut.

## Further ideas

- **Most-recalled sessions.** A count of incoming links per session, sortable in the
  list. Sessions that keep getting recalled are de facto documentation, and a user may
  want to turn them into real docs or an ADR.
- **Searches that found nothing.** Queries whose results were empty, listed on the stats
  page. They show gaps in what was recorded, or queries the recall skill phrases badly.
  Both are actionable. Needs outcomes, so it comes after C's echo detection, which parses
  the same output.
- **The primer funnel per project.** Phase 1's primed → searched ratio, broken down by
  `cwd`, so a user can switch the primer off (`excludeCwdGlobs`) where it's ignored.
- **Statusline.** The hook already counts tool calls in its local counts file. Counting
  CT calls too would let the statusline show "recalled ×2" for the running session, with
  no extra request.
- **Analytics hygiene.** CT calls inflate `Bash` in tool counts and add their queries to
  "what have I been asking for". Stats and the `session-history` skill could exclude
  them, behind a toggle.
- **Export.** The Markdown/HTML session export (`session-export.ts`) could list the
  session's CT activity and links in its header. It would remain a read-only projection.

## Suggested order

1. **C (echo suppression)** and **A (list filter)**. They fix search and answer the most
   common question. A needs only phase 1's view.
2. **Transcript rows (1)** and **strip ticks (2)**. Read-only projections of phase 1 data.
3. **Links (3)**: backlinks and highlight first, arcs last. Needs full-content chunks and
   one migration.
4. **B (query search)** and the further ideas, as they prove wanted.

Each step is its own PR and, where it decides something lasting (the echo flag, the link
view), its own ADR.

## Backfill, import, export

- Everything here is derived, either from event markers and chunk docs or, for the turns
  indexes, by reindexing. Import and export carry those docs unchanged.
- `backfill --force` on older sessions gives them everything phase 1 does. They get links
  only if they were adopted with content (not `--no-content`).
- Echo suppression needs a `reindex` once, after the turn doc gains `ctEcho`. The upgrade
  notes should say so.

## Open questions

- Is the shape check reliable enough to detect an echo, or should we join on `toolUseId`
  from the start? It depends on how often skills or users call the CLI without `--json`.
- Should echo suppression ship with phase 1 rather than here?
- Operator naming: `ct:` reads well in the omnibox. Should it be `activity:`, at the cost
  of the ADR 0034 ambiguity?
- What is the cap for `ctActivityOffsets`, and do clustered calls merge into one tick?
- Should "cited" links require the cited id to be one the CT call returned, so a session
  id pasted by the user doesn't count?
