#!/usr/bin/env bash
# install-server.sh (R4-BACKUP, OWN-D110): sets the nightly backup up on the server. Run once, as the application user; no root. Safe to repeat.
#
# Usage:  install-server.sh [--env-file <path>] [--schedule '<cron time>'] [--dry-run]
#   --env-file   the application's env file, default ~/apps/pm/.env; it must hold PP_BACKUP_AGE_RECIPIENT (the public key mac-setup.sh prints)
#   --schedule   five cron fields in the SERVER's time zone, default '30 2 * * *' (OPS-310 means 02:30 UTC; the script shows the zone)
#   --dry-run    says what it would do and changes nothing
# It installs `age` in ~/bin from the official release, checked against the SHA-256 below, makes the backup folder (mode 700) and writes one
# line, marked `# pp-backup`, into this user's crontab. Other crontab lines stay as they are.

# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

# The release and the SHA-256 that GitHub publishes for its assets (read 2026-12-26). Change all three together.
AGE_VERSION=v1.4.0
AGE_SHA256_AMD64=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
AGE_SHA256_ARM64=2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436
MARK='# pp-backup'

usage() { sed -n '4,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

env_file="$(default_env_file)"
schedule='30 2 * * *'
dry_run=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file) [ $# -ge 2 ] || die_usage "--env-file needs a value"; env_file="$2"; shift 2 ;;
    --schedule) [ $# -ge 2 ] || die_usage "--schedule needs a value"; schedule="$2"; shift 2 ;;
    --dry-run)  dry_run=1; shift ;;
    -h|--help)  usage; exit 0 ;;
    *)          usage >&2; die_usage "unknown argument: $1" ;;
  esac
done
refuse() { echo "FAIL    install-server: $1" >&2; exit 1; }
would() { if [ "$dry_run" -eq 1 ]; then echo "WOULD   $1"; else echo "DO      $1"; fi; }

# ---- refusals, before anything changes -------------------------------------------------------------------------------------
[ "$(id -u)" -ne 0 ] || refuse "run it as the application user, not as root"
cron_field='[0-9*/,-]+'
[[ "$schedule" =~ ^$cron_field\ $cron_field\ $cron_field\ $cron_field\ $cron_field$ ]] || die_usage "--schedule must be five cron fields"
[ -f "$env_file" ] || refuse "the env file does not exist: $env_file"
env_file="$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")"
[ "$(file_mode "$env_file")" = 600 ] || refuse "the env file must be mode 600: $env_file"
valid_recipient "$(env_file_value "$env_file" PP_BACKUP_AGE_RECIPIENT)" \
  || refuse "PP_BACKUP_AGE_RECIPIENT is not set to an age public key in $env_file (mac-setup.sh prints it)"
dir="$(dirname "$env_file")/backups"
safe_path "$env_file" && safe_path "$BACKUP_HOME" || refuse "a path holds a character that is not safe in a crontab line"
for tool in curl tar sha256sum crontab docker; do command -v "$tool" >/dev/null 2>&1 || refuse "$tool is not installed"; done
find_backup_node || refuse "node was not found (PATH or ~/.nvm)"
docker exec "${PM_MONGO_CONTAINER:-pm-mongo}" sh -c 'command -v mongodump' >/dev/null 2>&1 \
  || refuse "this user cannot run mongodump in the container ${PM_MONGO_CONTAINER:-pm-mongo}"
case "$(uname -s) $(uname -m)" in
  "Linux x86_64")               arch=amd64; age_sha256="$AGE_SHA256_AMD64" ;;
  "Linux aarch64"|"Linux arm64") arch=arm64; age_sha256="$AGE_SHA256_ARM64" ;;
  *) refuse "no age release is pinned for $(uname -s) $(uname -m)" ;;
esac
# an unreadable crontab must not be mistaken for an empty one: that would erase it
current="$(LC_ALL=C crontab -l 2>&1)" || case "$current" in
  *"no crontab for"*) current="" ;;
  *) refuse "this user's crontab cannot be read" ;;
esac

# ---- age -------------------------------------------------------------------------------------------------------------------
if [ "$("$HOME/bin/age" --version 2>/dev/null)" = "$AGE_VERSION" ]; then
  echo "OK      age $AGE_VERSION is in ~/bin"
else
  would "install age $AGE_VERSION ($arch) in ~/bin, SHA-256 checked"
  if [ "$dry_run" -eq 0 ]; then
    tmp="$(mktemp -d)" || refuse "no temporary folder"
    trap 'rm -rf "$tmp"' EXIT
    curl -fsSL --proto '=https' --max-time 120 -o "$tmp/age.tar.gz" "https://github.com/FiloSottile/age/releases/download/$AGE_VERSION/age-$AGE_VERSION-linux-$arch.tar.gz" \
      || refuse "age could not be downloaded"
    printf '%s  %s\n' "$age_sha256" "$tmp/age.tar.gz" | sha256sum -c --status || refuse "the age download does not have the expected SHA-256; nothing installed"
    if ! { tar -xzf "$tmp/age.tar.gz" -C "$tmp" age/age && mkdir -p "$HOME/bin" && install -m 755 "$tmp/age/age" "$HOME/bin/age"; }; then refuse "age could not be installed"; fi
    [ "$("$HOME/bin/age" --version 2>/dev/null)" = "$AGE_VERSION" ] || refuse "the installed age does not run"
  fi
fi

# ---- the folder ------------------------------------------------------------------------------------------------------------
would "make $dir and $dir/status, mode 700"
if [ "$dry_run" -eq 0 ]; then
  if ! { mkdir -p "$dir/status" && chmod 700 "$dir" "$dir/status"; }; then refuse "cannot create $dir"; fi
fi

# ---- the crontab -----------------------------------------------------------------------------------------------------------
line="$schedule /bin/bash $BACKUP_HOME/pp-backup.sh --scheduled --env-file $env_file >>$dir/backup.log 2>&1 $MARK"
others="$(printf '%s\n' "$current" | grep -vF "$MARK" || true)"
if [ "$(printf '%s\n' "$current" | grep -F "$MARK" || true)" = "$line" ]; then
  echo "OK      the crontab line is there"
else
  would "write this crontab line: $line"
  if [ "$dry_run" -eq 0 ]; then
    { [ -z "$others" ] || printf '%s\n' "$others"; printf '%s\n' "$line"; } | crontab - || refuse "the crontab could not be written"
    grep -qxF "$line" <<<"$(crontab -l 2>/dev/null)" || refuse "the crontab does not hold the line"
  fi
fi
echo "NOTE    the schedule is in the server's time zone: $(date +'%Z (UTC%z)'), now $(date +%H:%M)"
if [ "$dry_run" -eq 1 ]; then echo "PASS    install-server: dry run, nothing changed"
else echo "PASS    install-server: installed; now make the first backup: bash $BACKUP_HOME/pp-backup.sh"; fi
