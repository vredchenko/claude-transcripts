# 39. The UI library is a workspace package, developed in Storybook

Date: 2026-12-09

## Status

Proposed (draft PR). The open questions below are for the maintainer to decide.

## Context

The webui's components lived in `packages/webui/src/components/` beside the routes,
hooks and API client. Nothing marked which of them only draw and which fetch or route,
and most of the "drawing" ones imported their prop types from the generated API
client, so none could be rendered on its own. Seeing a state meant reaching it in the
running app, with data that happened to produce it.

## Decision

- **A new package, `@claude-transcripts/ui` (`packages/ui`)**, holds the theme, the
  presentational components and the pure display helpers (`format`, `activity`,
  `daylight`). The webui imports from it. The dependency points one way.
- **The library draws; it never fetches.** Its `package.json` doesn't list TanStack
  Router or Query, and `boundary.test.ts` fails on an import from the app, the router,
  the data layer or the generated client. Components take plain props, typed by the
  library's own structural types (`src/types.ts`). The webui passes API objects
  straight in, and its typecheck is what catches drift.
- **Storybook is where it is developed and documented.** Each component has a
  `*.stories.tsx` beside it, one story per state worth seeing, rendered in the app's
  theme. `bun run storybook` serves it on 7659. The a11y addon checks each story.
- **Published with the project site.** `pages.yml` builds it into `/storybook/` beside
  `/docs`. PRs that touch the library build it as an artifact (`storybook.yml`), and PRs
  that touch the site build the whole site as one (`pages.yml`, without deploying).
- **Private, not on npm.** The package is `private: true`, versioned in lockstep with
  the rest. [ADR 0033](0033-no-npm-package.md) dropped npm because nothing outside the
  repo used it and it needed a secret; nothing outside the repo uses this library yet.

## Consequences

- Moving a component into the library means giving it plain props first. The first PR
  moves the ones that were already pure or only imported types: `StatusChip`,
  `TokenUsageChips`, `SourceChip`, `ActivityStrip`, the highlight renderers and the
  loading, error and empty states. The rest (list, calendar, transcript, header,
  omnibox) stay in the webui until they are split into a drawing part and a data part.
- Storybook brings its own dependency tree (dev-only, kept out of the app image by
  `.dockerignore`), and the Pages deploy now runs `bun install`.

## Open questions

1. Publish to npm, or keep the package private? Publishing needs a build step (the
   package exports TypeScript source today), an npm token, and a reason to support
   outside users.
2. Interaction tests: Storybook's test runner uses Vitest, while the repo tests with
   `bun test`. Add Vitest for stories only, run stories in the existing Playwright
   suite, or skip interaction tests for now?
3. Visual regression (Chromatic or a self-hosted screenshot diff): wanted, and when?
4. How far to take the refactor in this PR versus follow-ups.
