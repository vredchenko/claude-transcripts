# Demo VM

A throwaway Ubuntu Server VM with Claude Code and Claude Transcripts installed, for
trying the project, demonstrating it, or testing an install on a clean machine. It runs
headless under QEMU/KVM. The whole machine is defined by two scripts:

- `vm.sh` runs on the host. It downloads the Ubuntu cloud image, renders the cloud-init
  user-data, boots QEMU and gives you `ssh`, `tunnel` and the lifecycle commands.
- `setup.sh` runs in the VM on first boot. It installs Docker, Claude Code and Claude
  Transcripts. It also works on any Ubuntu LTS machine you have root on.

## Quick start

```bash
deploy/vm/vm.sh up --ssh-key ~/.ssh/id_ed25519.pub     # boot, install, wait (a few minutes)
deploy/vm/vm.sh ssh                                    # log in; run `claude` and sign in
deploy/vm/vm.sh tunnel                                 # web UI at http://127.0.0.1:7650/app/
deploy/vm/vm.sh destroy                                # gone, disk and all
```

`--ssh-key` is the only required option. It takes a public key, a `.pub` file, or an
`authorized_keys`-style file of several, and can be repeated. The VM has no password
login, so this key is the way in. A private key is refused and never copied anywhere.

## Host requirements

Linux on x86-64 with KVM (`/dev/kvm` writable by you; the `kvm` group on most
distributions), bash 4.4 or later, curl, an OpenSSH client, and:

| Distribution | Packages |
|---|---|
| Debian, Ubuntu | `qemu-system-x86 qemu-utils cloud-image-utils` |
| Fedora | `qemu-kvm qemu-img cloud-utils` (or `genisoimage`) |
| Arch | `qemu-base cloud-image-utils` (or `libisoburn`) |

The cloud-init seed is built with whichever of `cloud-localds`, `genisoimage`, `mkisofs`
or `xorriso` is installed. Without KVM, `--no-kvm` emulates the CPU in software. It
works, but first-boot setup takes the better part of an hour.

## What's in the VM

- **Ubuntu Server 26.04 LTS**, the official cloud image, checked against the release's
  `SHA256SUMS`. 2 vCPUs, 4 GiB of memory, a 20 GB disk (thin-provisioned).
- **One user**, `ubuntu` by default (`--user`). It has your key, passwordless sudo and
  membership of `docker`, and its password is locked. SSH takes keys only and refuses
  root. SSH is forwarded to `127.0.0.1:2222` on the host (the next free port if that is
  taken, or `--ssh-port`), so nothing listens beyond loopback.
- **Docker Engine** with the Compose v2 and buildx plugins, from Docker's apt repository.
- **Claude Code**, from its native installer (`--claude-code stable`, `latest`, a version
  or `none`). It is not signed in: run `claude` and log in. Credentials are not
  provisioned because user-data stays readable on the VM's disk and its seed.
- **Claude Transcripts** at the latest release (`--version vX.Y.Z` to pin it), in one of
  three modes:

| `--mode` | What it installs |
|---|---|
| `compose` (default) | The [Quick install](../../docs/start/installation.md#quick-install): `install.sh` fetches the CLI and runs `claude-transcripts install`, which brings up the Compose stack and registers the hook |
| `omnibus` | The [omnibus image](../../docs/operate/omnibus.md) as one container with every port on the VM's loopback, then the CLI and `claude-transcripts setup --webapi http://127.0.0.1:7650` |
| `none` | Docker and Claude Code only, to install Claude Transcripts by hand |

Either way the CLI and installer come from the same release, and setup ends by running
`claude-transcripts doctor`. Sessions you start in the VM are recorded from the first
one. The login banner says what's installed. The full setup log is
`/var/log/claude-transcripts-vm-setup.log`, and its result is in
`/var/lib/claude-transcripts-vm/status`.

## Commands

| Command | |
|---|---|
| `up` | Create the VM if it doesn't exist, boot it, and stream setup progress until it finishes (`--no-wait` returns once QEMU starts) |
| `ssh [-- command]` | Log in, or run a command |
| `tunnel [PORT \| LOCAL:REMOTE ...]` | Forward VM ports to `127.0.0.1` here, 7650 by default. If the port is taken (say, by your own instance), the next free one is used. `tunnel 7650 7652 7655` adds Fauxton and the Garage UI |
| `wait` | Wait for first-boot setup and print its result |
| `logs [-f]` | The setup log |
| `console [-f]` | The serial console, for a VM that doesn't come up |
| `status`, `list` | One VM, or all of them |
| `down` | Shut down, keeping the disk. `up` boots it again as it was |
| `destroy` | Shut down and delete the disk |

`--name NAME` picks the VM for any command (default `ct-demo`), so several can coexist:

```bash
deploy/vm/vm.sh up --name ct-omnibus --mode omnibus --ssh-key ~/.ssh/id_ed25519.pub
deploy/vm/vm.sh ssh --name ct-omnibus
```

Provisioning options (`--ssh-key`, `--user`, `--mode`, `--version`, `--claude-code`)
and hardware (`--cpus`, `--memory`, `--disk`) apply when a VM is created. To change
them, `destroy` and `up` again. `vm.sh help` lists every option.

State lives in `~/.local/share/claude-transcripts-vm/` (`CT_VM_HOME` moves it):
`images/` caches each verified cloud image under its checksum, and `vms/<name>/` holds
the VM's disk (an overlay on that image), its cloud-init seed, the serial log and its
settings.

## Elsewhere: a cloud VM or a machine you have

`vm.sh render` prints the user-data without booting anything:

```bash
deploy/vm/vm.sh render --ssh-key ~/.ssh/id_ed25519.pub --mode omnibus > user-data.yaml
```

Pass it as user-data to any provider that runs cloud-init on an Ubuntu LTS image. It is
about 14 KB, under the common 16 KB limit. The instance's services stay on its loopback,
so reach the web UI with `ssh -L 7650:127.0.0.1:7650 ubuntu@<host>`.

On an arm64 machine, `--mode omnibus` builds the image instead of pulling it, because
releases publish it for amd64 only. Allow 8 GB of memory and 10 minutes or more. The
`compose` mode needs amd64.

To put an instance on the internet for anyone to look at, follow
[A public demo](demo/README.md).

On an Ubuntu machine you already have, run the setup script directly:

```bash
sudo deploy/vm/setup.sh --user "$USER" --mode omnibus
```

## When it doesn't come up

- **No SSH**: `vm.sh console` shows the boot. A key with a passphrase that no agent
  holds makes each `vm.sh` SSH step ask for it.
- **Setup failed**: `vm.sh logs`, or log in and run `cloud-init status --long`. Fix the
  cause and re-run `sudo claude-transcripts-vm-setup` with the same options (the `runcmd`
  line in `/var/lib/cloud/instance/user-data.txt`). Every step is safe to repeat.
- **`/dev/kvm` not usable**: add yourself to the `kvm` group and log in again.
