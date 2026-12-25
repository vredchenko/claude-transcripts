/**
 * The webui's side of the UI library's bridge (`@claude-transcripts/ui` `bridge.tsx`):
 * library components link and navigate through TanStack Router, and list a session's
 * data links from the blueprint, without importing either.
 */
import {
  type SearchMatchRef,
  type UiBridge,
  UiBridgeProvider,
  type UiLinkProps,
} from "@claude-transcripts/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { useAppBlueprint } from "./api/blueprint";
import { sessionLinks } from "./nav-menus";

/**
 * A library path as the router takes it. The library builds plain paths with a query
 * string (`appHref`); the router wants the query as an object, and would otherwise take
 * the `?` for part of the path.
 */
function routeOf(href: string) {
  const [path, query] = href.split("?");
  const params = new URLSearchParams(query);
  const search: SearchMatchRef = {};
  const q = params.get("q");
  if (q) search.q = q;
  const entry = params.get("entry");
  if (entry) search.entry = Number(entry);
  return {
    to: path as never,
    search: search as never,
    // The reader scrolls to the match itself. The router's own scroll to the top comes
    // after that when the transcript is already cached, and would undo it.
    resetScroll: search.entry === undefined,
  };
}

/** A library link, as a router link: client-side navigation, basepath applied. */
function RouterLink({ href, children, ...rest }: UiLinkProps) {
  return (
    <Link {...routeOf(href)} {...rest}>
      {children}
    </Link>
  );
}

export function WebuiBridge({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { data: model } = useAppBlueprint();
  const bridge = useMemo<UiBridge>(
    () => ({
      Link: RouterLink,
      navigate: (href) => void navigate(routeOf(href)),
      sessionLinks: (s) => sessionLinks(model, s, window.location.origin),
    }),
    [navigate, model],
  );
  return <UiBridgeProvider bridge={bridge}>{children}</UiBridgeProvider>;
}
