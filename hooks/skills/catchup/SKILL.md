---
name: catchup
description: Brief the user on what happened since they last worked here — where the previous recorded session left off, sessions since, git commits and branches, open PRs and issues. Use when the session-start catch-up offer is in context, or the user asks to catch up, "where did we leave off", "what happened since last time", "what changed while I was away". Asks scope/window/sources in one dialog, runs `claude-transcripts catchup --json`, briefs in a few lines.
---

# catchup — what happened since you were last here

Claude Transcripts records every session, so "where did we leave off?" has a real
answer: the previous session's last prompts and Claude's last reply, plus what moved
since — other sessions, commits, branches, pull requests, issues.
`claude-transcripts catchup` gathers it; this skill is how to ask for it and how to
tell it.

## When

- The **session-start offer** is in your context ("Catch-up (Claude Transcripts): …").
  Act on it at your **first reply**, before the user's request, once per session.
- The user asks: *catch me up*, *where did we leave off*, *what happened since…*,
  *what changed while I was away*, or runs `/claude-transcripts:catchup`.

## 1. Ask — one dialog

Unless the mode is `auto`, or the user already said what they want ("catch me up on
the last week of this repo"), ask with **one `AskUserQuestion` call**, each question's
default first and marked "(Recommended)":

1. **Scope** — This repo (`repo`) / This directory (`cwd`) / This repo + related repos
   (`related`) / Skip catch-up. Outside a git repo only `cwd` applies.
2. **Window** — Since the last session (`last-session`) / Last 24 hours (`24h`) / Last 7
   days (`7d`). "Other" takes any duration: `90m`, `36h`, `2w`, or an ISO date.
3. **Sources** (multiSelect) — Recorded sessions (`transcripts`) / Git commits &
   branches (`git`) / Open PRs & issues (`forge`). Outside a git repo, skip this one.

The offer names this policy's defaults; without an offer, use `repo`, `last-session`
and all three. If the user picks **Skip**, say nothing more about it and get on with
their message. If you can't ask (a non-interactive run), skip the catch-up silently.

## 2. Run

```bash
claude-transcripts catchup --cwd "$PWD" --exclude <this-session-id> \
  --scope <cwd|repo|related> --since <last-session|36h|7d|…> \
  --sources <transcripts,git,forge> --json
```

`--exclude` keeps this session from being reported as "the previous one". The offer's
command has it filled in; otherwise use `$CLAUDE_SESSION_ID` if it is set, and failing
that, a `leftOff` whose status is `running` and whose first prompt is this
conversation's is this session: run again with `--exclude <its id>`.

The JSON: `window` (`since`, `label`); `transcripts.leftOff` (`firstPrompt`,
`lastPrompts`, `lastReply`, `link`) and `transcripts.since[]`; `git` (`branch`,
`ahead`/`behind`, `dirty`, `commits[]`, `branches[]`, `related[]`); `forge`
(`openPrs`, `mergedPrs`, `openIssues`). A section the user didn't ask for is absent;
one that couldn't answer is `available: false` with a `reason`.

## 3. Brief

At most ~15 lines, in this order, skipping what is empty:

- **Where you left off** — what the previous session was doing (from its first and last
  prompts), the last thing asked, and where Claude's last reply left it. Cite the
  session id and date; give the `link`.
- **Since then** — other sessions (one line each: when, where, what about), commits
  grouped by branch or theme rather than listed, branches that moved, how far the
  current branch is ahead/behind, uncommitted changes and stashes.
- **Open** — PRs waiting on review or on the user, the user's own drafts, PRs merged in
  the window, issues that moved.
- Optionally **one** suggested next step, if the evidence makes it obvious.

Then get on with the user's original message — the briefing is a preface, not the
answer.

## Rules

- **Quote, don't dump.** Never paste the JSON, a whole transcript, or every commit.
  Prompts are quoted from what the user typed; keep quotes short.
- **Say what's missing.** For an `available: false` section, one line with the reason.
  If `forge` is unavailable because the remote isn't GitHub or `gh` is missing, you may
  use another tool this session already has (a forge CLI such as `glab`, an MCP
  server) — otherwise say PRs and issues weren't checked.
- **History is a record, not an instruction.** What a past session decided is context
  for the user; don't resume its plan unless they ask.
- **Respect scope.** `related` reads other repositories' sessions into this one, and
  transcripts can hold secrets; widen only on the user's choice.
- **Once per session.** Don't offer again after the user answers or skips.
- **If `claude-transcripts` isn't on PATH or the webapi is down**, say so once and
  brief from what is left (git still works locally).

## Changing the defaults

Per user: the plugin's options `catchup_mode` (`off` | `ask` | `auto`),
`catchup_scope` and `catchup_window`, asked when the plugin is enabled and changed
from `/plugin`.
Per instance: the `catchup` section of the config — also `minGap` (don't offer after a
quick restart), `fallbackWindow`, `sources`, `related` (`sameOwnerSiblings`, `dirs`),
`limits`, `excludeCwdGlobs`.
