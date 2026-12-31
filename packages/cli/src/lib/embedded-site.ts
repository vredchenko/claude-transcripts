/**
 * The built web UI and docs, embedded in a release binary: served path → embedded file.
 *
 * Empty here on purpose. Both are build output, so a checkout has nothing to import.
 * `scripts/build-cli.ts` replaces this module while compiling with one that imports every
 * built file. A binary compiled without that script works, and serves the API alone.
 */
export const EMBEDDED_WEBUI: Record<string, string> = {};
export const EMBEDDED_DOCS: Record<string, string> = {};
