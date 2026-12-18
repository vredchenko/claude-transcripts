#!/usr/bin/env bash
# A disposable Ubuntu Server VM with Claude Code and Claude Transcripts installed, for
# trying the project, demonstrating it, or testing an install on a clean machine.
# Headless QEMU/KVM, defined entirely by this script and setup.sh beside it.
#
#   deploy/vm/vm.sh up --ssh-key ~/.ssh/id_ed25519.pub [--mode compose|omnibus|none]
#   deploy/vm/vm.sh ssh                 # log in (passwordless sudo)
#   deploy/vm/vm.sh tunnel              # the web UI at http://127.0.0.1:7650/app/
#   deploy/vm/vm.sh down | destroy
#
# The VM is a stock Ubuntu cloud image plus cloud-init user-data rendered here: one user
# with your key and passwordless sudo, then setup.sh installs Docker, Claude Code and
# Claude Transcripts. `render` prints that user-data, for any cloud that takes
# cloud-init. Run `vm.sh help` for every option; deploy/vm/README.md for the rest.
set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SETUP_SH="$HERE/setup.sh"
VM_HOME="${CT_VM_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/claude-transcripts-vm}"
case "$VM_HOME" in /*) ;; *) VM_HOME="$PWD/$VM_HOME" ;; esac
IMAGE_BASE_URL="${CT_VM_IMAGE_BASE_URL:-https://cloud-images.ubuntu.com/releases}"
SETUP_LOG=/var/log/claude-transcripts-vm-setup.log
SETUP_STATUS=/var/lib/claude-transcripts-vm/status

usage() {
  cat <<'EOF'
Usage: vm.sh <command> [options]

Commands
  up         create the VM if it doesn't exist, boot it, and wait for setup to finish
  render     print the cloud-init user-data (for a cloud VM, or to read it)
  ssh        log in, or run a command: vm.sh ssh -- uptime
  tunnel     forward VM ports to this machine (default 7650): vm.sh tunnel 7650 7652 17650:7650
  wait       wait for first-boot setup to finish and print its result
  logs       the setup log (-f to follow)
  console    the serial console log (-f to follow)
  status     running or not, ports, setup result
  list       every VM under the state directory
  down       shut the VM down (the disk is kept)
  destroy    shut it down and delete its disk
  help

Every command
  --name NAME          which VM (default: ct-demo); also its hostname

Provisioning (up, render; fixed once the VM exists)
  --ssh-key KEY|FILE   public key allowed to log in, or a file of them (repeatable; required)
  --user NAME          the default user, with passwordless sudo (default: ubuntu)
  --mode MODE          compose | omnibus | none (default: compose)
  --version VERSION    Claude Transcripts release, vX.Y.Z or latest (default: latest)
  --claude-code TARGET stable | latest | X.Y.Z | none (default: stable)

Hardware and host (up)
  --cpus N             (default: 2)
  --memory MIB         (default: 4096)
  --disk SIZE          virtual disk size, e.g. 20G (default: 20G)
  --ssh-port PORT      host port forwarded to the VM's SSH, on 127.0.0.1 (default: first free from 2222)
  --release VERSION    Ubuntu release (default: 26.04)
  --image FILE         boot this cloud image instead of downloading one
  --identity FILE      private key for vm.sh ssh (default: --ssh-key FILE without .pub)
  --no-kvm             software emulation; very slow, for hosts without /dev/kvm
  --no-wait            return once QEMU has started

State lives in $CT_VM_HOME (default: ~/.local/share/claude-transcripts-vm).
EOF
}

die() {
  printf 'vm.sh: %s\n' "$*" >&2
  exit 1
}
die_usage() {
  printf 'vm.sh: %s (vm.sh help)\n' "$*" >&2
  exit 2
}
info() { printf '%s\n' "$*"; }
need() { command -v "$1" >/dev/null 2>&1 || die "\`$1\` is required. $2"; }

# ── Options ─────────────────────────────────────────────────────────────────
NAME=ct-demo
VM_USER=ubuntu
MODE=compose
CT_VERSION=latest
CLAUDE_CODE=stable
CPUS=2
MEMORY=4096
DISK=20G
SSH_PORT=""
RELEASE=26.04
IMAGE=""
IDENTITY=""
KVM=1
WAIT=1
FOLLOW=0
SSH_KEYS=()
PROVISION_OPTS=()
REST=()

parse() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --name) NAME="${2:-}"; shift 2 ;;
      --ssh-key) add_keys "${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --user) VM_USER="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --mode) MODE="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --version) CT_VERSION="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --claude-code) CLAUDE_CODE="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --cpus) CPUS="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --memory) MEMORY="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --disk) DISK="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --ssh-port) SSH_PORT="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --release) RELEASE="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --image) IMAGE="${2:-}"; PROVISION_OPTS+=("$1"); shift 2 ;;
      --identity) IDENTITY="${2:-}"; shift 2 ;;
      --no-kvm) KVM=0; shift ;;
      --no-wait) WAIT=0; shift ;;
      -f | --follow) FOLLOW=1; shift ;;
      --) shift; REST+=("$@"); break ;;
      -h | --help) usage; exit 0 ;;
      -*) die_usage "unknown option: $1" ;;
      *) REST+=("$1"); shift ;;
    esac
  done
}

# Public keys only, one per line. A private key passed by mistake is refused, never
# copied into user-data, which the VM keeps on disk.
KEY_RE='^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) [A-Za-z0-9+/]+={0,3}( .*)?$'
add_keys() {
  local src="$1" content line found=0
  [ -n "$src" ] || die_usage "--ssh-key needs a key or a file"
  if [ -f "$src" ]; then
    content="$(cat "$src")"
    if [ -z "$IDENTITY" ] && [[ "$src" == *.pub ]] && [ -f "${src%.pub}" ]; then
      IDENTITY="${src%.pub}"
    fi
  elif [[ "$src" != *" "* ]]; then
    die_usage "--ssh-key $src: no such file"
  else
    content="$src"
  fi
  if [[ "$content" == *"PRIVATE KEY"* ]]; then
    die_usage "--ssh-key $src is a private key; pass the public one (.pub)"
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ -z "${line// /}" || "$line" == \#* ]] && continue
    [[ "$line" =~ $KEY_RE ]] || die_usage "not an OpenSSH public key: ${line:0:40}..."
    SSH_KEYS+=("$line")
    found=1
  done <<<"$content"
  [ "$found" = 1 ] || die_usage "no public key in $src"
}

validate_provisioning() {
  [ "${#SSH_KEYS[@]}" -gt 0 ] || die_usage "--ssh-key is required: the VM has no password login"
  [[ "$VM_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die_usage "--user: not a valid user name"
  [ "$VM_USER" != "root" ] || die_usage "--user must not be root"
  case "$MODE" in compose | omnibus | none) ;; *) die_usage "--mode must be compose, omnibus or none" ;; esac
  [[ "$CT_VERSION" =~ ^(latest|v?[0-9]+\.[0-9]+\.[0-9]+)$ ]] || die_usage "--version must be vX.Y.Z or latest"
  [[ "$CLAUDE_CODE" =~ ^(stable|latest|none|[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?)$ ]] \
    || die_usage "--claude-code must be stable, latest, X.Y.Z or none"
}

validate_name() {
  [[ "$NAME" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] \
    || die_usage "--name must be a hostname: lowercase letters, digits and dashes"
}

validate_hardware() {
  [[ "$CPUS" =~ ^[1-9][0-9]*$ ]] || die_usage "--cpus must be a positive number"
  if ! [[ "$MEMORY" =~ ^[0-9]+$ ]] || [ "$MEMORY" -lt 2048 ]; then
    die_usage "--memory is in MiB, at least 2048"
  fi
  [[ "$DISK" =~ ^[0-9]+[GT]$ ]] || die_usage "--disk must look like 20G"
  [[ "$RELEASE" =~ ^[0-9]{2}\.[0-9]{2}$ ]] || die_usage "--release must look like 26.04"
  [ -z "$SSH_PORT" ] || [[ "$SSH_PORT" =~ ^[0-9]+$ && "$SSH_PORT" -ge 1 && "$SSH_PORT" -le 65535 ]] \
    || die_usage "--ssh-port must be a port number"
  if [ "$MEMORY" -lt 4096 ] && [ "$MODE" != "none" ]; then
    info "note: under 4096 MiB the stack and Claude Code compete for memory"
  fi
}

# ── user-data ───────────────────────────────────────────────────────────────
# YAML single-quoted scalar: the only escape is '' for '.
yq() { printf "'%s'" "${1//\'/\'\'}"; }

render_user_data() {
  [ -r "$SETUP_SH" ] || die "missing $SETUP_SH"
  local key
  cat <<EOF
#cloud-config
# Rendered by deploy/vm/vm.sh (Claude Transcripts). Change vm.sh or setup.sh, not this.
hostname: $NAME
users:
  - name: $(yq "$VM_USER")
    gecos: Claude Transcripts demo user
    groups: [adm, sudo]
    shell: /bin/bash
    sudo: 'ALL=(ALL) NOPASSWD:ALL'
    lock_passwd: true
    ssh_authorized_keys:
EOF
  for key in "${SSH_KEYS[@]}"; do
    printf '      - %s\n' "$(yq "$key")"
  done
  cat <<EOF
ssh_pwauth: false
disable_root: true
write_files:
  - path: /usr/local/sbin/claude-transcripts-vm-setup
    owner: root:root
    permissions: '0755'
    content: |
EOF
  sed 's/^/      /' "$SETUP_SH"
  cat <<EOF
runcmd:
  - [/usr/local/sbin/claude-transcripts-vm-setup, --user, $(yq "$VM_USER"), --mode, $(yq "$MODE"), --version, $(yq "$CT_VERSION"), --claude-code, $(yq "$CLAUDE_CODE")]
EOF
}

render_meta_data() {
  printf 'instance-id: %s-%s\nlocal-hostname: %s\n' "$NAME" "$(date +%s)" "$NAME"
}

# ── Host side ───────────────────────────────────────────────────────────────
VM_DIR=""
set_vm_dir() { VM_DIR="$VM_HOME/vms/$NAME"; }
exists() { [ -f "$VM_DIR/vm.env" ]; }

save_config() {
  {
    printf '# vm.sh settings for %s; read by every vm.sh command\n' "$NAME"
    local v
    for v in NAME VM_USER MODE CT_VERSION CLAUDE_CODE CPUS MEMORY DISK SSH_PORT RELEASE IMAGE IDENTITY KVM; do
      printf '%s=%q\n' "$v" "${!v}"
    done
  } >"$VM_DIR/vm.env"
}

load_config() {
  exists || die "no VM named $NAME (vm.sh up --name $NAME --ssh-key ...)"
  local identity="$IDENTITY"
  # shellcheck source=/dev/null
  . "$VM_DIR/vm.env"
  [ -z "$identity" ] || IDENTITY="$identity"
}

pid() { cat "$VM_DIR/qemu.pid" 2>/dev/null || true; }
running() {
  local p
  p="$(pid)"
  [ -n "$p" ] && kill -0 "$p" 2>/dev/null && grep -q qemu "/proc/$p/cmdline" 2>/dev/null
}

port_busy() { (: <"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

pick_ssh_port() {
  local p=2222
  while port_busy "$p"; do
    p=$((p + 1))
    [ "$p" -le 2299 ] || die "no free port in 2222-2299 for SSH; pass --ssh-port"
  done
  SSH_PORT="$p"
}

ssh_opts() {
  SSH_OPTS=(-p "$SSH_PORT" -o "UserKnownHostsFile=$VM_DIR/known_hosts"
    -o StrictHostKeyChecking=accept-new -o LogLevel=ERROR -o ConnectTimeout=5)
  if [ -n "$IDENTITY" ]; then SSH_OPTS+=(-i "$IDENTITY"); fi
}

vm_ssh() {
  ssh_opts
  # shellcheck disable=SC2029  # the remote commands are built here on purpose
  ssh "${SSH_OPTS[@]}" "$VM_USER@127.0.0.1" "$@"
}

# The Ubuntu cloud image, verified against the release's SHA256SUMS and cached under its
# checksum: the release URL serves newer builds over time, and a VM's disk is an overlay
# on the exact file it was created from.
fetch_image() {
  if [ -n "$IMAGE" ]; then
    [ -f "$IMAGE" ] || die "--image $IMAGE: no such file"
    IMAGE="$(cd "$(dirname "$IMAGE")" && pwd)/$(basename "$IMAGE")"
    return
  fi
  local file="ubuntu-$RELEASE-server-cloudimg-amd64.img" url="$IMAGE_BASE_URL/$RELEASE/release"
  local dir="$VM_HOME/images" sums sum cached
  mkdir -p "$dir"
  if sums="$(curl -fsSL "$url/SHA256SUMS")"; then
    sum="$(awk -v f="$file" '$2 == f || $2 == "*" f { print $1 }' <<<"$sums")"
    [ -n "$sum" ] || die "$url/SHA256SUMS lists no $file (is $RELEASE an Ubuntu release with cloud images?)"
    IMAGE="$dir/${file%.img}-${sum:0:12}.img"
    if [ ! -f "$IMAGE" ]; then
      info "downloading $url/$file"
      curl -fL --progress-bar "$url/$file" -o "$IMAGE.part"
      [ "$(sha256sum "$IMAGE.part" | awk '{print $1}')" = "$sum" ] \
        || { rm -f "$IMAGE.part"; die "checksum mismatch for $file; refusing to use it"; }
      mv "$IMAGE.part" "$IMAGE"
    fi
  else
    # Offline: the newest image already verified for this release.
    local f
    cached=""
    for f in "$dir/${file%.img}"-*.img; do
      [ -f "$f" ] || continue
      if [ -z "$cached" ] || [ "$f" -nt "$cached" ]; then cached="$f"; fi
    done
    [ -n "$cached" ] || die "could not fetch $url/SHA256SUMS and no $RELEASE image is cached"
    info "offline: using cached $(basename "$cached")"
    IMAGE="$cached"
  fi
}

# The NoCloud seed: an ISO labelled cidata holding user-data and meta-data.
SEED_TOOL=""
find_seed_tool() {
  local t
  for t in cloud-localds genisoimage mkisofs xorriso; do
    if command -v "$t" >/dev/null 2>&1; then SEED_TOOL="$t" && return; fi
  done
  die "need one of cloud-localds, genisoimage, mkisofs or xorriso to build the cloud-init seed (Debian/Ubuntu: apt install cloud-image-utils)"
}

make_seed() {
  local out="$VM_DIR/seed.iso" ud="$VM_DIR/user-data" md="$VM_DIR/meta-data"
  case "$SEED_TOOL" in
    cloud-localds) cloud-localds "$out" "$ud" "$md" ;;
    xorriso) xorriso -as mkisofs -quiet -output "$out" -volid cidata -joliet -rock "$ud" "$md" ;;
    *) "$SEED_TOOL" -quiet -output "$out" -volid cidata -joliet -rock "$ud" "$md" ;;
  esac
}

check_host() {
  [ "$(uname -m)" = "x86_64" ] || die "x86_64 hosts only (the omnibus image is linux/amd64)"
  need qemu-system-x86_64 "Debian/Ubuntu: apt install qemu-system-x86 qemu-utils; Fedora: dnf install qemu-kvm qemu-img"
  need qemu-img "Debian/Ubuntu: apt install qemu-utils"
  need curl ""
  need ssh "Install an OpenSSH client."
  if [ "$KVM" = 1 ] && ! { [ -r /dev/kvm ] && [ -w /dev/kvm ]; }; then
    if [ -e /dev/kvm ]; then
      die "/dev/kvm is not usable by $(id -un): add yourself to the kvm group (sudo usermod -aG kvm \$USER, then log in again), or --no-kvm to emulate (slow)"
    fi
    die "no /dev/kvm: enable virtualisation in the firmware and load kvm_intel or kvm_amd, or --no-kvm to emulate (slow)"
  fi
}

create() {
  validate_provisioning
  validate_hardware
  check_host
  find_seed_tool
  if [ -z "$SSH_PORT" ]; then pick_ssh_port; fi
  fetch_image
  mkdir -p "$VM_DIR"
  chmod 0700 "$VM_DIR"
  render_user_data >"$VM_DIR/user-data"
  render_meta_data >"$VM_DIR/meta-data"
  make_seed
  qemu-img create -q -f qcow2 -F qcow2 -b "$IMAGE" "$VM_DIR/disk.qcow2" "$DISK"
  save_config
  info "created $NAME in $VM_DIR (mode $MODE, ${CPUS} vCPU, ${MEMORY} MiB, $DISK disk)"
}

boot() {
  check_host
  local accel=(-accel kvm -cpu host)
  if [ "$KVM" = 0 ]; then
    accel=(-accel "tcg,thread=multi" -cpu max)
    info "note: --no-kvm emulates the CPU in software; first-boot setup can take an hour"
  fi
  if port_busy "$SSH_PORT"; then die "127.0.0.1:$SSH_PORT is in use; something else holds the VM's SSH port"; fi
  rm -f "$VM_DIR/qemu.pid"
  local dir="${VM_DIR//,/,,}" # QEMU option values escape a comma by doubling it
  # Headless: no display, the serial console to a file, SSH on a loopback-only port.
  qemu-system-x86_64 \
    -name "ct-vm-$NAME" -machine q35 "${accel[@]}" -smp "$CPUS" -m "$MEMORY" \
    -drive "file=$dir/disk.qcow2,if=virtio,format=qcow2,discard=unmap" \
    -drive "file=$dir/seed.iso,if=virtio,format=raw,readonly=on" \
    -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:$SSH_PORT-:22" \
    -device virtio-net-pci,netdev=net0 \
    -device virtio-rng-pci \
    -display none -serial "file:$VM_DIR/console.log" \
    -pidfile "$VM_DIR/qemu.pid" -daemonize
  info "booted $NAME (pid $(pid)); ssh on 127.0.0.1:$SSH_PORT"
}

# sshd's banner, not a login: a key with a passphrase and no agent would fail a
# BatchMode probe forever. QEMU accepts on the forwarded port before the guest listens,
# so a connection alone proves nothing.
ssh_banner() (
  exec 3<>"/dev/tcp/127.0.0.1/$SSH_PORT" || exit 1
  IFS= read -r -t 5 line <&3 || exit 1
  [[ "$line" == SSH-* ]]
)

wait_ssh() {
  local timeout=$1 deadline=$((SECONDS + $1))
  info "waiting for SSH on 127.0.0.1:$SSH_PORT..."
  until ssh_banner 2>/dev/null; do
    running || die "QEMU exited; see vm.sh console --name $NAME"
    [ "$SECONDS" -lt "$deadline" ] || die "no SSH after ${timeout}s; see vm.sh console --name $NAME"
    sleep 5
  done
  # sshd can answer before cloud-init has created the user. Wait for a login to work;
  # BatchMode keeps a passphrase prompt from hanging this, and if it never works (such a
  # key, no agent) the next step simply asks for the passphrase.
  local _
  for _ in $(seq 1 24); do
    vm_ssh -o BatchMode=yes true 2>/dev/null && return
    sleep 5
  done
}

# Stream the setup's progress lines until cloud-init is done, then report its result.
wait_setup() {
  wait_ssh "$([ "$KVM" = 1 ] && echo 300 || echo 1800)"
  info "first-boot setup (full log: vm.sh logs --name $NAME):"
  # tail stops when `cloud-init status --wait` returns, which is when setup has finished.
  vm_ssh "sudo bash -c 'cloud-init status --wait >/dev/null 2>&1 & w=\$!
    tail -n +1 -F --pid=\$w $SETUP_LOG 2>/dev/null | grep --line-buffered -E \"^(==>|!!)\"'" || true
  report
}

report() {
  local status
  status="$(vm_ssh "cat $SETUP_STATUS 2>/dev/null" || true)"
  case "$status" in
    ok*)
      info ""
      info "ready: $status"
      info "  log in    deploy/vm/vm.sh ssh --name $NAME"
      [ "$MODE" = "none" ] || info "  web UI    deploy/vm/vm.sh tunnel --name $NAME, then http://127.0.0.1:7650/app/"
      ;;
    running*) info "setup still running; vm.sh wait --name $NAME" ;;
    "") die "setup never ran; check vm.sh console --name $NAME and, inside, cloud-init status --long" ;;
    *) die "setup $status; see vm.sh logs --name $NAME" ;;
  esac
}

# ── Commands ────────────────────────────────────────────────────────────────
cmd_up() {
  local fresh=1
  if exists; then
    fresh=0
    [ "${#PROVISION_OPTS[@]}" -eq 0 ] \
      || info "note: $NAME exists; ignoring ${PROVISION_OPTS[*]} (vm.sh destroy to recreate it)"
    local kvm="$KVM"
    load_config
    [ "$kvm" = 1 ] || KVM=0
    if running; then
      info "$NAME is already running (pid $(pid))"
      return
    fi
  else
    create
  fi
  boot
  [ "$WAIT" = 1 ] || return 0
  if [ "$fresh" = 1 ]; then
    wait_setup
  else
    # Set up on an earlier boot; the containers restart on their own.
    wait_ssh "$([ "$KVM" = 1 ] && echo 300 || echo 1800)"
    report
  fi
}

cmd_render() {
  validate_provisioning
  render_user_data
}

cmd_ssh() {
  load_config
  running || die "$NAME is not running (vm.sh up --name $NAME)"
  ssh_opts
  exec ssh "${SSH_OPTS[@]}" "$VM_USER@127.0.0.1" "${REST[@]}"
}

cmd_tunnel() {
  load_config
  running || die "$NAME is not running (vm.sh up --name $NAME)"
  local specs=("${REST[@]}") forwards=() spec local_port remote_port
  [ "${#specs[@]}" -gt 0 ] || specs=(7650)
  for spec in "${specs[@]}"; do
    [[ "$spec" =~ ^([0-9]+:)?[0-9]+$ ]] || die_usage "tunnel takes PORT or LOCAL:REMOTE, not $spec"
    remote_port="${spec#*:}"
    if [[ "$spec" == *:* ]]; then
      local_port="${spec%%:*}"
    else
      # An instance on this machine likely holds the same port; take the next free one.
      local_port="$remote_port"
      while port_busy "$local_port"; do local_port=$((local_port + 1)); done
    fi
    forwards+=(-L "127.0.0.1:$local_port:127.0.0.1:$remote_port")
    if [ "$remote_port" = 7650 ]; then
      info "127.0.0.1:$local_port -> $NAME:$remote_port (web UI: http://127.0.0.1:$local_port/app/)"
    else
      info "127.0.0.1:$local_port -> $NAME:$remote_port"
    fi
  done
  info "Ctrl-C to close"
  ssh_opts
  exec ssh "${SSH_OPTS[@]}" -N -o ExitOnForwardFailure=yes "${forwards[@]}" "$VM_USER@127.0.0.1"
}

cmd_wait() {
  load_config
  running || die "$NAME is not running (vm.sh up --name $NAME)"
  wait_setup
}

cmd_logs() {
  load_config
  running || die "$NAME is not running"
  if [ "$FOLLOW" = 1 ]; then
    vm_ssh "sudo tail -n 50 -F $SETUP_LOG"
  else
    vm_ssh "sudo cat $SETUP_LOG"
  fi
}

cmd_console() {
  load_config
  [ -f "$VM_DIR/console.log" ] || die "no console log yet"
  if [ "$FOLLOW" = 1 ]; then tail -n 50 -F "$VM_DIR/console.log"; else cat "$VM_DIR/console.log"; fi
}

cmd_status() {
  load_config
  info "$NAME: $(running && echo "running (pid $(pid))" || echo stopped)"
  info "  mode $MODE, version $CT_VERSION, user $VM_USER, ssh 127.0.0.1:$SSH_PORT"
  info "  ${CPUS} vCPU, ${MEMORY} MiB, disk $DISK at $VM_DIR"
  if running; then
    info "  setup: $(vm_ssh -o BatchMode=yes "cat $SETUP_STATUS 2>/dev/null || echo 'not started'" 2>/dev/null || echo 'unreachable')"
  fi
}

cmd_list() {
  local d
  [ -d "$VM_HOME/vms" ] || { info "no VMs in $VM_HOME"; return; }
  for d in "$VM_HOME"/vms/*/; do
    [ -f "$d/vm.env" ] || continue
    NAME="$(basename "$d")"
    set_vm_dir
    load_config
    printf '%-20s %-8s %-8s ssh 127.0.0.1:%s\n' "$NAME" "$(running && echo running || echo stopped)" "$MODE" "$SSH_PORT"
  done
}

cmd_down() {
  load_config
  running || { info "$NAME is not running"; return; }
  local p
  p="$(pid)"
  info "shutting down $NAME..."
  vm_ssh "sudo systemctl poweroff" >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do
    kill -0 "$p" 2>/dev/null || { info "stopped"; return; }
    sleep 1
  done
  info "no clean shutdown after 60s; stopping QEMU"
  kill "$p" 2>/dev/null || true
}

cmd_destroy() {
  load_config
  cmd_down
  rm -rf "$VM_DIR"
  info "deleted $VM_DIR (cached images stay in $VM_HOME/images)"
}

main() {
  local cmd="${1:-help}"
  [ $# -eq 0 ] || shift
  parse "$@"
  validate_name
  set_vm_dir
  case "$cmd" in
    up) cmd_up ;;
    render) cmd_render ;;
    ssh) cmd_ssh ;;
    tunnel) cmd_tunnel ;;
    wait) cmd_wait ;;
    logs) cmd_logs ;;
    console) cmd_console ;;
    status) cmd_status ;;
    list) cmd_list ;;
    down) cmd_down ;;
    destroy) cmd_destroy ;;
    help | -h | --help) usage ;;
    *) die_usage "unknown command: $cmd" ;;
  esac
}

main "$@"
