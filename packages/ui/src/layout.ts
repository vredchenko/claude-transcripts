/**
 * The app shell's measurements that the library's components lay themselves out around.
 */

/** Height of the app's top bar from `sm` up, in px. Below `sm` its toolbar wraps. */
export const APP_BAR_HEIGHT = 49;

/**
 * Where a page's own sticky header should stick: just below the app bar, which is sticky
 * too and would otherwise cover it. Only from `sm` up — below that the toolbar wraps to
 * a height that depends on its contents, so a page header stays in the flow instead.
 */
export const BELOW_HEADER_STICKY = {
  position: { xs: "static", sm: "sticky" },
  top: { sm: APP_BAR_HEIGHT },
  zIndex: 1,
} as const;
