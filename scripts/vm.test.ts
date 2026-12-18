/**
 * deploy/vm/: the user-data `vm.sh render` builds, and the arguments both scripts refuse.
 * Booting the VM needs KVM and takes minutes, so it is not tested here; what is tested is
 * what a boot would silently get wrong: setup.sh arriving in the VM other than byte for
 * byte, a key mangled by quoting, or a private key copied into user-data.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

const VM_DIR = join(import.meta.dir, "..", "deploy", "vm");
const VM_SH = join(VM_DIR, "vm.sh");
const SETUP_SH = join(VM_DIR, "setup.sh");

const tmp = mkdtempSync(join(tmpdir(), "ct-vm-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const ED25519 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGl0IGlzIG5vdCBhIHJlYWwga2V5IGF0IGFsbA";
const RSA = "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7bm90IGEga2V5";

function run(cmd: string[]) {
  const r = Bun.spawnSync(cmd, { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: tmp } });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}

const render = (...args: string[]) => run(["bash", VM_SH, "render", ...args]);

interface UserData {
  hostname: string;
  users: {
    name: string;
    sudo: string;
    lock_passwd: boolean;
    groups: string[];
    ssh_authorized_keys: string[];
  }[];
  ssh_pwauth: boolean;
  write_files: { path: string; content: string; permissions: string }[];
  runcmd: string[][];
}

function userData(...args: string[]): UserData {
  const r = render(...args);
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  expect(r.out.startsWith("#cloud-config\n")).toBe(true);
  return parse(r.out) as UserData;
}

describe("vm.sh render", () => {
  test("setup.sh reaches the VM byte for byte, and runs with the chosen options", () => {
    const ud = userData("--ssh-key", ED25519, "--mode", "omnibus", "--version", "0.16.0");
    const file = ud.write_files.find(
      (f) => f.path === "/usr/local/sbin/claude-transcripts-vm-setup",
    );
    expect(file?.content).toBe(readFileSync(SETUP_SH, "utf8"));
    expect(file?.permissions).toBe("0755");
    expect(ud.runcmd).toEqual([
      [
        "/usr/local/sbin/claude-transcripts-vm-setup",
        "--user",
        "ubuntu",
        "--mode",
        "omnibus",
        "--version",
        "0.16.0",
        "--claude-code",
        "stable",
      ],
    ]);
  });

  test("one user, key-only login, passwordless sudo", () => {
    const ud = userData("--ssh-key", ED25519, "--user", "demo", "--name", "ct-test");
    expect(ud.hostname).toBe("ct-test");
    expect(ud.ssh_pwauth).toBe(false);
    expect(ud.users).toHaveLength(1);
    const [user] = ud.users;
    expect(user?.name).toBe("demo");
    expect(user?.sudo).toBe("ALL=(ALL) NOPASSWD:ALL");
    expect(user?.lock_passwd).toBe(true);
    expect(user?.groups).toContain("sudo");
    expect(user?.ssh_authorized_keys).toEqual([ED25519]);
  });

  test("keys survive YAML quoting, and a file of keys skips comments and blank lines", () => {
    const quirky = `${ED25519} o'brien@laptop: "work" #1`;
    const file = join(tmp, "authorized_keys");
    writeFileSync(file, `# my keys\n\n${quirky}\r\n${RSA} second\n`);
    const ud = userData("--ssh-key", file);
    expect(ud.users[0]?.ssh_authorized_keys).toEqual([quirky, `${RSA} second`]);
  });

  test("a private key is refused, and none of it is printed", () => {
    const file = join(tmp, "id_ed25519");
    const secret = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ";
    writeFileSync(
      file,
      `-----BEGIN OPENSSH PRIVATE KEY-----\n${secret}\n-----END OPENSSH PRIVATE KEY-----\n`,
    );
    const r = render("--ssh-key", file);
    expect(r.code).toBe(2);
    expect(r.err).toContain("private key");
    expect(r.out + r.err).not.toContain(secret);
  });

  const refused: [string, string[]][] = [
    ["no key", []],
    ["a key file that isn't there", ["--ssh-key", join(tmp, "missing.pub")]],
    ["something that isn't a key", ["--ssh-key", "hello world"]],
    ["an unknown mode", ["--ssh-key", ED25519, "--mode", "kubernetes"]],
    ["root as the user", ["--ssh-key", ED25519, "--user", "root"]],
    ["a name that isn't a hostname", ["--ssh-key", ED25519, "--name", "My_VM"]],
  ];
  for (const [what, args] of refused) {
    test(`refuses ${what} as a usage error`, () => expect(render(...args).code).toBe(2));
  }
});

describe("setup.sh arguments", () => {
  // Validated before the root check, so these run as anyone.
  const refused: [string, string[]][] = [
    ["an unknown mode", ["--user", "demo", "--mode", "kubernetes"]],
    ["root as the user", ["--user", "root"]],
    ["a malformed version", ["--user", "demo", "--version", "main"]],
    ["a malformed Claude Code target", ["--user", "demo", "--claude-code", "nightly"]],
  ];
  for (const [what, args] of refused) {
    test(`refuses ${what}`, () => expect(run(["bash", SETUP_SH, ...args]).code).toBe(2));
  }
});
