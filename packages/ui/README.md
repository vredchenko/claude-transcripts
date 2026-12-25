# @claude-transcripts/ui

Claude Transcripts' UI library: the theme, the presentational components and the pure
helpers they draw with. The webui imports it; nothing here fetches data, routes or
knows about the API client ([ADR 0039](../../docs/design/decisions/0039-ui-library-with-storybook.md)).

```bash
bun run storybook        # from the repo root: http://127.0.0.1:7659
bun run build:storybook  # → packages/ui/storybook-static/
```

The published copy is under `/storybook/` on the project site, built by `pages.yml`
when it is run by hand from `main`. A PR that touches this package gets the built
Storybook as an artifact, and its stories tested (`storybook.yml`).

```bash
bun run build:storybook && bun run test:stories   # every story renders, no errors
```

`tests/browser/stories/` opens each story in Playwright (Chromium) and fails on an
exception, a console error, or a story that drew nothing. A new story is tested with no
extra code.

## Rules

- **Props in, pixels out.** A component takes everything it shows as props. If it
  needs data, the webui fetches it and passes it down. `src/boundary.test.ts` fails on
  an import from the app, TanStack Router or Query, or the generated API client.
- **Links and navigation through the bridge.** A component that links into the app,
  navigates on click or lists a session's data links calls `useUiBridge()`
  (`src/bridge.tsx`) and builds paths with `appHref`. The webui supplies its router and
  blueprint (`packages/webui/src/ui-bridge.tsx`); Storybook gets plain anchors.
- **The library's own types.** Shapes a component takes are declared in `src/types.ts`,
  structurally, so the API's objects pass straight in.
- **A story per state.** Every component has `Component.stories.tsx` beside it. When
  you change a component, add or update the story for the state you changed: running
  and ended, with and without data, long text, hostile input. Stories render in the
  app's one theme (dark Gruvbox).
- **Colours from the theme.** Use palette tokens, not hex values, and not theme paths
  in a `color` prop (the webui's `theme-color-props.test.ts` checks this package too).

## Code

| Path (`src/`) | Holds |
|---------------|-------|
| `theme.ts` | The one MUI theme and its fonts. |
| `layout.ts` | The app shell's measurements components lay out around: the app bar's height, where a sticky header sticks. |
| `types.ts` | The data shapes components take. |
| `bridge.tsx` | `UiBridgeProvider`/`useUiBridge`: the app's link component, `navigate`, session data links. |
| `format.ts`, `activity.ts`, `daylight.ts`, `sessions-view.ts` | Pure display helpers: times, durations, counts, active spans, daylight, day and week placement. |
| `transcript-entry.ts`, `transcript-timeline.ts` | A transcript line's label and preview; folding a transcript into dialogue turns and runs of tool calls. |
| `omnibox/` | The omnibox's pure logic: input parsing and where Enter goes (`parse.ts`), `>` commands (`commands.ts`). |
| `components/` | Components, each with its stories; `components/sessions/` holds the list and its row, and the calendar with its hover card and detail panel; `components/transcript/` the transcript readers (timeline, raw lines, tool rows, one speaker's turns); `components/nav/` the header, its menus, data freshness and the export menu; `components/omnibox/` the header's search box; `components/search/` a session in the search results. |
| `stories/` | Story-only material: made-up sessions and the calendar's week (`fixtures.ts`), transcripts (`transcript-fixtures.ts`), header menus (`nav-fixtures.ts`), omnibox data (`omnibox-fixtures.ts`), and the brand sheet. |
| `Introduction.mdx` | The Storybook landing page. |
| `index.ts` | The package's exports. |

`.storybook/` configures Storybook: the framework, the theme decorator, dark docs pages.

**Known gap:** the docs' props tables and Controls list only the props a story sets.
Storybook reads prop types through the TypeScript compiler API, which TypeScript 7 (the
repo's) dropped; Storybook's fix is to install TypeScript 6 beside it under an alias.
