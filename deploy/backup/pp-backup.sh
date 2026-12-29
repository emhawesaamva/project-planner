#!/usr/bin/env bash
# pp-backup.sh (OPS-310, OPS-320, OPS-350; R4-BACKUP, OWN-D110): one encrypted backup of the application's database, on the server, as the
# application user, from that user's crontab (install-server.sh). No root.
#
# Usage:  pp-backup.sh [--env-file <path>] [--label <text>]     one run now, for example before an upgrade
#         pp-backup.sh --scheduled [--env-file <path>]          the nightly form: a failed run is repeated once after 30 minutes
#   --env-file   the application's env file, default ~/apps/pm/.env; mode 600. Read: PP_MONGODB_* (credentials included, never printed, never in an
#                argument), PP_BACKUP_AGE_RECIPIENT (public), PP_BACKUP_KEEP_DAILY, _WEEKLY, _MONTHLY (default 14, 8, 12).
# Backups go to `backups/` beside the env file (mode 700), outside `app/`, which a deploy replaces. PM_MONGO_CONTAINER names the container (pm-mongo).
#
# One run makes  pp-<UTC time>-<d|w|m>.archive.gz.age  (mongodump), .json.age (the JSON export) and .manifest.json (counts, versions, hashes).
# The plaintext is never on disk: both artefacts are piped into `age`. The manifest is stored last, so a set with a manifest is whole.
# Exit: 0 a backup was made; 1 it failed (status/last-run.json says why); 2 bad usage; 75 another run is in progress.

# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

usage() { sed -n '5,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

env_file="${PP_ENV_FILE:-$(default_env_file)}"
label=""
scheduled=0
while [ $# -gt 0 ]; do
  case "$1" in
    --env-file)  [ $# -ge 2 ] || die_usage "--env-file needs a value"; env_file="$2"; shift 2 ;;
    --label)     [ $# -ge 2 ] || die_usage "--label needs a value"; label="$2"; shift 2 ;;
    --scheduled) scheduled=1; shift ;;
    -h|--help)   usage; exit 0 ;;
    *)           usage >&2; die_usage "unknown argument: $1" ;;
  esac
done
[[ "$label" =~ ^[A-Za-z0-9._-]{0,60}$ ]] || die_usage "--label may hold letters, digits, dot, dash and underscore, 60 at most"
container="${PM_MONGO_CONTAINER:-pm-mongo}"
[[ "$container" =~ ^[A-Za-z0-9._-]+$ ]] || die_usage "PM_MONGO_CONTAINER may hold letters, digits, dot, dash and underscore only"

if [ "$scheduled" -eq 1 ]; then
  bash "${BASH_SOURCE[0]}" --env-file "$env_file" && exit 0
  status=$?
  [ "$status" -eq 1 ] || exit "$status"
  echo "pp-backup: the run failed; one more try after a pause"
  sleep "${PP_BACKUP_RETRY_SECONDS:-1800}"
  exec bash "${BASH_SOURCE[0]}" --env-file "$env_file"
fi

[ -f "$env_file" ] && [ -r "$env_file" ] || die_usage "the env file is missing or unreadable: $env_file"
[ "$(file_mode "$env_file")" = 600 ] || die_usage "the env file must be mode 600: $env_file"
env_file="$(cd "$(dirname "$env_file")" && pwd)/$(basename "$env_file")"
find_backup_node || die_usage "node was not found (PATH or ~/.nvm)"
app_dir="$(cd "$BACKUP_HOME/../.." && pwd)"
dir="$(dirname "$env_file")/backups"
mkdir -p "$dir/status" && chmod 700 "$dir" "$dir/status" || die_usage "cannot create $dir"

take_lock "$dir/.lock" || { echo "pp-backup: another run is in progress; nothing done" >&2; exit 75; }

started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
rm -rf "$dir"/.work.*      # left by a run that was killed; the lock says no other run is using them
work=""
stored=""                  # the set's name once all of it is in place
finished=0
finish() { # finish STATE [ERROR]
  finished=1
  blib status "$dir" "$1" "$started_at" "$stored" "${2:-}" || { echo "pp-backup: the status file could not be written" >&2; return 1; }
}
fail_run() { echo "FAIL    pp-backup: $1" >&2; finish failed "$1"; exit 1; }
# shellcheck disable=SC2329,SC2317
on_exit() {
  if [ "$finished" -eq 0 ]; then finish failed "the run was interrupted"; fi
  if [ -n "$work" ]; then rm -rf "$work"; fi
}
trap on_exit EXIT
trap 'exit 1' HUP INT TERM

finish running || exit 1
finished=0
work="$(mktemp -d "$dir/.work.XXXXXX")" || fail_run "no working folder"

# ---- what is needed --------------------------------------------------------------------------------------------------------
recipient="$(env_file_value "$env_file" PP_BACKUP_AGE_RECIPIENT)"
valid_recipient "$recipient" || fail_run "PP_BACKUP_AGE_RECIPIENT is not set to an age public key"
database="$(env_file_value "$env_file" PP_MONGODB_DB)"
[[ "$database" =~ ^[A-Za-z0-9_-]{1,60}$ ]] || fail_run "PP_MONGODB_DB is not set in the env file"
for tool in age docker gzip; do command -v "$tool" >/dev/null 2>&1 || fail_run "$tool is not installed"; done

pp() { (cd "$app_dir" && "$NODE_BIN" --env-file="$env_file" --import tsx apps/api/cli/pp.ts "$@"); }
encrypt() { age -r "$recipient" -o "$1"; }
set_name="$(blib set-name)" || fail_run "no name for the backup"

# ---- the export, the counts, the dump (OPS-310 steps 2, 6 and 3: the dump follows the counts closely) ----------------------
pp export-json 2>"$work/export.log" | encrypt "$work/$set_name.json.age" || { scrub <"$work/export.log" >&2; fail_run "the JSON export failed"; }
pp backup:describe >"$work/describe" 2>"$work/describe.log" || { scrub <"$work/describe.log" >&2; fail_run "the counts could not be read"; }

# the dump goes to `age` and, through a fifo, to `gzip -t`, which reads the whole archive and checks its checksum (OPS-310 step 4)
mkfifo "$work/fifo" || fail_run "no fifo"
gzip -t <"$work/fifo" 2>/dev/null &
gzip_pid=$!
"$NODE_BIN" --env-file="$env_file" "$BACKUP_HOME/backup-lib.mjs" mongo-config 2>"$work/dump.log" \
  | mongo_tool "$container" mongodump --db "$database" --gzip --archive 2>>"$work/dump.log" \
  | tee "$work/fifo" | encrypt "$work/$set_name.archive.gz.age"
dump_status=$?   # of the whole pipe (pipefail, common.sh): any stage that fails counts
wait "$gzip_pid"; gzip_status=$?
if [ "$dump_status" -ne 0 ]; then tail -n 5 "$work/dump.log" | scrub >&2; fail_run "mongodump or the encryption failed"; fi
[ "$gzip_status" -eq 0 ] || fail_run "the dump is not a whole gzip archive"
[ "$(wc -c <"$work/$set_name.archive.gz.age")" -gt 1024 ] || fail_run "the dump is too small to be a backup"

# ---- the manifest, then into place, the manifest last ----------------------------------------------------------------------
blib manifest "$work" "$set_name" "$work/describe" "$started_at" "$label" && blib check-set "$work" "$set_name" || fail_run "the manifest could not be made"
for part in archive.gz.age json.age manifest.json; do
  chmod 600 "$work/$set_name.$part" && mv "$work/$set_name.$part" "$dir/" || fail_run "the backup could not be stored"
done
stored="$set_name"

# ---- retention (OPS-320) ---------------------------------------------------------------------------------------------------
keep() { env_file_value "$env_file" "PP_BACKUP_KEEP_$1"; }
pruned="$(PP_BACKUP_KEEP_DAILY="$(keep DAILY)" PP_BACKUP_KEEP_WEEKLY="$(keep WEEKLY)" PP_BACKUP_KEEP_MONTHLY="$(keep MONTHLY)" blib prune "$dir")" \
  || fail_run "the backup is stored, but retention failed"

finish success || exit 1
echo "PASS    pp-backup: $(blib check-status "$dir"); $pruned"
