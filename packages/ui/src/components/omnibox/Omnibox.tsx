/**
 * The omnibox, drawn: the header's one box for filters, full-text search, id jumps,
 * date phrases, operators, saved filters, recent searches and `>` commands.
 *
 * - Enter: act on what the input is (filter, open, search), or on the selected item
 * - Shift+Enter: full-text search inside transcripts, across all sessions
 * - Ctrl+K / Cmd+K: focus + select-all
 * - Esc: close the dropdown, then clear
 * - Up/Down: move through the dropdown's items
 *
 * With a `session` on screen there are two places to look, and the dropdown offers both:
 * Enter finds free text in that session, Shift+Enter searches all of them.
 *
 * It owns only what the box itself does (open, selection, keys). The query, the search
 * preview, recent and saved searches come in as props; what Enter leads to goes out
 * through `onSubmit` as an {@link OmniboxTarget}, which the app turns into a route.
 */

import {
  Box,
  Chip,
  ClickAwayListener,
  List,
  ListItemButton,
  ListItemText,
  ListSubheader,
  Paper,
  Popper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatCount, projectName, roleLabel, rowTime } from "../../format";
import { COMMANDS, type CommandDef } from "../../omnibox/commands";
import {
  isKnownOperator,
  type OmniboxTarget,
  OPERATORS,
  type OperatorToken,
  omniboxTarget,
  parseOmniboxInput,
} from "../../omnibox/parse";
import { MONO } from "../../theme";
import type { OmniboxResults, OmniboxSession, OmniboxTurn, SavedFilter } from "../../types";
import { MarkedSnippet } from "../HighlightedText";

export interface OmniboxProps {
  /** What's in the box. */
  query: string;
  onQueryChange: (query: string) => void;
  /** The search preview for `query`, once it has arrived. */
  results?: OmniboxResults;
  /** The session on screen, if any: adds searching inside it. */
  session?: OmniboxSession;
  /** A search for `query` is under way. */
  searching?: boolean;
  /** Most recent first. */
  recentSearches?: string[];
  savedFilters?: SavedFilter[];
  /** Enter, Shift+Enter or a picked hit: where to go. */
  onSubmit: (target: OmniboxTarget) => void;
  /** A `>` command was picked. */
  onCommand: (command: CommandDef) => void;
}

/** One pickable row of the dropdown. */
interface Item {
  key: string;
  primary: ReactNode;
  secondary?: ReactNode;
  mono?: boolean;
  onSelect: () => void;
}

type Block = { items: Item[]; header?: string } | { node: ReactNode; key: string };

export function Omnibox({
  query,
  onQueryChange,
  results,
  session,
  searching = false,
  recentSearches = [],
  savedFilters = [],
  onSubmit,
  onCommand,
}: OmniboxProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const idBase = useId();
  const trimmed = query.trim();
  const parsed = useMemo(() => parseOmniboxInput(trimmed), [trimmed]);

  const setQuery = useCallback(
    (q: string) => {
      onQueryChange(q);
      setActive(-1);
    },
    [onQueryChange],
  );

  // Global keyboard shortcut: Ctrl+K / Cmd+K.
  useEffect(() => {
    const handler = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const submit = useCallback(
    (target: OmniboxTarget | undefined) => {
      if (!target) return;
      setOpen(false);
      setActive(-1);
      onSubmit(target);
    },
    [onSubmit],
  );

  const runCommand = useCallback(
    (cmd: CommandDef) => {
      onCommand(cmd);
      setQuery("");
      setOpen(false);
    },
    [onCommand, setQuery],
  );

  const pick = useCallback(
    (q: string) => {
      setQuery(q);
      inputRef.current?.focus();
    },
    [setQuery],
  );

  const target = useMemo(
    () => omniboxTarget(trimmed, undefined, session !== undefined),
    [trimmed, session],
  );
  const finds = target?.kind === "find";

  const blocks = useMemo<Block[]>(() => {
    const out: Block[] = [];
    // Offered whatever the input parses as: "today" or "cafe" may be a word to look for.
    if (session && trimmed && parsed.mode !== "command") {
      out.push({
        items: [
          {
            key: "find",
            primary: (
              <Typography variant="body2" color="primary" sx={{ overflowWrap: "anywhere" }}>
                Find "{trimmed}" in this session
              </Typography>
            ),
            secondary: finds ? "Enter" : undefined,
            onSelect: () => submit({ kind: "find", query: trimmed }),
          },
        ],
      });
    }
    if (parsed.mode === "command" && parsed.command !== undefined) {
      const matching = COMMANDS.filter((c) => c.match(parsed.command!));
      out.push(
        matching.length > 0
          ? {
              header: "Commands",
              items: matching.map((cmd) => ({
                key: `c-${cmd.name}`,
                primary: cmd.name,
                secondary: cmd.description,
                mono: true,
                onSelect: () => runCommand(cmd),
              })),
            }
          : { key: "no-command", node: <Note>No matching commands.</Note> },
      );
    } else if (parsed.mode === "date" && parsed.dateRange) {
      out.push({
        key: "date",
        node: <DatePreview from={parsed.dateRange.from} to={parsed.dateRange.to} />,
      });
    } else if (parsed.mode === "id" && parsed.idPrefix) {
      out.push({ key: "id", node: <IdPreview id={parsed.idPrefix} /> });
    } else if (parsed.mode === "operator" && parsed.operators) {
      out.push({ key: "filters", node: <FilterChips operators={parsed.operators} /> });
    } else if (trimmed) {
      if (results?.enabled === false) {
        out.push({
          key: "off",
          node: <Note>Search is unavailable — Meilisearch isn't configured.</Note>,
        });
      } else {
        // This session's own matches are listed apart, so the rest are the others'.
        const elsewhere = (r: { sessionId: string }) => r.sessionId !== session?.sessionId;
        const hits = (results?.hits ?? []).filter(elsewhere);
        const turns = (results?.turns ?? []).filter(elsewhere);
        const here = session?.results?.turns ?? [];
        const total = session?.results?.total ?? 0;
        const openSession = (sessionId: string, at: { q?: string; entry?: number } = {}) =>
          submit({ kind: "session", query: trimmed, sessionId, ...at });
        const now = Date.now();
        const turnItem = (key: string, t: OmniboxTurn): Item => ({
          key,
          primary: (
            <Box component="span" sx={{ overflowWrap: "anywhere" }}>
              <Chip
                component="span"
                size="small"
                label={roleLabel(t.role)}
                sx={{ mr: 1, height: 18, fontSize: 10 }}
              />
              <MarkedSnippet snippet={t.snippet} />
            </Box>
          ),
          // Which session it was in only needs saying when it isn't the one on screen.
          secondary: (
            <span style={{ fontFamily: MONO, fontSize: 11 }}>
              {(elsewhere(t)
                ? [
                    projectName(t.cwd),
                    t.timestamp && rowTime(t.timestamp, now),
                    t.sessionId.slice(0, 8),
                  ]
                : [t.timestamp && rowTime(t.timestamp, now)]
              )
                .filter(Boolean)
                .join(" · ")}
            </span>
          ),
          onSelect: () => openSession(t.sessionId, { q: trimmed, entry: t.entryIndex }),
        });
        out.push({
          items: [
            {
              key: "see-all",
              primary: (
                <Typography variant="body2" color="primary" sx={{ overflowWrap: "anywhere" }}>
                  {session
                    ? `Search all sessions for "${trimmed}" →`
                    : `Search inside transcripts for "${trimmed}" →`}
                </Typography>
              ),
              secondary: "Shift+Enter",
              onSelect: () => submit({ kind: "search", query: trimmed }),
            },
          ],
        });
        if (hits.length === 0 && turns.length === 0 && here.length === 0) {
          out.push({ key: "none", node: <Note>{searching ? "Searching…" : "No matches."}</Note> });
        }
        // Said even when others match, or their hits would read as this session's.
        if (session?.results && here.length === 0 && hits.length + turns.length > 0) {
          out.push({ key: "none-here", node: <Note>No matches in this session.</Note> });
        }
        if (here.length > 0) {
          out.push({
            header: "In this session",
            items: [
              ...here.map((t, i) => turnItem(`h-${i}`, t)),
              ...(session && total > here.length
                ? [
                    {
                      key: "see-all-here",
                      primary: (
                        <Typography variant="body2" color="primary">
                          See all {formatCount(total)} matches in this session →
                        </Typography>
                      ),
                      onSelect: () =>
                        submit({ kind: "search", query: trimmed, sessionId: session.sessionId }),
                    },
                  ]
                : []),
            ],
          });
        }
        if (hits.length > 0) {
          out.push({
            header: session ? "Other sessions" : "Sessions",
            items: hits.map((h) => ({
              key: `s-${h.sessionId}`,
              primary: projectName(h.cwd),
              secondary: (
                <span style={{ fontFamily: MONO, fontSize: 11 }}>
                  {[h.timestamp && rowTime(h.timestamp, now), h.sessionId.slice(0, 8), h.model]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ),
              onSelect: () => openSession(h.sessionId),
            })),
          });
        }
        if (turns.length > 0) {
          out.push({
            header: session ? "In other conversations" : "In conversations",
            items: turns.map((t, i) => turnItem(`t-${i}`, t)),
          });
        }
      }
    }
    if (savedFilters.length > 0) {
      out.push({
        header: "★ Saved filters",
        items: savedFilters.map((f) => ({
          key: `f-${f.name}`,
          primary: f.name,
          secondary: <span style={{ fontFamily: MONO, fontSize: 10 }}>{f.query}</span>,
          onSelect: () => pick(f.query),
        })),
      });
    }
    if (recentSearches.length > 0) {
      out.push({
        header: "↺ Recent",
        items: recentSearches.map((r) => ({
          key: `r-${r}`,
          primary: r,
          mono: true,
          onSelect: () => pick(r),
        })),
      });
    }
    if (!trimmed) {
      out.push({ key: "help", node: <OperatorHelp onPick={pick} /> });
    }
    return out;
  }, [
    parsed,
    trimmed,
    results,
    session,
    finds,
    searching,
    savedFilters,
    recentSearches,
    runCommand,
    submit,
    pick,
  ]);

  const items = useMemo(() => blocks.flatMap((b) => ("items" in b ? b.items : [])), [blocks]);
  const selected = active < items.length ? active : -1;
  const itemId = (i: number) => `${idBase}-item-${i}`;

  // Keep the selected item in view as the arrows move through a long dropdown.
  useEffect(() => {
    if (selected >= 0)
      document.getElementById(itemId(selected))?.scrollIntoView({ block: "nearest" });
  });

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (open) setOpen(false);
      else setQuery("");
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (items.length === 0) return;
      e.preventDefault();
      setOpen(true);
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => {
        const from = i < items.length ? i : -1;
        if (from < 0) return step > 0 ? 0 : items.length - 1;
        return (from + step + items.length) % items.length;
      });
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      if (trimmed) submit({ kind: "search", query: trimmed });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && selected >= 0) {
        items[selected]!.onSelect();
        return;
      }
      if (parsed.mode === "command" && parsed.command) {
        const match = COMMANDS.find((c) => c.match(parsed.command!));
        if (match) runCommand(match);
        return;
      }
      submit(target);
    }
  };

  let index = 0;
  return (
    <ClickAwayListener onClickAway={() => setOpen(false)}>
      <Box ref={setAnchor} sx={{ width: "100%", maxWidth: 660, position: "relative" }}>
        <TextField
          inputRef={inputRef}
          size="small"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={
            session
              ? "Search this session or all sessions…"
              : "Search, filter, or type > for commands…"
          }
          slotProps={{
            htmlInput: { "aria-label": "Omnibox" },
            input: {
              endAdornment: (
                <Typography
                  variant="caption"
                  color="textSecondary"
                  sx={{
                    fontFamily: MONO,
                    fontSize: 10,
                    border: 1,
                    borderColor: "divider",
                    borderRadius: 0.5,
                    px: 0.5,
                    py: 0.125,
                    whiteSpace: "nowrap",
                  }}
                >
                  ⌘K
                </Typography>
              ),
            },
          }}
          sx={{
            width: "100%",
            "& .MuiInputBase-root": {
              bgcolor: "background.default",
              fontFamily: MONO,
              fontSize: 13,
              height: 34,
              borderRadius: "7px",
            },
            "& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline": {
              borderWidth: "1.5px",
              borderColor: "primary.main",
            },
          }}
        />
        <Popper
          open={open && anchor !== null}
          anchorEl={anchor}
          placement="bottom-start"
          style={{ zIndex: 1300, width: anchor?.clientWidth }}
        >
          <Paper
            elevation={3}
            sx={{ mt: 0.5, maxHeight: 440, overflowY: "auto", borderRadius: "8px" }}
          >
            {blocks.map((block, b) =>
              "node" in block ? (
                <Box key={block.key}>{block.node}</Box>
              ) : (
                <List key={block.header ?? `list-${b}`} dense disablePadding>
                  {block.header && (
                    <ListSubheader disableSticky sx={{ fontSize: 10, lineHeight: 2 }}>
                      {block.header}
                    </ListSubheader>
                  )}
                  {block.items.map((item) => {
                    const i = index++;
                    return (
                      <ListItemButton
                        key={item.key}
                        id={itemId(i)}
                        selected={i === selected}
                        onClick={item.onSelect}
                      >
                        <ListItemText
                          primary={item.primary}
                          secondary={item.secondary}
                          slotProps={{
                            primary: {
                              sx: item.mono ? { fontFamily: MONO, fontSize: 12 } : undefined,
                            },
                          }}
                        />
                      </ListItemButton>
                    );
                  })}
                </List>
              ),
            )}
          </Paper>
        </Popper>
      </Box>
    </ClickAwayListener>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="textSecondary" sx={{ p: 2 }}>
      {children}
    </Typography>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return (
    <Typography variant="caption" color="textSecondary" sx={{ mt: 0.5, display: "block" }}>
      {children}
    </Typography>
  );
}

function DatePreview({ from, to }: { from: string; to: string }) {
  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="caption" color="textSecondary">
        Interpreted as
      </Typography>
      <Typography variant="body2" sx={{ fontFamily: MONO, mt: 0.5 }}>
        {new Date(from).toLocaleDateString()} – {new Date(to).toLocaleDateString()}
      </Typography>
      <Hint>Press Enter to filter sessions to this range.</Hint>
    </Box>
  );
}

function IdPreview({ id }: { id: string }) {
  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="body2">
        Jump to session <strong>{id}</strong>
      </Typography>
      <Hint>Press Enter to navigate.</Hint>
    </Box>
  );
}

/** The operators in the input, as chips; one the omnibox doesn't know is marked. */
function FilterChips({ operators }: { operators: OperatorToken[] }) {
  const unknown = operators.filter((op) => !isKnownOperator(op.key));
  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="caption" color="textSecondary">
        Filters
      </Typography>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
        {operators.map((op, i) => {
          const known = isKnownOperator(op.key);
          return (
            <Chip
              key={`${op.raw}-${i}`}
              size="small"
              variant="outlined"
              color={known ? "primary" : "error"}
              label={op.raw}
              title={known ? undefined : `${op.key}: isn't a filter`}
              sx={{ fontFamily: MONO, fontSize: 11, maxWidth: "100%" }}
            />
          );
        })}
      </Stack>
      {unknown.length > 0 ? (
        <Typography variant="caption" sx={{ mt: 0.5, display: "block", color: "error.main" }}>
          {unknown.map((op) => `${op.key}:`).join(", ")}{" "}
          {unknown.length === 1
            ? "isn't a filter; Enter ignores it."
            : "aren't filters; Enter ignores them."}
        </Typography>
      ) : (
        <Hint>Press Enter to filter sessions.</Hint>
      )}
    </Box>
  );
}

function OperatorHelp({ onPick }: { onPick: (key: string) => void }) {
  return (
    <Box sx={{ px: 2, py: 1.5, borderTop: 1, borderColor: "divider" }}>
      <Typography variant="caption" color="textSecondary" sx={{ fontWeight: 700 }}>
        OPERATORS
      </Typography>
      <Stack spacing={0.25} sx={{ mt: 0.5 }}>
        {Object.entries(OPERATORS).map(([key, desc]) => (
          <Stack key={key} direction="row" spacing={1} sx={{ alignItems: "baseline" }}>
            <Chip
              size="small"
              label={key}
              variant="outlined"
              sx={{ fontFamily: MONO, fontSize: 10, height: 18 }}
              onClick={() => onPick(key)}
            />
            <Typography variant="caption" color="textSecondary">
              {desc}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
