/**
 * `claude-transcripts hook` — the Claude Code hook, and its registration.
 *
 *   claude-transcripts hook run         # dispatch one payload from stdin (Claude Code calls this)
 *   claude-transcripts hook install     # register with Claude Code
 *   claude-transcripts hook uninstall   # deregister (leaves other tools' hooks alone)
 *   claude-transcripts hook status      # what's registered, where, and any mirrors
 *
 * `run` is what gets registered, so a user needs neither Bun nor a repo checkout —
 * the binary is the hook (installation.md). Registration MERGES into
 * `~/.claude/settings.json`: other tools' hooks are never touched, and re-running is a
 * no-op.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { hookLaunch } from "@claude-transcripts/shared";
import { dispatch, hookAsync, hookBindings, hookTimeout } from "../hook";
import { cliArgv } from "../hook/detach";
import { uploadTranscript } from "../hook/handlers";
import { probeWebapi } from "../hook/ingest";
import {
  hookConfigProblem,
  loadHookConfig,
  makeTargets,
  makeWriter,
  redactUrl,
  redundantMirrorsIn,
} from "../hook/runtime";
import { parseFlags, strOpt } from "../lib/args";
import { DEFAULT_GIT_SNAPSHOT_LIMITS, gitSnapshot } from "../lib/git-snapshot";
import { installPaths } from "../lib/paths";
import { type PluginRegistration, pluginRegistration } from "../lib/plugin";

interface HookEntry {
  type?: string;
  command?: string;
  timeout?: number;
  async?: boolean;
}
interface HookGroup {
  hooks: HookEntry[];
}
type SettingsHooks = Record<string, HookGroup[]>;

function readSettings(path: string): Record<string, unknown> & { hooks?: SettingsHooks } {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

/**
 * The command Claude Code should invoke.
 *
 * `process.execPath` is the compiled binary for a real install. Running from source
 * (a checkout) it's the `bun` binary instead, so we spell out the entry script —
 * otherwise a contributor's registration would point at bare `bun`.
 *
 * Prefixed with `cd /` ({@link hookLaunch}): a binary started in a deleted session
 * directory dies before it can swallow anything (#171).
 */
export function hookCommand(): string {
  return hookLaunch(`${cliInvocation()} hook run`);
}

/** How to invoke *this* CLI from a Claude Code setting — see {@link hookCommand}. */
export function cliInvocation(): string {
  // Quoted, like the plugin and setup commands: an install path may contain spaces.
  // `run` stays bare: `install` matches an existing registration by exact string.
  const [exec, , entry] = cliArgv();
  return entry ? `"${exec}" run "${entry}"` : `"${exec}"`;
}

/**
 * Is this command one of ours?
 *
 * Matches every form the registration has taken — the installed binary
 * (`…/claude-transcripts hook run`), a checkout running from source
 * (`bun run …/cli.tsx hook run`), and the plugin shim run from a checkout
 * (`bun run "…/hooks/scripts/dispatch.ts"`, what `setup` registered before #308) —
 * because `install` has to recognise, and replace, a registration it didn't itself write.
 */
export function isOurCommand(command: string | undefined): boolean {
  if (!command) return false;
  if (/bun run "?[^"]*\/hooks\/scripts\/dispatch\.ts/.test(command)) return true;
  if (!command.includes("hook run")) return false;
  return command.includes("claude-transcripts") || command.includes("cli.tsx");
}

/** Every registration of ours currently in the file, as `event: command`. */
function findRegistered(settings: { hooks?: SettingsHooks }): string[] {
  const found: string[] = [];
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    for (const g of groups) {
      for (const h of g.hooks ?? []) {
        if (isOurCommand(h.command)) found.push(`${event}: ${h.command}`);
      }
    }
  }
  return found;
}

function install(argv: string[]): number {
  const { options } = parseFlags(argv);
  const paths = installPaths();
  const command = hookCommand();
  const settings = readSettings(paths.claudeSettings);
  const hooks: SettingsHooks = settings.hooks ?? {};
  const events = Object.keys(hookBindings());

  // Refuse rather than silently double-write. The plugin registers the same events and
  // both routes end at this same binary, so registering here as well makes every event
  // land twice in CouchDB — permanently, and with nothing to report it, since the hook
  // swallows everything by design. This is the one failure `status` could not warn
  // about before, and the message it printed ("not registered") actively invited it.
  const plugin = pluginRegistration(paths.claudeSettings, settings);
  if (plugin && options.force !== true) {
    console.error(`hook: the plugin ${plugin.key} already registers these events.`);
    console.error("hook: registering here as well would write every event twice.");
    console.error("hook: pick one route —");
    console.error(`hook:   keep the plugin  → nothing to do (\`hook status\` explains it)`);
    console.error(`hook:   use this binary  → disable the plugin, then re-run`);
    console.error("hook: --force registers anyway.");
    return 1;
  }

  let added = 0;
  let replaced = 0;
  let corrected = 0;
  for (const event of events) {
    const existing = hooks[event] ?? [];
    // Drop any registration of OURS that isn't the command we're about to write. It
    // used to skip only on an exact string match, so switching form — a checkout
    // running from source, then the installed binary — left both registered and every
    // event fired two writers, double-writing events into CouchDB. Other tools' hooks
    // are matched by `isOurCommand` and never touched.
    const cleaned: HookGroup[] = [];
    for (const g of existing) {
      const kept = (g.hooks ?? []).filter((h) => {
        if (h.command === command) return true;
        if (isOurCommand(h.command)) {
          replaced++;
          return false;
        }
        return true;
      });
      if (kept.length) cleaned.push({ ...g, hooks: kept });
    }
    const timeout = hookTimeout(event);
    const wantAsync = hookAsync(event);
    // An existing registration of ours is normalised in place rather than skipped:
    // `async` and the timeouts are properties of the event, not of the install, so a
    // re-run must be able to correct one written by an older version. Skipping here is
    // why a change like this would otherwise only ever reach new installs.
    if (cleaned.some((g) => g.hooks?.some((h) => h.command === command))) {
      for (const g of cleaned) {
        for (const h of g.hooks ?? []) {
          if (h.command !== command) continue;
          if (h.timeout !== timeout) {
            h.timeout = timeout;
            corrected++;
          } else if (wantAsync ? h.async !== true : h.async !== undefined) {
            corrected++;
          }
          if (wantAsync) h.async = true;
          else delete h.async;
        }
      }
      hooks[event] = cleaned;
      continue;
    }
    hooks[event] = [
      ...cleaned,
      { hooks: [{ type: "command", command, timeout, ...(wantAsync ? { async: true } : {}) }] },
    ];
    added++;
  }

  if (options["dry-run"] === true) {
    console.log(
      `hook: would register ${added} event(s)` +
        `${replaced ? `, replacing ${replaced} stale one(s)` : ""}` +
        `${corrected ? `, correcting ${corrected} existing one(s)` : ""} in ${paths.claudeSettings}`,
    );
    return 0;
  }

  mkdirSync(dirname(paths.claudeSettings), { recursive: true });
  writeFileSync(paths.claudeSettings, `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`);
  const notes = [
    replaced ? `replaced ${replaced} stale registration(s)` : "",
    corrected ? `corrected ${corrected} existing registration(s)` : "",
  ].filter(Boolean);
  const suffix = notes.length ? ` (${notes.join(", ")})` : "";
  console.log(
    added
      ? `hook: registered ${added} event(s)${suffix} → ${paths.claudeSettings}`
      : `hook: already registered (${events.length} events)${suffix} → ${paths.claudeSettings}`,
  );
  // Claude Code snapshots hook config when a session starts, so anything already open
  // keeps the old (or no) registration until it restarts. Silence here is the bug we
  // spent a day diagnosing once.
  if (added || corrected)
    console.log("hook: restart any open Claude Code session for it to take effect.");
  return 0;
}

function uninstall(): number {
  const paths = installPaths();
  const settings = readSettings(paths.claudeSettings);
  if (!settings.hooks) {
    console.log("hook: nothing registered.");
    return 0;
  }
  let removed = 0;
  const hooks: SettingsHooks = {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    // Drop only our groups; anything another tool registered stays exactly as it was.
    const kept = groups.filter((g) => {
      const ours = g.hooks?.some(
        (h) => h.command?.includes("claude-transcripts") && h.command.includes("hook run"),
      );
      if (ours) removed++;
      return !ours;
    });
    if (kept.length) hooks[event] = kept;
  }
  writeFileSync(paths.claudeSettings, `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`);
  console.log(`hook: removed ${removed} registration(s) from ${paths.claudeSettings}`);
  // Deregistering here does not mean recording stopped — say which it is, so nobody
  // reads a successful uninstall as "logging is off" (or the reverse).
  const plugin = pluginRegistration(paths.claudeSettings, settings);
  if (plugin) console.log(`hook: still recording via the plugin ${plugin.key}.`);
  return 0;
}

/**
 * Mirror targets from the hook's own config, for display.
 *
 * Read straight from the file rather than through `loadHookConfig` so that a config
 * too broken to run still reports what it *says* — status exists to explain a hook
 * that isn't working.
 */
function configuredMirrors(path: string): string[] {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      mirrors?: { url?: string }[];
    };
    return (parsed.mirrors ?? []).map((m) => m?.url ?? "(no url)");
  } catch {
    return [];
  }
}

/** How the plugin's registration reads on the status line. */
function pluginSummary(plugin: PluginRegistration): string {
  const version = plugin.version ? ` v${plugin.version}` : "";
  const count = plugin.events?.length;
  return `${plugin.key}${version}${count ? ` — registers ${count} event(s)` : ""}`;
}

async function status(): Promise<number> {
  const paths = installPaths();
  const settings = readSettings(paths.claudeSettings);
  const found = findRegistered(settings);
  const plugin = pluginRegistration(paths.claudeSettings, settings);
  console.log(`hook: settings   ${paths.claudeSettings}`);
  console.log(
    `hook: config     ${paths.hookConfig} ${existsSync(paths.hookConfig) ? "" : "(MISSING — run `install`)"}`,
  );
  console.log(`hook: command    ${hookCommand()}`);
  if (plugin) console.log(`hook: plugin     ${pluginSummary(plugin)}`);
  // Where writes go, and whether they can land there now: the hook writes only through
  // the webapi (#288), so this is the whole of "is it recording".
  const config = loadHookConfig(paths.hookConfig);
  if (!config) {
    console.log(`hook: NOT RECORDING — ${hookConfigProblem(paths.hookConfig)}`);
  } else {
    const probe = await probeWebapi(config.webapi);
    console.log(
      `hook: writes to  ${redactUrl(config.webapi.url)} — ${probe.ok ? "reachable" : `FAILING (${probe.reason})`}`,
    );
    if (!probe.ok)
      console.log("hook: recover sessions recorded meanwhile with `claude-transcripts backfill`");
  }
  // Mirroring is otherwise invisible: it is configured by hand, writes to somewhere
  // else, and fails silently by design (mirrors.md). Somewhere has to say it is on.
  // A mirror equal to `webapi.url` is skipped at load (#306); it is still worth naming,
  // since the file says something the hook does not do.
  const redundant = new Set(redundantMirrorsIn(paths.hookConfig));
  const mirrors = configuredMirrors(paths.hookConfig).filter((url) => !redundant.has(url));
  for (const url of mirrors) console.log(`hook: mirror     ${url}`);
  for (const url of redundant) {
    console.log(
      `hook: mirror     ${url} — same as webapi.url, ignored. Remove it from \`mirrors\`.`,
    );
  }
  // Both routes registered is the failure worth shouting about: every event is written
  // twice and nothing else will ever say so.
  if (plugin && found.length) {
    console.log(`hook: DOUBLE-REGISTERED — ${found.length} event(s) here AND via the plugin.`);
    console.log("hook: every event is being written twice. Run `hook uninstall` to keep");
    console.log("hook: the plugin's registration, or disable the plugin to keep this one.");
    return 1;
  }
  if (!found.length) {
    // Registered by the plugin is registered. Saying "not registered" here is what sent
    // people to `hook install`, which is precisely what must not be run in this state.
    if (plugin) {
      console.log("hook: registered by the plugin (nothing in settings.json — correct).");
      return 0;
    }
    console.log("hook: not registered.");
    return 1;
  }
  console.log(
    `hook: registered for ${found.length} event(s)` +
      (mirrors.length ? `, mirroring to ${mirrors.length}` : ""),
  );
  return 0;
}

/**
 * Dispatch one payload. Always exits 0: Claude Code treats a non-zero hook as a
 * problem, and a logging tool must never become one.
 */
async function run(): Promise<number> {
  try {
    const raw = await Bun.stdin.text();
    await dispatch(raw, installPaths().hookConfig);
  } catch (err) {
    console.error("[hook] dispatch failed (ignored):", err);
  }
  return 0;
}

/**
 * A detached upload that never finishes must not live forever. Generous: nothing is
 * waiting on it, and the mirror's own blob timeout is a minute.
 */
const UPLOAD_DEADLINE_MS = 10 * 60_000;

/**
 * Upload one session's transcript. Started detached by SessionEnd's `upload-blobs`
 * (#217) so Claude Code's exit budget can't cancel it; nothing waits on the result,
 * so like `run` it swallows everything and exits 0.
 */
async function upload(argv: string[]): Promise<number> {
  setTimeout(() => process.exit(0), UPLOAD_DEADLINE_MS).unref();
  const { options } = parseFlags(argv);
  const sessionId = strOpt(options, "session");
  const transcriptPath = strOpt(options, "transcript");
  if (!sessionId || !transcriptPath) {
    console.error("hook: upload needs --session <id> --transcript <path>");
    return 0;
  }
  try {
    const config = loadHookConfig(installPaths().hookConfig);
    if (!config) return 0;
    // Outcomes are stamped like any other write, so a rejected upload shows on the
    // statusline of a resumed session rather than nowhere.
    const targets = makeTargets(sessionId);
    const writer = makeWriter(config, (outcome, i) => {
      targets.markWrite(outcome, i);
      if (!outcome.ok) {
        console.error(
          `[hook] transcript upload of ${sessionId} failed (${outcome.reason}) — ` +
            "re-send it with `claude-transcripts backfill --repair`",
        );
      }
    });
    await uploadTranscript(writer, sessionId, transcriptPath);
  } catch (err) {
    console.error("[hook] upload failed (ignored):", err);
  }
  return 0;
}

/**
 * Snapshot the git repository a session started in and send it through the webapi to
 * S3 (ADR 0038). Started detached by SessionStart's `snapshot-git`; nothing waits on
 * it, so like `upload` it swallows everything and exits 0.
 */
async function gitSnapshotCmd(argv: string[]): Promise<number> {
  setTimeout(() => process.exit(0), UPLOAD_DEADLINE_MS).unref();
  const { options } = parseFlags(argv);
  const sessionId = strOpt(options, "session");
  const cwd = strOpt(options, "cwd");
  const capturedAt = strOpt(options, "at");
  if (!sessionId || !cwd || !capturedAt) {
    console.error("hook: git-snapshot needs --session <id> --cwd <dir> --at <iso>");
    return 0;
  }
  try {
    const config = loadHookConfig(installPaths().hookConfig);
    if (!config) return 0;
    const limits = { ...DEFAULT_GIT_SNAPSHOT_LIMITS, ...config.system.gitSnapshot };
    const source = strOpt(options, "source");
    const snapshot = await gitSnapshot(
      cwd,
      { sessionId, capturedAt, ...(source ? { source } : {}) },
      limits,
    );
    if (!snapshot) return 0;
    // Not recorded in the session's targets: a failed snapshot is not a recording write
    // `backfill` can recover, so it must not raise the statusline's backfill hint, and a
    // good one must not clear a real failure (ADR 0038).
    const writer = makeWriter(config, (outcome) => {
      if (!outcome.ok)
        console.error(`[hook] git snapshot of ${sessionId} failed (${outcome.reason})`);
    });
    await writer.gitSnapshot(sessionId, snapshot);
  } catch (err) {
    console.error("[hook] git snapshot failed (ignored):", err);
  }
  return 0;
}

export async function runHook(argv: string[]): Promise<number> {
  const [sub = "status", ...rest] = argv;
  switch (sub) {
    case "run":
      return run();
    case "upload":
      return upload(rest);
    case "git-snapshot":
      return gitSnapshotCmd(rest);
    case "install":
      return install(rest);
    case "uninstall":
      return uninstall();
    case "status":
      return status();
    default:
      console.error(
        `hook: unknown subcommand "${sub}" (run | upload | git-snapshot | install | uninstall | status)`,
      );
      return 2;
  }
}
