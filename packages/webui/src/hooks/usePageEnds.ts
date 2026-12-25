import { useCallback, useEffect, useRef, useState } from "react";

/** Close enough to an end to count as there, in px: zoomed pages scroll by fractions. */
const SLACK = 4;

const distanceToBottom = () => {
  const page = document.documentElement;
  return page.scrollHeight - page.clientHeight - window.scrollY;
};

/**
 * Whether the page is scrolled to either end, and the means to go there.
 *
 * Going to the bottom also stays there while the page grows: entries still loading, or
 * new ones in a running session, would otherwise leave the reader somewhere above the
 * end they asked for. It lets go as soon as the reader scrolls up, clicks or types.
 */
export function usePageEnds() {
  const [ends, setEnds] = useState({ atTop: true, atBottom: true });
  const pinned = useRef(false);

  useEffect(() => {
    let lastY = window.scrollY;
    const update = () => {
      const atTop = window.scrollY <= SLACK;
      const atBottom = distanceToBottom() <= SLACK;
      setEnds((was) =>
        was.atTop === atTop && was.atBottom === atBottom ? was : { atTop, atBottom },
      );
      return atBottom;
    };
    const onScroll = () => {
      const atBottom = update();
      // Going up while not at the bottom is the reader; a page that shrank stays at it.
      if (window.scrollY < lastY && !atBottom) pinned.current = false;
      lastY = window.scrollY;
    };
    const letGo = () => {
      pinned.current = false;
    };
    const resized = new ResizeObserver(() => {
      if (pinned.current) window.scrollTo({ top: document.documentElement.scrollHeight });
      update();
    });
    resized.observe(document.body);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("pointerdown", letGo);
    window.addEventListener("keydown", letGo);
    return () => {
      resized.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", update);
      window.removeEventListener("pointerdown", letGo);
      window.removeEventListener("keydown", letGo);
    };
  }, []);

  const scrollToTop = useCallback(() => {
    pinned.current = false;
    window.scrollTo({ top: 0 });
  }, []);
  const scrollToBottom = useCallback(() => {
    pinned.current = true;
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, []);

  return { ...ends, scrollToTop, scrollToBottom };
}
