#!/usr/bin/env bash
# harden-mongo.sh (R4-SECURITY, OWN-D158; OPS-203..207 for the real deployment, OWN-D3): makes the MongoDB container again from its
# own `docker inspect`, with the SAME image, command, environment, data volumes, network and loopback port, plus:
#   --security-opt no-new-privileges     --cap-drop ALL (with CHOWN, DAC_OVERRIDE, SETGID, SETUID added back: the image's entrypoint
#   --read-only, a tmpfs at /tmp          needs them while it is root; mongod itself runs as `mongodb` with no capability)
#   a memory limit and a pids limit       a restart policy
# It changes nothing unless --apply is given. Run it on the server as the application user (who is in the docker group; no root).
#
# Usage:  harden-mongo.sh [--apply] [--rollback] [--image <name:tag@sha256:digest>] [--env-file <path>] [--base-url <https://host>] [--state-dir <dir>] [--no-pm2]
#   (no option)   DRY RUN: shows the old container (environment values hidden), the `docker run` that would replace it and what it adds.
#   --apply       does it: see "What --apply does" below.
#   --rollback    DRY RUN of the way back; with --apply it puts the previous container back (the kept one, else one made from the saved inspect).
#   --image       an upgrade (OWN-D179): the new container is made on this image, pinned by digest (MONGO_IMAGE of lib.sh), pulled if it is
#                 missing. Everything else is as above; a container that already has every option is made again all the same. Keep to
#                 patch releases of the same series: mongod may change its data files on a larger step, and --rollback then cannot go back.
#   --env-file    the application's env file (or PP_ENV_FILE); default ~/apps/pm/.env. `pp backup:describe` and `pp verify` read the database
#                 through it, as the application does. Nothing of it is printed.
#   --base-url    the public origin through which /readyz is asked (or PP_BASE_URL); default PP_PUBLIC_BASE_URL of the env file. The API refuses a
#                 request to 127.0.0.1 in production (SEC-342), so it is asked as verify-prod.sh check 7 asks it: by its public name.
#   --state-dir   where the old container's inspect, the counts and the log of the run are kept; default `harden/` beside the env file, mode 700.
#   --no-pm2      for a throwaway container on a development machine only: the API is neither stopped nor started.
# Settings (environment): PM_MONGO_CONTAINER (pm-mongo), PM_PM2_NAME (pm-api), PM_MONGO_MEMORY (2g, OPS-203), PM_MONGO_PIDS (1024),
#   PP_HARDEN_MAX_BACKUP_MINUTES (120: how old the last good backup may be).
#
# What --apply does, in this order; any failure from step 5 on puts the old container back by itself and starts the API again:
#   1 refuses unless the last managed backup is good and younger than PP_HARDEN_MAX_BACKUP_MINUTES (backups/status/last-run.json), and
#     unless the API answers /readyz now, asked in the way it will be asked at the end
#   2 saves the full `docker inspect` of the old container and of its image in the state dir (mode 600: it holds the container's environment)
#     and prints it with the environment values hidden
#   3 stops the API (`pm2 stop`), so that nothing is written while the container is exchanged and the counts can be compared
#   4 counts every collection through the application's own connection (`pp backup:describe`)
#   5 stops the old container cleanly and keeps it, stopped, under the name <name>-pre-harden-<stamp>, with its restart policy
#     off, so that Docker cannot start it beside the new one on the same data after a reboot (its own policy comes back with it)
#   6 starts the new container; waits until the application's connection is answered by a primary
#   7 counts again and compares; runs `pp verify`
#   8 restarts the container once (`docker restart`) and counts again: it comes back by itself with the same data
#   9 starts the API and waits for /readyz to answer 200
# A lost terminal (HUP) does not stop it; INT and TERM put the old container back. `kill -9` cannot be handled.
# Afterwards the old container is still there, stopped. Remove it when satisfied: `docker rm <name>-pre-harden-<stamp>` (never with -v).
# Exit status: 0 done (or a dry run), 1 failed and put back, 2 refused before anything was changed, 3 failed and NOT put back (it says what to do).
set -u

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() { sed -n '2,/^set -u/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//' >&2; }
refuse() { printf 'REFUSED %s\n' "$*" >&2; exit 2; }
say() { printf '%s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }

apply=0; rollback=0; use_pm2=1
env_file="${PP_ENV_FILE:-$(default_env_file)}"
state_dir=""; base_url="${PP_BASE_URL:-}"; new_image=""
while [ $# -gt 0 ]; do
  case "$1" in
    --apply)     apply=1; shift ;;
    --rollback)  rollback=1; shift ;;
    --no-pm2)    use_pm2=0; shift ;;
    --env-file)  [ $# -ge 2 ] || die_usage "--env-file needs a value"; env_file="$2"; shift 2 ;;
    --base-url)  [ $# -ge 2 ] || die_usage "--base-url needs a value"; base_url="$2"; shift 2 ;;
    --image)     [ $# -ge 2 ] || die_usage "--image needs a value"; new_image="$2"; shift 2 ;;
    --state-dir) [ $# -ge 2 ] || die_usage "--state-dir needs a value"; state_dir="$2"; shift 2 ;;
    -h|--help)   usage; exit 0 ;;
    *)           usage; die_usage "unknown argument: $1" ;;
  esac
done

name="${PM_MONGO_CONTAINER:-pm-mongo}"
pm2_name="${PM_PM2_NAME:-pm-api}"
memory="${PM_MONGO_MEMORY:-2g}"
pids="${PM_MONGO_PIDS:-1024}"
max_backup_minutes="${PP_HARDEN_MAX_BACKUP_MINUTES:-120}"
[[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ && "$pm2_name" =~ ^[A-Za-z0-9._-]+$ ]] || die_usage "PM_MONGO_CONTAINER and PM_PM2_NAME may hold letters, digits, dot, dash and underscore only"
[[ "$pids" =~ ^[0-9]{2,6}$ && "$max_backup_minutes" =~ ^[0-9]{1,5}$ ]] || die_usage "PM_MONGO_PIDS and PP_HARDEN_MAX_BACKUP_MINUTES must be numbers"
[[ "$memory" =~ ^[0-9]+[kmgKMG]?$ ]] || die_usage "PM_MONGO_MEMORY must be a size such as 1g or 768m"
if [ -n "$new_image" ]; then
  [ "$rollback" -eq 0 ] || die_usage "--image and --rollback go not together: a rollback puts back the container that ran before, with its image"
  [[ "$new_image" =~ ^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || die_usage "--image must be pinned by digest: name:tag@sha256:<64 hex>"
fi
[ -n "$state_dir" ] || state_dir="$(dirname "$env_file")/harden"
backup_dir="$(dirname "$env_file")/backups"
app_dir="$(cd "$LIB_DIR/../.." && pwd)"
lib="$LIB_DIR/harden-lib.mjs"

# ---- what must be true before anything is looked at ---------------------------------------------------------------------------
command -v docker >/dev/null 2>&1 || refuse "docker is not installed, or not on the PATH of $(id -un)"
case "$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null)" in unix://*) ;; *) refuse "docker does not point at this machine (its endpoint is not a unix:// socket)" ;; esac
docker info >/dev/null 2>&1 || refuse "docker does not answer for $(id -un) (is the user in the docker group?)"
[ -f "$env_file" ] && [ -r "$env_file" ] || refuse "the env file is missing or unreadable: $env_file"
env_mode="$(file_mode "$env_file")"
[ -n "$env_mode" ] && [ $((8#$env_mode & 8#077)) -eq 0 ] || refuse "the env file must not be readable by group or others (mode $env_mode, expected 600): $env_file"
find_node
[ -f "$app_dir/apps/api/cli/pp.ts" ] || refuse "the application is not beside this script (looked for apps/api/cli/pp.ts under $app_dir)"
umask 077
mkdir -p "$state_dir" && chmod 700 "$state_dir" || refuse "cannot make the state dir $state_dir"

pp() { (cd "$app_dir" && "$NODE_BIN" --env-file="$env_file" --import tsx apps/api/cli/pp.ts "$@"); }
exists() { [ -n "$(docker ps -a --filter "name=^$1\$" --format '{{.Names}}' 2>/dev/null)" ]; }
state_of() { docker inspect -f '{{.State.Status}}' "$1" 2>/dev/null; }
id_of() { docker inspect --type container -f '{{.Id}}' "$1" 2>/dev/null; }
policy_of() { docker inspect -f '{{.HostConfig.RestartPolicy.Name}}{{if .HostConfig.RestartPolicy.MaximumRetryCount}}:{{.HostConfig.RestartPolicy.MaximumRetryCount}}{{end}}' "$1" 2>/dev/null; }
set_policy() { docker update --restart="${2:-no}" "$1" >/dev/null; }

# ---- the API under pm2 ----------------------------------------------------------------------------------------------------------
if [ "$use_pm2" -eq 1 ]; then
  if ! command -v pm2 >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 && nvm use "${NODE_VERSION:-24.24.0}" >/dev/null 2>&1
  fi
  command -v pm2 >/dev/null 2>&1 || refuse "pm2 is not on the PATH (also looked in ~/.nvm); the API must be stopped while the container is exchanged"
fi
if [ "$use_pm2" -eq 1 ]; then
  [ -n "$base_url" ] || base_url="$(env_file_value "$env_file" PP_PUBLIC_BASE_URL)"
  validate_base_url "$base_url"   # its messages never repeat the value
  check_curl
  make_tmp
fi
api_stopped=0; stopped_at=0
stop_api() {
  if [ "$use_pm2" -eq 0 ]; then say "the API is not stopped (--no-pm2)"; return 0; fi
  api_stopped=1; stopped_at=$SECONDS   # before the stop: a stop that half worked is still followed by a start
  pm2 stop "$pm2_name" >/dev/null 2>&1 || { say "pm2 could not stop $pm2_name"; start_api; return 1; }
  say "the API ($pm2_name) is stopped"
}
start_api() {
  if [ "$use_pm2" -eq 0 ]; then say "the API is not started (--no-pm2)"; return 0; fi
  [ "$api_stopped" -eq 1 ] || return 0
  pm2 start "$pm2_name" >/dev/null 2>&1 || { say "pm2 could not start $pm2_name: start it by hand (pm2 start $pm2_name)"; return 1; }
  api_stopped=0
  if wait_ready 60; then say "the API ($pm2_name) is started and /readyz answers 200; it was away for $((SECONDS - stopped_at)) s"
  else say "the API is started but /readyz did not answer 200 within 60 s (last answer: $HTTP_CODE)"; return 1; fi
}

# ---- the database, through the application's own connection ----------------------------------------------------------------------
# count_into FILE: `pp backup:describe` into FILE; tries for 90 s to reach a primary (a replica set of one elects itself a few seconds after a start).
count_into() {
  local file="$1" until=$((SECONDS + 90))
  while :; do
    if pp backup:describe >"$file" 2>"$state_dir/describe.err" && [ -s "$file" ]; then rm -f "$state_dir/describe.err"; return 0; fi
    [ "$SECONDS" -lt "$until" ] || break
    sleep 3
  done
  say "the application's connection was not answered in 90 s: $(scrub_line <"$state_dir/describe.err" | tail -n 1)"
  return 1
}
scrub_line() { sed -E 's#mongodb(\+srv)?://[^[:space:]"]*#mongodb://(hidden)#g'; }

# ready_now: asks /readyz before anything is stopped, in the way start_api will ask it, so an API that cannot be asked is found out here.
ready_now() {
  if [ "$use_pm2" -eq 0 ]; then return 0; fi
  request GET /readyz anon
  if [ "$HTTP_CODE" = 200 ]; then say "/readyz answers 200 now"; return 0; fi
  say "/readyz answers $HTTP_CODE now, expected 200: the end of the run could not be told from a failure"; return 1
}

# ---- a run that is broken off ----------------------------------------------------------------------------------------------------
# A lost connection must not leave the API stopped: HUP and a closed output are ignored. INT and TERM undo what was begun.
undo=""   # the function that undoes the exchange; empty before it begins
exec 3>&1 4>&2
interrupted() {
  trap '' INT TERM
  exec 1>&3 2>&4   # the signal may arrive while a function writes to a file, and this runs with its redirections
  say ""; say "interrupted"
  [ -z "$undo" ] || "$undo" "interrupted"   # ends the script
  start_api || exit 3
  say "nothing was changed"; exit 1
}
if [ "$apply" -eq 1 ]; then trap '' HUP PIPE; trap interrupted INT TERM; fi

# ---- the plans ---------------------------------------------------------------------------------------------------------------------
latest_file="$state_dir/latest"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"

if [ "$rollback" -eq 1 ]; then
  [ -s "$latest_file" ] || refuse "there is nothing to roll back: $latest_file does not exist (no --apply has run with this state dir)"
  was="$(cat "$latest_file")"
  [[ "$was" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || refuse "$latest_file does not hold a run of this script"
  kept="$name-pre-harden-$was"
  inspect_file="$state_dir/$was.inspect.json"; image_file="$state_dir/$was.image.json"
  [ -s "$inspect_file" ] && [ -s "$image_file" ] || refuse "the saved inspect of run $was is missing in $state_dir"
  step "rollback of run $was"
  if exists "$kept"; then say "the previous container is kept as $kept: it is put back as it was (renamed and started)"
  else
    say "the previous container is gone: one is made from its saved inspect ($inspect_file)"
    "$NODE_BIN" "$lib" plan "$inspect_file" "$image_file" --name "$name" || refuse "the saved definition cannot be made again (see above)"
  fi
  if [ "$apply" -eq 0 ]; then say ""; say "DRY RUN: nothing was changed. Run again with --rollback --apply to do it."; exit 0; fi
  exists "$name" || refuse "there is no container $name to replace"
  ready_now || say "going on: a rollback is also for an API that does not come up"
  before="$state_dir/$stamp.rollback.before.json"; after="$state_dir/$stamp.rollback.after.json"
  hardened_kept="$name-hardened-$stamp"
  hardened_id="$(id_of "$name")"; hardened_policy="$(policy_of "$name")"
  previous_id="$(id_of "$kept")"   # empty when it is gone
  previous_policy="$("$NODE_BIN" "$lib" restart-policy "$inspect_file")" || refuse "the restart policy of the previous container could not be read"

  put_hardened_back() { # the hardened container back under its name, the API started; ends the script with 1, or 3 when that fails too
    trap '' INT TERM
    say ""; say "FAILED: $1"; say "putting the hardened container back"
    local now; now="$(id_of "$name")"
    if [ -n "$now" ] && [ "$now" != "$hardened_id" ]; then
      docker stop -t 60 "$now" >/dev/null 2>&1
      if [ "$now" = "$previous_id" ]; then docker rename "$now" "$kept" && set_policy "$now" no; else docker rm -f "$now" >/dev/null 2>&1; fi   # no -v
    fi
    docker stop -t 60 "$hardened_id" >/dev/null 2>&1   # an interrupted stop goes on in the daemon: wait for its end, else the start below is lost
    [ "$(id_of "$name")" = "$hardened_id" ] || docker rename "$hardened_id" "$name"
    if set_policy "$hardened_id" "$hardened_policy" && docker start "$hardened_id" >/dev/null && [ "$(id_of "$name")" = "$hardened_id" ] && count_into "$state_dir/$stamp.putback.json" \
       && "$NODE_BIN" "$lib" same-data "$before" "$state_dir/$stamp.putback.json" && start_api; then
      say "the hardened container runs again as $name, with the same data; nothing was rolled back"; exit 1
    fi
    say "the hardened container could NOT be confirmed. It is $hardened_kept or $name (docker ps -a). By hand:  docker rename $hardened_kept $name; docker start $name; pm2 start $pm2_name"
    exit 3
  }

  stop_api || refuse "the API could not be stopped; nothing was changed"
  step "counts before"
  count_into "$before" || { start_api; refuse "the database could not be read before the rollback; nothing was changed"; }
  "$NODE_BIN" "$lib" same-data "$before" "$before"
  step "exchange"
  undo=put_hardened_back
  docker stop -t 60 "$name" >/dev/null || put_hardened_back "the container $name did not stop"
  docker rename "$name" "$hardened_kept" || put_hardened_back "the container could not be renamed"
  set_policy "$hardened_kept" no || put_hardened_back "the restart policy of the hardened container could not be switched off"
  say "the hardened container is stopped and kept as $hardened_kept"
  if [ -n "$previous_id" ]; then
    docker rename "$kept" "$name" && set_policy "$name" "$previous_policy" && docker start "$name" >/dev/null
  else
    "$NODE_BIN" "$lib" run "$inspect_file" "$image_file" --name "$name" --variables "$state_dir/$stamp.env" >/dev/null; made=$?
    rm -f "$state_dir/$stamp.env"
    [ "$made" -eq 0 ]
  fi || put_hardened_back "the previous container could not be started"
  step "counts after"
  count_into "$after" || put_hardened_back "the previous container did not answer the application's connection"
  "$NODE_BIN" "$lib" same-data "$before" "$after" || put_hardened_back "the counts differ after the exchange"
  pp verify >"$state_dir/$stamp.rollback.verify.log" 2>&1 || put_hardened_back "pp verify failed on the previous container (see $state_dir/$stamp.rollback.verify.log)"
  say "$(tail -n 1 "$state_dir/$stamp.rollback.verify.log")"
  undo=""; trap '' INT TERM   # from here the previous container is the one that runs
  rm -f "$latest_file"
  start_api || { say "The previous container runs again as $name with the same data, but the API did not come back: look at it (pm2 logs $pm2_name)."; exit 3; }
  step "done"
  say "the previous container runs again as $name. The hardened one is kept, stopped, as $hardened_kept; remove it with:  docker rm $hardened_kept   (never with -v)"
  exit 0
fi

exists "$name" || refuse "there is no container named $name (PM_MONGO_CONTAINER)"
[ "$(state_of "$name")" = running ] || refuse "the container $name is not running: start it and see that the application works before hardening it"
inspect_file="$state_dir/$stamp.inspect.json"; image_file="$state_dir/$stamp.image.json"
docker inspect "$name" >"$inspect_file" || refuse "docker inspect $name failed"
image_id="$(docker inspect -f '{{.Image}}' "$name")"
docker image inspect "$image_id" >"$image_file" || refuse "the image of $name is no longer on this machine ($image_id)"
chmod 600 "$inspect_file" "$image_file"
new_image_file=""; new_id=""
if [ -n "$new_image" ]; then
  new_image_file="$state_dir/$stamp.new-image.json"
  docker image inspect "$new_image" >/dev/null 2>&1 || docker pull -q "$new_image" >/dev/null || { rm -f "$inspect_file" "$image_file"; refuse "the image $new_image could not be pulled"; }
  docker image inspect "$new_image" >"$new_image_file" && chmod 600 "$new_image_file" || refuse "docker image inspect $new_image failed"
  new_id="$(docker image inspect -f '{{.Id}}' "$new_image")"
  [ "$new_id" != "$image_id" ] || { rm -f "$inspect_file" "$image_file" "$new_image_file"; refuse "the container $name runs $new_image already"; }
fi
image_args=(); [ -z "$new_image_file" ] || image_args=(--image "$new_image_file")

step "the container $name as it is now (environment values hidden; the full inspect is in $inspect_file, mode 600)"
"$NODE_BIN" "$lib" redact "$inspect_file"
step "its hardening now"
"$NODE_BIN" "$lib" hardening "$inspect_file" && already=1 || already=0
step "the container that replaces it"
"$NODE_BIN" "$lib" plan "$inspect_file" "$image_file" --name "$name" --harden --memory "$memory" --pids "$pids" "${image_args[@]}" || { rm -f "$inspect_file" "$image_file" $new_image_file; refuse "the container cannot be made again as it is (see above); nothing was changed"; }

step "the last managed backup"
if backup_state="$("$NODE_BIN" "$LIB_DIR/../backup/backup-lib.mjs" check-status "$backup_dir" 2>&1)" && backup_minutes="$("$NODE_BIN" "$lib" backup-age "$backup_dir" 2>/dev/null)" && [ "$backup_minutes" -le "$max_backup_minutes" ]; then
  say "$backup_state; made $backup_minutes minutes ago (limit $max_backup_minutes)"; backup_ok=1
else
  say "no good backup younger than $max_backup_minutes minutes: ${backup_state:-the status could not be read}${backup_minutes:+ (made $backup_minutes minutes ago)}"; backup_ok=0
fi

step "the API"
ready_now && ready_ok=1 || ready_ok=0

if [ "$apply" -eq 0 ]; then
  rm -f "$inspect_file" "$image_file" $new_image_file
  say ""
  [ "$ready_ok" -eq 1 ] || say "--apply would refuse: the API must answer /readyz first."
  [ "$already" -eq 1 ] && [ -z "$new_image" ] && say "The container already has every option; --apply would refuse."
  [ "$backup_ok" -eq 1 ] || say "--apply would refuse: make a backup first (deploy/backup/pp-backup.sh), then run this within $max_backup_minutes minutes."
  say "DRY RUN: nothing was changed. Run again with --apply to do it."
  exit 0
fi

[ "$already" -eq 0 ] || [ -n "$new_image" ] || { rm -f "$inspect_file" "$image_file"; refuse "the container $name already has every option; nothing to do"; }
[ "$backup_ok" -eq 1 ] || { rm -f "$inspect_file" "$image_file"; refuse "no good managed backup younger than $max_backup_minutes minutes; run deploy/backup/pp-backup.sh first"; }
[ "$ready_ok" -eq 1 ] || { rm -f "$inspect_file" "$image_file"; refuse "the API does not answer /readyz with 200 now (see above); nothing was changed"; }
kept="$name-pre-harden-$stamp"
exists "$kept" && refuse "a container named $kept exists already"
old_id="$(id_of "$name")"; old_policy="$(policy_of "$name")"

stop_api || refuse "the API could not be stopped; nothing was changed"
step "counts before"
count_into "$state_dir/$stamp.before.json" || { start_api; refuse "the database could not be read through the application's connection; nothing was changed"; }
"$NODE_BIN" "$lib" same-data "$state_dir/$stamp.before.json" "$state_dir/$stamp.before.json"

put_back() { # the old container back under its name, the API started; ends the script with 1, or 3 when that fails too
  trap '' INT TERM
  say ""
  say "FAILED: $1"
  say "putting the old container back"
  local now; now="$(id_of "$name")"
  if [ -n "$now" ] && [ "$now" != "$old_id" ]; then   # by id: what is removed is never the old container
    docker stop -t 60 "$now" >/dev/null 2>&1          # a clean stop first: it wrote to the same data folder
    docker rm -f "$now" >/dev/null 2>&1               # its volumes are the old one's and are not removed (no -v)
  fi
  docker stop -t 60 "$old_id" >/dev/null 2>&1        # an interrupted stop goes on in the daemon: wait for its end, else the start below is lost
  [ "$(id_of "$name")" = "$old_id" ] || docker rename "$old_id" "$name"
  if set_policy "$old_id" "$old_policy" && docker start "$old_id" >/dev/null && [ "$(id_of "$name")" = "$old_id" ] && count_into "$state_dir/$stamp.putback.json" && "$NODE_BIN" "$lib" same-data "$state_dir/$stamp.before.json" "$state_dir/$stamp.putback.json"; then
    rm -f "$latest_file"
    say "the old container runs again as $name, with the same data; nothing was hardened. The log of the failed container, if any, is in $state_dir/$stamp.failed.log"
    start_api || { say "but the API did not come back: look at it (pm2 logs $pm2_name)"; exit 3; }
    exit 1
  fi
  say "the old container could NOT be confirmed. It is $kept or $name (docker ps -a). By hand, if $kept exists:  docker rm -f $name; docker rename $kept $name.  Then:  docker start $name; pm2 start $pm2_name"
  exit 3
}

step "exchange"
undo=put_back
docker stop -t 60 "$name" >/dev/null || put_back "the container $name did not stop within 60 s"
docker rename "$name" "$kept" || put_back "the container could not be renamed"
set_policy "$kept" no || put_back "the restart policy of the old container could not be switched off"
say "the old container is stopped and kept as $kept"
printf '%s\n' "$stamp" >"$latest_file"
"$NODE_BIN" "$lib" run "$inspect_file" "$image_file" --name "$name" --harden --memory "$memory" --pids "$pids" "${image_args[@]}" --variables "$state_dir/$stamp.env" >/dev/null; made=$?
rm -f "$state_dir/$stamp.env"
[ "$made" -eq 0 ] || put_back "docker run refused the new container"
say "the new container $name is started"

step "counts after"
count_into "$state_dir/$stamp.after.json" || { docker logs --tail 80 "$name" >"$state_dir/$stamp.failed.log" 2>&1; put_back "the new container did not answer the application's connection (state: $(state_of "$name"))"; }
"$NODE_BIN" "$lib" same-data "$state_dir/$stamp.before.json" "$state_dir/$stamp.after.json" || put_back "the counts differ after the exchange"
pp verify >"$state_dir/$stamp.verify.log" 2>&1 || { scrub_line <"$state_dir/$stamp.verify.log" | tail -n 5; put_back "pp verify failed on the new container"; }
say "$(tail -n 1 "$state_dir/$stamp.verify.log")"

step "a restart"
docker restart -t 60 "$name" >/dev/null || put_back "the new container did not restart"
count_into "$state_dir/$stamp.restarted.json" || { docker logs --tail 80 "$name" >"$state_dir/$stamp.failed.log" 2>&1; put_back "the new container did not come back after a restart"; }
"$NODE_BIN" "$lib" same-data "$state_dir/$stamp.before.json" "$state_dir/$stamp.restarted.json" || put_back "the counts differ after a restart"

step "the container $name now"
docker inspect "$name" >"$state_dir/$stamp.hardened.json" && chmod 600 "$state_dir/$stamp.hardened.json"
"$NODE_BIN" "$lib" hardening "$state_dir/$stamp.hardened.json" || put_back "the new container does not show the options"
[ -z "$new_id" ] || [ "$(docker inspect -f '{{.Image}}' "$name")" = "$new_id" ] || put_back "the new container does not run $new_image"
[ -z "$new_id" ] || say "image: $new_image"
docker port "$name" 2>/dev/null | sed 's/^/published: /'

undo=""; trap '' INT TERM   # from here the new container is the one that runs
start_api || { say "The container is hardened and holds the same data, but the API did not come back: look at it (pm2 logs $pm2_name). To go back: $0 --rollback --apply"; exit 3; }
step "done"
say "$name is hardened. The old container is kept, stopped, as $kept."
say "When satisfied remove it:  docker rm $kept      (never with -v)"
say "To go back:  $0 --rollback --apply"
