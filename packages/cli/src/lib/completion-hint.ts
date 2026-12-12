/**
 * Does the user's shell load `claude-transcripts completions`, and if not, which line
 * would? `install`, `setup` and `doctor` print the line. Nothing here writes an rc file
 * (see commands/completions.ts): where it goes, and whether, is the user's call.
 *
 * The shell is `$SHELL`'s, the login shell. The script is generated at shell start rather
 * than saved to a file, so an upgrade never leaves a stale one behind, and the guard
 * keeps a shell quiet once the binary is gone.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { CompletionShell } from "@claude-transcripts/shared";

const BIN = "claude-transcripts";

/** The rc line per shell: skipped when the binary isn't on PATH. */
export const COMPLETION_RC_LINE: Record<CompletionShell, string> = {
  bash: `command -v ${BIN} >/dev/null && eval "$(${BIN} completions bash)"`,
  zsh: `(( $+commands[${BIN}] )) && eval "$(${BIN} completions zsh)"`,
  fish: `command -q ${BIN}; and ${BIN} completions fish | source`,
};

export interface CompletionStatus {
  shell: CompletionShell;
  /** The rc file the line belongs in (`~/.bashrc`, `~/.zshrc`, `config.fish`). */
  rc: string;
  /** The file that already loads completion, if any. */
  loadedBy?: string;
}

type Env = Record<string, string | undefined>;

export function loginShell(env: Env = process.env): CompletionShell | undefined {
  const s = basename(env.SHELL ?? "");
  return s === "bash" || s === "zsh" || s === "fish" ? s : undefined;
}

/**
 * The rc file to suggest, then every file that counts as loading completion: an rc file
 * that runs `claude-transcripts completions`, or a script saved where the shell's own
 * completion loader finds it.
 */
function candidates(shell: CompletionShell, home: string, env: Env): [string, string[]] {
  const config = env.XDG_CONFIG_HOME || join(home, ".config");
  const data = env.XDG_DATA_HOME || join(home, ".local", "share");
  if (shell === "bash") {
    const rc = join(home, ".bashrc");
    return [
      rc,
      [
        rc,
        join(home, ".bash_profile"),
        join(home, ".bash_login"),
        join(home, ".profile"),
        join(data, "bash-completion", "completions", BIN),
      ],
    ];
  }
  if (shell === "zsh") {
    const dir = env.ZDOTDIR || home;
    const rc = join(dir, ".zshrc");
    return [rc, [rc, join(dir, ".zprofile"), join(dir, ".zshenv")]];
  }
  const fish = join(config, "fish");
  const rc = join(fish, "config.fish");
  const confD = join(fish, "conf.d");
  let snippets: string[] = [];
  try {
    snippets = readdirSync(confD)
      .filter((f) => f.endsWith(".fish"))
      .map((f) => join(confD, f));
  } catch {
    // no conf.d
  }
  return [rc, [rc, ...snippets, join(fish, "completions", `${BIN}.fish`)]];
}

function loads(file: string): boolean {
  if (!existsSync(file)) return false;
  // A saved completion script loads by being there; an rc file has to run the command.
  if (basename(file).startsWith(BIN)) return true;
  try {
    return readFileSync(file, "utf8").includes(`${BIN} completions`);
  } catch {
    return false;
  }
}

/** Undefined when `$SHELL` isn't bash, zsh or fish: there's nothing to suggest. */
export function completionStatus(
  env: Env = process.env,
  home: string = homedir(),
): CompletionStatus | undefined {
  const shell = loginShell(env);
  if (!shell) return undefined;
  const [rc, files] = candidates(shell, home, env);
  return { shell, rc, loadedBy: files.find(loads) };
}

const tilde = (p: string, home: string) =>
  p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;

/**
 * The lines to print when completion isn't set up, else none. `indent` matches the
 * caller's summary block.
 */
export function completionHint(
  indent = "  ",
  env: Env = process.env,
  home: string = homedir(),
): string[] {
  const s = completionStatus(env, home);
  if (!s || s.loadedBy) return [];
  const rc = tilde(s.rc, home);
  return [
    `${indent}tab completion for ${s.shell} isn't loaded. Add it to ${rc} (once):`,
    `${indent}  echo '${COMPLETION_RC_LINE[s.shell]}' >> ${rc}`,
  ];
}
