/**
 * How the library's components reach the app they're mounted in, without importing it.
 *
 * A component that links somewhere, navigates on click, or lists a session's data links
 * asks for them here instead of importing a router or the blueprint. The webui provides
 * its router's `Link` and `navigate`, and data links projected from its blueprint
 * (`packages/webui/src/ui-bridge.tsx`). Storybook and tests get the defaults: plain
 * anchors, a navigate that does nothing, and no data links.
 */
import {
  type ComponentType,
  type CSSProperties,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
} from "react";
import type { NavLink, SessionRef } from "./types";

export interface UiLinkProps {
  /** A path inside the app, e.g. `/sessions/abc`, from {@link appHref}. */
  href: string;
  children?: ReactNode;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  style?: CSSProperties;
  className?: string;
  title?: string;
}

export interface UiBridge {
  /** Renders a link to a page inside the app. */
  Link: ComponentType<UiLinkProps>;
  /** Goes to a page inside the app (a row click, a button). */
  navigate: (href: string) => void;
  /** Where one session's raw data can be opened: API JSON, CouchDB docs, transcript. */
  sessionLinks: (session: SessionRef) => NavLink[];
}

function PlainLink({ href, children, ...rest }: UiLinkProps) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

export const DEFAULT_BRIDGE: UiBridge = {
  Link: PlainLink,
  navigate: () => {},
  sessionLinks: (s) => [
    { label: "API JSON", href: `/api/sessions/${encodeURIComponent(s.sessionId)}`, external: true },
  ],
};

const BridgeContext = createContext<UiBridge>(DEFAULT_BRIDGE);

export function UiBridgeProvider({ bridge, children }: { bridge: UiBridge; children: ReactNode }) {
  return <BridgeContext.Provider value={bridge}>{children}</BridgeContext.Provider>;
}

export function useUiBridge(): UiBridge {
  return useContext(BridgeContext);
}

/** Paths of the app's pages, for {@link UiLinkProps.href} and {@link UiBridge.navigate}. */
export const appHref = {
  /** The sessions list, the app's home page. */
  sessions: () => "/",
  session: (id: string) => `/sessions/${encodeURIComponent(id)}`,
};
