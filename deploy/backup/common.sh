# shellcheck shell=bash
# Shared by the backup scripts (R4-BACKUP, OWN-D110). Sourced, never run. Works with bash 3.2 (macOS) and later.
# It reuses env_file_value and file_mode of ../scripts/lib.sh; mac-setup.sh installs both folders side by side.

set -u
umask 077
BACKUP_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../scripts/lib.sh
. "$BACKUP_HOME/../scripts/lib.sh"
# A pipe fails when ANY stage fails: a mongodump or an export that breaks off must not pass because `age` ended well. lib.sh sets it too; the backups
# must not depend on that.
set -o pipefail
# cron and launchd start with a minimal PATH; ~/bin holds age on the server, /opt/homebrew/bin on the Mac
export PATH="$HOME/bin:$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"

# shellcheck disable=SC2034
SSH_OPTIONS=(-o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4)

# find_backup_node: PP_BACKUP_NODE, else the nvm version the deployment uses, else node on PATH, else the newest nvm install.
# nvm.sh is not sourced: it is not written for `set -u`, and cron would stop there.
find_backup_node() {
  local candidate newest
  # shellcheck disable=SC2012
  newest="$(ls -1 "$HOME"/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -n 1)"
  for candidate in "${PP_BACKUP_NODE:-}" "$HOME/.nvm/versions/node/v${NODE_VERSION:-24.18.1}/bin/node" "$(command -v node 2>/dev/null)" "$newest"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then NODE_BIN="$candidate"; return 0; fi
  done
  return 1
}

blib() { "$NODE_BIN" "$BACKUP_HOME/backup-lib.mjs" "$@"; }

# take_lock FILE: an exclusive lock held by this process until it exits, however it exits (so there is no stale lock to clear).
# The kernel's flock, through flock(1) on Linux or perl on macOS, on file descriptor 9.
take_lock() {
  exec 9>>"$1" || return 1
  if command -v flock >/dev/null 2>&1; then flock -n 9
  else perl -e 'use Fcntl ":flock"; open(my $f, ">&=", 9) or exit 1; exit(flock($f, LOCK_EX | LOCK_NB) ? 0 : 1)'; fi
}

# safe_path PATH: absolute, and only characters that are plain in a crontab line, a plist and a remote rsync path.
safe_path() { [[ "$1" =~ ^/[A-Za-z0-9._/@+-]+$ ]]; }

# valid_recipient TEXT: an age public key (X25519, or the longer post-quantum kind). The bech32 alphabet has no b, i, o or 1, so the
# example of .env.example and a private key are both refused.
valid_recipient() { [[ "$1" =~ ^age1(pq1)?[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58,}$ ]]; }

# The Mongo tools run inside the container. The connection arrives as the FIRST LINE of standard input and is kept in a 0600 file there for
# the length of the run (the tools take a config file, not a pipe); it is in no argument list and in no environment. The rest of standard
# input, if any, belongs to the tool. $1 is the tool, the other arguments are the tool's.
# shellcheck disable=SC2016
IN_CONTAINER='umask 077; cfg=$(mktemp) || exit 1; trap "rm -f \"$cfg\"" EXIT; trap "exit 130" HUP INT TERM
IFS= read -r line || exit 1; printf "%s\n" "$line" >"$cfg"; line=; tool=$1; shift; "$tool" --config "$cfg" "$@"'
# mongo_tool CONTAINER TOOL ARGS...
mongo_tool() { local container="$1"; shift; docker exec -i "$container" sh -c "$IN_CONTAINER" pp-backup "$@"; }

# scrub: removes connection strings from a tool's messages before they are shown.
scrub() { sed -E 's#mongodb(\+srv)?://[^[:space:]"]*#mongodb://(hidden)#g'; }
