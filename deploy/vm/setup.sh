#!/usr/bin/env bash
# Provision an Ubuntu machine for trying Claude Transcripts: Docker Engine with Compose,
# Claude Code, and Claude Transcripts installed one of two ways.
#
#   sudo ./setup.sh --user ubuntu --mode compose   # install.sh, then `claude-transcripts install`
#   sudo ./setup.sh --user ubuntu --mode omnibus   # the omnibus container, then `setup --webapi`
#   sudo ./setup.sh --user ubuntu --mode none      # Docker and Claude Code only
#
# vm.sh runs this from cloud-init on first boot, but it runs on any Ubuntu LTS machine you
# have root on. Re-running is safe: each step checks for, or replaces, what it finds.
# Everything goes to $LOG; lines starting "==>" are the progress `vm.sh wait` shows.
set -euo pipefail

REPO="vredchenko/claude-transcripts"
LOG=/var/log/claude-transcripts-vm-setup.log
STATE_DIR=/var/lib/claude-transcripts-vm
CLAUDE_INSTALLER_URL="https://claude.ai/install.sh"
OMNIBUS_NAME="claude-transcripts"
WEBAPI_PORT=7650

usage() {
  cat <<'EOF'
Usage: sudo setup.sh [options]

  --user NAME            account to install for (default: $SUDO_USER); must exist
  --mode MODE            compose | omnibus | none (default: compose)
  --version VERSION      Claude Transcripts release, vX.Y.Z or latest (default: latest)
  --claude-code TARGET   Claude Code: stable, latest, X.Y.Z, or none (default: stable)
  --omnibus-image REF    omnibus image without tag (default: ghcr.io/vredchenko/claude-transcripts-omnibus)
  --wait SECONDS         how long to wait for the omnibus to turn healthy (default: 900)
  -h, --help
EOF
}

die_usage() {
  printf 'setup.sh: %s\n' "$1" >&2
  usage >&2
  exit 2
}

CT_USER="${SUDO_USER:-}"
[ "$CT_USER" = "root" ] && CT_USER=""
MODE=compose
CT_VERSION=latest
CLAUDE_CODE=stable
OMNIBUS_IMAGE="ghcr.io/vredchenko/claude-transcripts-omnibus"
WAIT_SECONDS=900

while [ $# -gt 0 ]; do
  case "$1" in
    --user) CT_USER="${2:-}"; shift 2 ;;
    --mode) MODE="${2:-}"; shift 2 ;;
    --version) CT_VERSION="${2:-}"; shift 2 ;;
    --claude-code) CLAUDE_CODE="${2:-}"; shift 2 ;;
    --omnibus-image) OMNIBUS_IMAGE="${2:-}"; shift 2 ;;
    --wait) WAIT_SECONDS="${2:-}"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) die_usage "unknown option: $1" ;;
  esac
done

case "$MODE" in compose | omnibus | none) ;; *) die_usage "--mode must be compose, omnibus or none" ;; esac
[[ "$CT_VERSION" =~ ^(latest|v?[0-9]+\.[0-9]+\.[0-9]+)$ ]] || die_usage "--version must be vX.Y.Z or latest"
[[ "$CT_VERSION" =~ ^[0-9] ]] && CT_VERSION="v$CT_VERSION"
[[ "$CLAUDE_CODE" =~ ^(stable|latest|none|[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?)$ ]] \
  || die_usage "--claude-code must be stable, latest, X.Y.Z or none"
[[ "$WAIT_SECONDS" =~ ^[0-9]+$ ]] || die_usage "--wait must be a number of seconds"
[ -n "$CT_USER" ] || die_usage "say which account to install for with --user"
[ "$CT_USER" != "root" ] || die_usage "--user must not be root: Claude Code and the hook live in a user's home"

[ "$(id -u)" -eq 0 ] || { echo "setup.sh: run as root (sudo)" >&2; exit 1; }
id "$CT_USER" >/dev/null 2>&1 || { echo "setup.sh: no such user: $CT_USER" >&2; exit 1; }
# shellcheck source=/dev/null
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || { echo "setup.sh: this is for Ubuntu (found ${ID:-unknown})" >&2; exit 1; }

mkdir -p "$STATE_DIR"
touch "$LOG"
chmod 0644 "$LOG"
exec > >(tee -a "$LOG") 2>&1

STEP="start"
WORK="$(mktemp -d)"
chmod 0755 "$WORK"
finish() {
  rc=$?
  rm -rf "$WORK"
  if [ "$rc" -ne 0 ]; then
    printf 'failed during: %s\n' "$STEP" >"$STATE_DIR/status"
    printf '!! setup failed during "%s" (exit %s); the full log is %s\n' "$STEP" "$rc" "$LOG"
  fi
}
trap finish EXIT

step() {
  STEP="$1"
  printf '==> %s\n' "$1"
}

note() { printf '==>   %s\n' "$1"; }

# Run a command as the user in a login shell: their HOME, their groups (docker, once
# added) and ~/.profile's PATH, which has ~/.local/bin, where both installers put their
# binaries. The arguments reach the command as they are, never re-parsed by a shell.
as_user() { sudo -H -u "$CT_USER" -- bash -lc 'cd ~ && exec "$@"' as_user "$@"; }

user_home() { getent passwd "$CT_USER" | cut -d: -f6; }

# Ubuntu puts ~/.local/bin on PATH for login shells only, so `ssh vm claude-transcripts
# sessions` wouldn't find it. A link in /usr/local/bin reaches every shell; updates land
# behind it, in the user's own copy.
link_bin() { ln -sfn "$(user_home)/.local/bin/$1" "/usr/local/bin/$1"; }

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
# A fresh cloud image runs its own apt timers on first boot; wait for the lock rather
# than fail on it.
apt_get() { apt-get -y -q -o DPkg::Lock::Timeout=900 "$@"; }

echo "running" >"$STATE_DIR/status"
printf '==> Claude Transcripts VM setup: mode=%s version=%s claude-code=%s user=%s (%s)\n' \
  "$MODE" "$CT_VERSION" "$CLAUDE_CODE" "$CT_USER" "${PRETTY_NAME:-Ubuntu}"

# ── Packages ────────────────────────────────────────────────────────────────
step "base packages"
apt_get update
apt_get install --no-install-recommends ca-certificates curl git jq

# ── Docker Engine + Compose v2 + buildx ─────────────────────────────────────
# From Docker's apt repository, as docs.docker.com/engine/install/ubuntu describes.
# buildx matters: `claude-transcripts install` builds the Fossil image, whose Dockerfile
# needs BuildKit.
step "docker engine"
if docker compose version >/dev/null 2>&1 && docker buildx version >/dev/null 2>&1; then
  note "already installed: $(docker --version)"
else
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt_get update
  apt_get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
usermod -aG docker "$CT_USER"
note "$(docker --version); $(docker compose version)"

# ── Claude Code ─────────────────────────────────────────────────────────────
if [ "$CLAUDE_CODE" = "none" ]; then
  step "claude code: skipped (--claude-code none)"
else
  step "claude code ($CLAUDE_CODE)"
  # The native installer refuses to run as root for someone else, so it runs as the user.
  curl -fsSL "$CLAUDE_INSTALLER_URL" -o "$WORK/claude-install.sh"
  chmod 0644 "$WORK/claude-install.sh"
  as_user bash "$WORK/claude-install.sh" "$CLAUDE_CODE"
  link_bin claude
  note "claude $(as_user claude --version)"
fi
# The hook and statusline register in here; make sure it exists even without Claude Code.
install -d -m 0700 -o "$CT_USER" -g "$(id -gn "$CT_USER")" "$(user_home)/.claude"

# ── Claude Transcripts ──────────────────────────────────────────────────────
resolve_version() {
  if [ "$CT_VERSION" = "latest" ]; then
    # The tag from the redirect to /releases/latest, as install.sh does it: no API token.
    CT_VERSION="$(curl -fsSLI -o /dev/null -w '%{url_effective}' \
      "https://github.com/$REPO/releases/latest" | sed 's#.*/tag/##')"
    [[ "$CT_VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] \
      || { echo "could not resolve the latest release (got '$CT_VERSION')" >&2; return 1; }
  fi
  note "release $CT_VERSION"
}

# install.sh from the release's own tag, so the installer and the binary match.
fetch_installer() {
  curl -fsSL "https://raw.githubusercontent.com/$REPO/$CT_VERSION/install.sh" -o "$WORK/install.sh"
  chmod 0644 "$WORK/install.sh"
}

compose_installed() { [ -e "$(user_home)/.config/claude-transcripts/instance.env" ]; }
omnibus_present() { docker container inspect "$OMNIBUS_NAME" >/dev/null 2>&1; }

wait_healthy() {
  local deadline=$((SECONDS + WAIT_SECONDS)) state
  while :; do
    state="$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$OMNIBUS_NAME")"
    case "$state" in
      running/healthy) return 0 ;;
      exited/* | dead/*)
        docker logs --tail 40 "$OMNIBUS_NAME" || true
        echo "the omnibus container stopped ($state)" >&2
        return 1
        ;;
    esac
    if [ "$SECONDS" -ge "$deadline" ]; then
      docker logs --tail 40 "$OMNIBUS_NAME" || true
      echo "the omnibus was not healthy after ${WAIT_SECONDS}s ($state)" >&2
      return 1
    fi
    sleep 5
  done
}

# Releases publish the omnibus for amd64 only, and docker pulls it on an Arm machine all
# the same (with a warning), to fail at run time. Build that release here instead, from
# the repository at its tag: the Dockerfile supports both architectures.
build_if_foreign_arch() {
  local image="$1" want have
  want="$(docker version -f '{{.Server.Arch}}')"
  have="$(docker image inspect -f '{{.Architecture}}' "$image")"
  [ "$want" != "$have" ] || return 0
  note "the image is $have and this machine is $want; building $CT_VERSION here (10 minutes or more)"
  OMNIBUS_TAG="$image" OMNIBUS_GIT_REF="$CT_VERSION" docker buildx bake \
    "https://github.com/$REPO.git#$CT_VERSION" -f deploy/omnibus/docker-bake.hcl --load omnibus
}

case "$MODE" in
  none)
    step "claude transcripts: skipped (--mode none)"
    ;;

  compose)
    step "claude transcripts: compose stack"
    if omnibus_present; then
      echo "an omnibus container named $OMNIBUS_NAME exists; remove it before installing the compose stack" >&2
      false
    fi
    resolve_version
    fetch_installer
    # install.sh puts the binary in ~/.local/bin and hands over to `claude-transcripts
    # install`: compose files, secrets, stack up, provisioning, app, hook, search.
    as_user env CT_INSTALL_VERSION="$CT_VERSION" sh "$WORK/install.sh" --yes
    ;;

  omnibus)
    step "claude transcripts: omnibus container"
    if compose_installed; then
      echo "a compose install exists for $CT_USER; run \`claude-transcripts uninstall\` first" >&2
      false
    fi
    resolve_version
    image="$OMNIBUS_IMAGE:$CT_VERSION"
    note "pulling $image"
    docker pull -q "$image"
    build_if_foreign_arch "$image"
    # Recreating on the same volume is the omnibus's upgrade path; provisioning re-runs
    # and changes nothing that exists.
    if omnibus_present; then docker rm -f "$OMNIBUS_NAME" >/dev/null; fi
    # Every port on loopback only. Garage's admin API and web UI hold the admin token,
    # so they stay off any other interface (docs/operate/omnibus.md).
    docker run -d --name "$OMNIBUS_NAME" --restart unless-stopped \
      -p "127.0.0.1:7650-7658:7650-7658" -v ct-omnibus:/data "$image" >/dev/null
    note "waiting for the omnibus to turn healthy (first boot takes a minute or more)"
    wait_healthy
    step "claude transcripts: CLI and hook"
    fetch_installer
    as_user env CT_INSTALL_VERSION="$CT_VERSION" CT_NO_RUN=1 sh "$WORK/install.sh"
    as_user claude-transcripts setup --webapi "http://127.0.0.1:$WEBAPI_PORT"
    ;;
esac

if [ "$MODE" != "none" ]; then
  link_bin claude-transcripts
  step "verify: claude-transcripts doctor"
  as_user claude-transcripts doctor
fi

# ── Login banner ────────────────────────────────────────────────────────────
step "login banner"
label="mode: $MODE"
[ "$MODE" = "none" ] || label="$label, $CT_VERSION"
{
  echo "Claude Transcripts demo VM ($label)"
  if [ "$CLAUDE_CODE" != "none" ]; then
    echo "  claude                        start Claude Code (log in on first run)"
  fi
  if [ "$MODE" != "none" ]; then
    echo "  claude-transcripts sessions   list recorded sessions"
    echo "  web UI                        http://127.0.0.1:$WEBAPI_PORT/app/ (vm.sh tunnel, on the host)"
  fi
  echo "  setup log                     $LOG"
} >"$STATE_DIR/motd"
cat >/etc/update-motd.d/90-claude-transcripts <<EOF
#!/bin/sh
echo
cat $STATE_DIR/motd 2>/dev/null || true
EOF
chmod 0755 /etc/update-motd.d/90-claude-transcripts

printf 'ok: mode=%s version=%s\n' "$MODE" "$CT_VERSION" >"$STATE_DIR/status"
step "done"
