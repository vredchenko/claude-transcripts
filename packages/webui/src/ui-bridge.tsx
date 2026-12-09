/**
 * The webui's side of the UI library's bridge (`@claude-transcripts/ui` `bridge.tsx`):
 * library components link and navigate through TanStack Router, and list a session's
 * data links from the blueprint, without importing either.
 */
import { type UiBridge, UiBridgeProvider, type UiLinkProps } from "@claude-transcripts/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import { useAppBlueprint } from "./api/blueprint";
import { sessionLinks } from "./nav-menus";

/** A library link, as a router link: client-side navigation, basepath applied. */
function RouterLink({ href, children, ...rest }: UiLinkProps) {
  // The library builds plain paths; the router resolves them against its route tree.
  return (
    <Link to={href as never} {...rest}>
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
      navigate: (href) => void navigate({ to: href as never }),
      sessionLinks: (s) => sessionLinks(model, s, window.location.origin),
    }),
    [navigate, model],
  );
  return <UiBridgeProvider bridge={bridge}>{children}</UiBridgeProvider>;
}
