import { useEffect, useLayoutEffect, useRef } from "react";

const ROWS = "[data-testid='transcript-timeline'] > *, [data-testid='transcript-raw'] > *";

/**
 * Keep the transcript still under the reader when entries are added above it, which is
 * where new ones go when reading latest first, and earlier ones after a jump to the end.
 *
 * Browsers do this themselves (`overflow-anchor`), except Safari, whose stable releases
 * don't yet. There, remember the first row in view and where it was, and scroll by
 * however far a render moved it. Elsewhere this does nothing.
 *
 * Returns the ref for the element around the transcript.
 */
export function useKeepPlace() {
  const ref = useRef<HTMLDivElement | null>(null);
  const place = useRef<{ row: Element; top: number } | undefined>(undefined);
  const needed = useRef(!CSS.supports("overflow-anchor", "auto")).current;

  const remember = () => {
    const rows = ref.current?.querySelectorAll(ROWS) ?? [];
    place.current = undefined;
    for (const row of rows) {
      const { top, bottom } = row.getBoundingClientRect();
      if (bottom <= 0) continue;
      place.current = { row, top };
      return;
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: `remember` only reads refs.
  useEffect(() => {
    if (!needed) return;
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [needed]);

  // After every render, since any of them can bring new rows.
  useLayoutEffect(() => {
    if (!needed) return;
    const was = place.current;
    // A row out of sight below means the transcript's top is on screen: leave it there.
    if (was?.row.isConnected && was.top < 0) {
      window.scrollBy(0, was.row.getBoundingClientRect().top - was.top);
    }
    remember();
  });

  return ref;
}
