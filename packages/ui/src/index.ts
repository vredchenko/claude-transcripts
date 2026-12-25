/**
 * Claude Transcripts' UI library: the theme, presentational components and the pure
 * helpers they draw with. Every component is documented and exercised in Storybook
 * (`bun run storybook`). Nothing here fetches data or knows about routes.
 */
export * from "./activity";
export * from "./bridge";
export { ActivityStrip, projectColour } from "./components/ActivityStrip";
export { MarkedSnippet, TermHighlight } from "./components/HighlightedText";
export * from "./components/nav/DataFreshness";
export * from "./components/nav/ExportMenu";
export * from "./components/nav/Header";
export * from "./components/nav/HeaderMenus";
export { ServiceIcon } from "./components/nav/ServiceIcon";
export { SettingsMenu } from "./components/nav/SettingsMenu";
export { Omnibox, type OmniboxProps } from "./components/omnibox/Omnibox";
export { SourceChip } from "./components/SourceChip";
export * from "./components/StatusChip";
export { SearchResult } from "./components/search/SearchResult";
export {
  HOVER_CARD_SX,
  PANEL_WIDTH,
  SessionDetailPanel,
  SessionHoverCard,
} from "./components/sessions/CalendarSessionDetail";
export * from "./components/sessions/SessionIdentity";
export { SessionRowDetails } from "./components/sessions/SessionRowDetails";
export { SessionsCalendar } from "./components/sessions/SessionsCalendar";
export { SessionsList, SessionsListHeader } from "./components/sessions/SessionsList";
export * from "./components/states";
export { TokenUsageChips } from "./components/TokenUsageChips";
export { SpeakerTurnsView } from "./components/transcript/SpeakerTurnsView";
export { ToolCallRow } from "./components/transcript/ToolCallRow";
export * from "./components/transcript/TranscriptEntryRow";
export * from "./components/transcript/TranscriptReader";
export { TranscriptTimeline } from "./components/transcript/TranscriptTimeline";
export * from "./daylight";
export * from "./format";
export * from "./layout";
export * from "./omnibox/commands";
export * from "./omnibox/parse";
export * from "./sessions-view";
export * from "./theme";
export * from "./transcript-entry";
export * from "./transcript-timeline";
export type * from "./types";
