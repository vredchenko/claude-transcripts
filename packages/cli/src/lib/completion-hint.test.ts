/**
 * The completion hint: said once when the login shell doesn't load completion, and never
 * when it does, whichever of the usual places loads it.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_SPEC, cliExample } from "@claude-transcripts/shared";
import {
  COMPLETION_RC_LINE,
  completionHint,
  completionStatus,
  loginShell,
} from "./completion-hint";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ct-completion-"));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const put = (rel: string, body = "") => {
  const p = join(home, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, body);
};

describe("loginShell", () => {
  test("reads the shell's name from $SHELL", () => {
    expect(loginShell({ SHELL: "/usr/bin/bash" })).toBe("bash");
    expect(loginShell({ SHELL: "/opt/homebrew/bin/fish" })).toBe("fish");
    expect(loginShell({ SHELL: "/bin/zsh" })).toBe("zsh");
  });
  test("is undefined for a shell it has no script for, or none", () => {
    expect(loginShell({ SHELL: "/bin/dash" })).toBeUndefined();
    expect(loginShell({})).toBeUndefined();
  });
});

describe("completionStatus", () => {
  test("bash: not loaded with a .bashrc that doesn't mention it", () => {
    put(".bashrc", "alias ll='ls -l'\n");
    const s = completionStatus({ SHELL: "/bin/bash" }, home);
    expect(s).toEqual({ shell: "bash", rc: join(home, ".bashrc"), loadedBy: undefined });
  });
  test("bash: loaded by the rc line, in .bashrc or a login file", () => {
    put(".bash_profile", `${COMPLETION_RC_LINE.bash}\n`);
    expect(completionStatus({ SHELL: "/bin/bash" }, home)?.loadedBy).toBe(
      join(home, ".bash_profile"),
    );
  });
  test("bash: loaded by a script saved for bash-completion's loader", () => {
    put(".local/share/bash-completion/completions/claude-transcripts", "# script");
    expect(completionStatus({ SHELL: "/bin/bash" }, home)?.loadedBy).toBe(
      join(home, ".local/share/bash-completion/completions/claude-transcripts"),
    );
  });
  test("zsh: the rc follows $ZDOTDIR", () => {
    put("zdot/.zshrc", 'eval "$(claude-transcripts completions zsh)"\n');
    const s = completionStatus({ SHELL: "/bin/zsh", ZDOTDIR: join(home, "zdot") }, home);
    expect(s?.rc).toBe(join(home, "zdot/.zshrc"));
    expect(s?.loadedBy).toBe(join(home, "zdot/.zshrc"));
  });
  test("fish: a conf.d snippet or a saved script counts", () => {
    put(".config/fish/conf.d/ct.fish", `${COMPLETION_RC_LINE.fish}\n`);
    expect(completionStatus({ SHELL: "/usr/bin/fish" }, home)?.loadedBy).toBe(
      join(home, ".config/fish/conf.d/ct.fish"),
    );
    rmSync(join(home, ".config/fish/conf.d/ct.fish"));
    put(".config/fish/completions/claude-transcripts.fish", "complete -c claude-transcripts");
    expect(completionStatus({ SHELL: "/usr/bin/fish" }, home)?.loadedBy).toBe(
      join(home, ".config/fish/completions/claude-transcripts.fish"),
    );
  });
});

describe("completionHint", () => {
  test("names the rc file and the one-line command that appends the guarded line", () => {
    const lines = completionHint("  ", { SHELL: "/bin/bash" }, home);
    expect(lines).toEqual([
      "  tab completion for bash isn't loaded. Add it to ~/.bashrc (once):",
      `    echo '${COMPLETION_RC_LINE.bash}' >> ~/.bashrc`,
    ]);
  });
  test("says nothing once completion is loaded", () => {
    put(".bashrc", `${COMPLETION_RC_LINE.bash}\n`);
    expect(completionHint("  ", { SHELL: "/bin/bash" }, home)).toEqual([]);
  });
  test("says nothing for an unknown shell", () => {
    expect(completionHint("  ", { SHELL: "/bin/dash" }, home)).toEqual([]);
  });
  test("every rc line is safe inside the single-quoted echo", () => {
    for (const line of Object.values(COMPLETION_RC_LINE)) expect(line).not.toContain("'");
  });
  test("`completions --help` appends the same line the hint does, per shell", () => {
    const examples = (CLI_SPEC.commands.find((c) => c.name === "completions")?.examples ?? []).map(
      (e) => cliExample(e, "claude-transcripts"),
    );
    for (const line of Object.values(COMPLETION_RC_LINE)) {
      expect(examples.some((e) => e.startsWith(`echo '${line}' >> `))).toBe(true);
    }
  });
});
