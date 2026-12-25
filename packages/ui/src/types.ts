/**
 * The data shapes the library's components take.
 *
 * The library owns these rather than importing the webapi's generated client: it draws
 * data, it never fetches it, so it has no reason to depend on the client. They are
 * structural, so the API's own types pass straight in. The webui's typecheck is what
 * notices if the two ever drift apart.
 */
import type { IconKey, StoreModel } from "@claude-transcripts/shared";

/** Whether a session is still being written to, ended, or stopped without a summary. */
export type SessionStatus = "ended" | "running" | "incomplete";

/** A session's token counts, deduplicated per message. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
  total: number;
  messages: number;
}

/** What {@link ActivityStrip} needs from a session to draw it. */
export interface ActivitySession {
  /** Groups a project's sessions under one colour. */
  cwd?: string;
  timestamp: string;
  startTimestamp?: string;
  durationMs?: number;
  activeMs?: number;
  /** Active stretches as `[from, to]` second offsets from the session's start. */
  activeSpans?: number[][];
}

/** A link in a menu: a raw document, an admin UI, a gateway route, a project page. */
export interface NavLink {
  label: string;
  href: string;
  /** Second line under the label: a path, a URL, a store name. */
  subline?: string;
  /** Tooltip text. */
  title?: string;
  /** Opens outside the app (a new tab). */
  external?: boolean;
}

/** What it takes to list a session's data links. */
export interface SessionRef {
  sessionId: string;
  status: string;
  hasTranscript: boolean;
}

/** A session as the list draws it: one row of `GET /api/sessions`. */
export interface ListSession extends ActivitySession {
  sessionId: string;
  cwd: string;
  hostname: string;
  status: SessionStatus;
  model?: string;
  models?: string[];
  source?: string;
  endReason: string;
  lastActivity?: string;
  eventCount: number;
  promptCount: number;
  errorCount: number;
  hasTranscript: boolean;
  transcriptSize?: number;
  tokenUsage?: TokenUsage;
  toolCounts: Record<string, number>;
}

/** Who wrote a transcript line, as the webapi normalises it. */
export type TranscriptRole = "user" | "assistant" | "tool_result" | "system" | "other";

/** A tool call a transcript line made. */
export interface ToolUse {
  name: string;
  /** Pairs the call with its result's {@link TranscriptEntry.toolUseId}. */
  id?: string;
}

/** One stored transcript line: one entry of `GET /api/sessions/{id}/transcript`. */
export interface TranscriptEntry {
  role: TranscriptRole;
  timestamp?: string;
  text?: string;
  toolUses?: ToolUse[] | null;
  /** On a tool result: the id of the call it answers. */
  toolUseId?: string | null;
  isError?: boolean;
  /** Part of a subagent's sub-transcript. */
  isSidechain?: boolean;
  /** What a line that isn't a conversation turn was, e.g. `attachment:hook_success`. */
  kind?: string | null;
}

/** Which store a transcript was read from: live chunks, or the finalised S3 blob. */
export type TranscriptSource = "chunks" | "s3";

/** One side's turn in the speaker-split reader: one turn of `GET /api/sessions/{id}/turns`. */
export interface SpeakerTurn {
  timestamp?: string;
  text?: string;
  isError?: boolean;
}

/**
 * One store (database, bucket, index or repository) inside a service, with where to
 * look at it. The header menus take these as the webui projects them from the
 * blueprint (`packages/webui/src/nav-menus.ts`).
 */
export interface StoreEntry {
  kind: keyof StoreModel;
  /** Logical key in the blueprint, e.g. "sessions". */
  key: string;
  /** The real name behind the key. */
  name: string;
  /** Through the read-only proxy, or the service's own endpoint. */
  href?: string;
  /** The same store in the service's admin UI, when one is linked. */
  adminHref?: string;
  /** What that admin UI is called on the link, e.g. "fauxton". */
  adminLabel?: string;
}

/** One backing service in the Services menu: its admin UIs and the stores it holds. */
export interface ServiceGroup {
  /** The service key, or "other" for operator links no service claims. */
  key: string;
  label: string;
  caption?: string;
  icon?: IconKey;
  links: NavLink[];
  stores: StoreEntry[];
}

/** A headed list of links, as the Dev menu draws them. */
export interface NavSection {
  heading: string;
  links: NavLink[];
}

/** What the export menu produces: a Markdown download, or a print (and so a PDF). */
export type ExportFormat = "markdown" | "print";

/** A session on the results page: a list row, and what it was opened with. */
export interface SearchedSession extends ListSession {
  /** The first prompt a person typed, on one line. */
  firstPrompt?: string;
}

/** A conversation turn a search matched; `snippet` carries the index's marks. */
export interface SearchedTurn {
  role: string;
  snippet: string;
  timestamp?: string;
  /** Where the turn is in the session's transcript, when known. */
  entryIndex?: number;
}

/** A session the omnibox previews as a search hit. */
export interface OmniboxHit {
  sessionId: string;
  timestamp?: string;
  cwd?: string;
  model?: string;
}

/** A conversation turn the omnibox previews. */
export interface OmniboxTurn extends SearchedTurn {
  sessionId: string;
  cwd?: string;
}

/** The omnibox's search preview: a page of `GET /api/search`. */
export interface OmniboxResults {
  hits: OmniboxHit[];
  turns: OmniboxTurn[];
  /** False when no search index is configured. */
  enabled: boolean;
}

/** The session on screen, which the omnibox offers to search on its own. */
export interface OmniboxSession {
  sessionId: string;
  /** Its matches for the query, once they have arrived. */
  results?: {
    turns: OmniboxTurn[];
    /** About how many there are in all, shown or not. */
    total: number;
  };
}

/** A search saved under a name. */
export interface SavedFilter {
  name: string;
  query: string;
}
