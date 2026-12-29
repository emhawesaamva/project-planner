#!/usr/bin/env bash
# mac-pull.sh (R4-BACKUP, OWN-D110; the pull model of OPS-312): copies the encrypted backups from the server to the owner's Mac. launchd runs the
# installed copy every day and at login (mac-setup.sh); it can also be run by hand. The server holds no credential for the Mac.
#
# Usage:  mac-pull.sh      (no options; settings in ~/.config/project-planner/backup.env or PP_BACKUP_CONFIG)
#
# It fetches every backup it does not have, so missed nights are caught up while the server still keeps them. It never changes or deletes a copy because the
# server did: files here are only added, then checked against the manifest's SHA-256, then thinned by the Mac's own retention (14 daily, 8 weekly, 12 monthly).
# A set that fails its check, or whose name has a false date or class (retention goes by the name), goes to `quarantine/` before anything is thinned. The key is not needed and not read.
# After every pull, good or bad, it tells the server how the copies HERE are (R3-BACKUPCHECK, OWN-D149): one small file, status/mac-copy.json, sent with the
# same rsync over the same ssh access as the pull, into the server's status folder. It holds a format version, the time, one of three result codes, the name of
# the newest set here and the number of sets; no message, path, name, hash or key. A report that cannot be sent is logged here and changes nothing else:
# this log and status/pull.json stay the authority on the copies.
# Exit: 0 all good; 1 something is wrong, including a server whose newest backup is over 36 hours old (status/pull.json says what); 75 already running.

# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

[ $# -eq 0 ] || die_usage "mac-pull.sh takes no options; its settings are in ~/.config/project-planner/backup.env"
config="${PP_BACKUP_CONFIG:-$HOME/.config/project-planner/backup.env}"
[ -f "$config" ] || die_usage "no settings: $config (run mac-setup.sh)"
target="$(env_file_value "$config" PP_BACKUP_SSH_TARGET)"
remote_dir="$(env_file_value "$config" PP_BACKUP_REMOTE_DIR)"
dir="$(env_file_value "$config" PP_BACKUP_DEST)"
PP_BACKUP_NODE="$(env_file_value "$config" PP_BACKUP_NODE)"
[[ "$target" =~ ^[A-Za-z0-9_][A-Za-z0-9._@-]*$ ]] || die_usage "PP_BACKUP_SSH_TARGET is not set in $config"
[[ "$remote_dir" =~ ^[A-Za-z0-9._/][A-Za-z0-9._/-]*$ ]] || die_usage "PP_BACKUP_REMOTE_DIR is not set in $config"
safe_path "$dir" || die_usage "PP_BACKUP_DEST is not set in $config"
find_backup_node || die_usage "node was not found (PP_BACKUP_NODE, PATH or ~/.nvm)"
mkdir -p "$dir/status" && chmod 700 "$dir" "$dir/status" || die_usage "cannot create $dir"
take_lock "$dir/.lock" || { echo "mac-pull: another run is in progress" >&2; exit 75; }

problems=""
# the result for the server is about the copies here only: `quarantined` beats `pull_failed` beats `ok`. A stale or failed backup ON THE SERVER is not in it
# (the server knows that itself), though it is a problem for this run's exit code and for pull.json.
copies=ok
problem() { problems="${problems:+$problems; }$1"; echo "FAIL    mac-pull: $1" >&2; }
fetch() { rsync -rt --timeout=120 -e "ssh ${SSH_OPTIONS[*]}" "$@"; }

echo "mac-pull: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
# --ignore-existing: a copy that is here is never replaced, whatever the server now holds. No --delete, for the same reason.
if ! fetch --ignore-existing --include='pp-*.age' --include='pp-*.manifest.json' --exclude='*' "$target:$remote_dir/" "$dir/"; then
  copies=pull_failed
  problem "the server could not be reached or the copy failed; the next run catches up"
elif ! fetch "$target:$remote_dir/status/last-run.json" "$dir/status/last-run.json"; then
  copies=pull_failed
  problem "the server's status file could not be copied"
else
  message="$(blib server-state "$dir" 2>&1)" || problem "${message#backup-lib: }"
fi

while IFS= read -r name; do
  [ -n "$name" ] || continue
  chmod 600 "$dir/$name".* 2>/dev/null
  if ! message="$(blib check-pulled "$dir" "$name" 2>&1)"; then
    mkdir -p "$dir/quarantine" && mv -f "$dir/$name".* "$dir/quarantine/"
    copies=quarantined
    problem "$name: ${message#backup-lib: } (moved to quarantine)"
  fi
done <<<"$(blib sets "$dir")"

pruned="$(blib prune "$dir")" || { [ "$copies" = quarantined ] || copies=pull_failed; problem "retention failed"; }
# The report. It never changes the result of the pull: whatever goes wrong here is one line in the log.
if ! blib mac-report "$dir" "$copies"; then
  echo "NOTE    mac-pull: the report for the server could not be written; the pull itself is not affected" >&2
elif ! fetch "$dir/status/mac-copy.json" "$target:$remote_dir/status/mac-copy.json"; then
  echo "NOTE    mac-pull: the report could not be sent to the server; the pull itself is not affected" >&2
fi
if [ -n "$problems" ]; then blib pull-status "$dir" failed "$problems"; exit 1; fi
blib pull-status "$dir" success "" || exit 1
echo "PASS    mac-pull: $(blib sets "$dir" | wc -l | tr -d ' ') backups here, newest $(blib sets "$dir" | tail -n 1), all as in their manifests; $pruned"
