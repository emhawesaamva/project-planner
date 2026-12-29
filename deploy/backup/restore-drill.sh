#!/usr/bin/env bash
# restore-drill.sh (OPS-330, OPS-331; R4-BACKUP, OWN-D110, OWN-D118): proves that a backup can be restored. It decrypts one, restores it into a MongoDB
# made for this drill, runs `pp verify` on the copy, destroys that MongoDB with its data and records the result.
#
# The drill, on the owner's Mac:  restore-drill.sh [--backup <name>] [--backup-dir <path>]
#   --backup         default: the newest one in the backup folder (~/Backups/project-planner on a Mac, ~/apps/pm/backups on the server)
#   The key comes from the login Keychain. A drill of a production backup runs on the Mac only (OWN-D118): the key is never on the server (OPS-311).
#   Its MongoDB is a container pp-drill-*, with its data in memory. A production backup is never drilled into any other MongoDB.
#   TEST ONLY, for a drill of a backup of synthetic data: --identity-file <path> (mode 600), --identity-stdin, and PP_DRILL_MONGODB_URI in the
#   environment (on loopback, directConnection=true) with --container <name>, to use a scratch database in a MongoDB that is already there.
# Real recovery, on the server that is being rebuilt:  PP_DRILL_MONGODB_URI=<uri> ... --identity-stdin --target-db <name> --i-mean-it [--container <name>]
#   restores OVER that database and keeps it. Read "Recovery" in deploy/README.md first.
#
# This script writes neither the key nor decrypted data to a file: both go through pipes and shell variables.
# The drill's MongoDB is destroyed however the drill ends, except by `kill -9`: the next drill then refuses to start and names the leftover.
# A `kill` of this script alone waits for the current step.
# Exit: 0 every item passed and nothing decrypted is left; 1 the drill failed or was interrupted; 2 bad usage or refused.

# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

# The pinned image of ../scripts/lib.sh (tag and digest), which is also that of compose.dev.yaml: a test compares the two.
DRILL_IMAGE="$MONGO_IMAGE"
DRILL_PREFIX=pp-drill-
DRILL_NEEDS_MB=1200 # free memory in Docker before the start: the limit of the container (1 GB) and a margin for the containers that run already

usage() { sed -n '5,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

if [ "$(uname -s)" = Darwin ]; then on_mac=1; dir="$HOME/Backups/project-planner"; container=pp-mongo-1; key_from=keychain
else on_mac=0; dir="$HOME/apps/pm/backups"; container=pm-mongo; key_from=""; fi
name=""; identity_file=""; target_db=""; i_mean_it=0; container_given=0
while [ $# -gt 0 ]; do
  case "$1" in
    --backup)         [ $# -ge 2 ] || die_usage "--backup needs a value"; name="$2"; shift 2 ;;
    --backup-dir)     [ $# -ge 2 ] || die_usage "--backup-dir needs a value"; dir="$2"; shift 2 ;;
    --identity-file)  [ $# -ge 2 ] || die_usage "--identity-file needs a value"; identity_file="$2"; key_from="file"; shift 2 ;;
    --identity-stdin) key_from=stdin; shift ;;
    --container)      [ $# -ge 2 ] || die_usage "--container needs a value"; container="$2"; container_given=1; shift 2 ;;
    --target-db)      [ $# -ge 2 ] || die_usage "--target-db needs a value"; target_db="$2"; shift 2 ;;
    --i-mean-it)      i_mean_it=1; shift ;;
    --uri|--uri=*|--identity|--identity=*|--key|--key=*) die_usage "a connection string or a key is never taken as an argument" ;;
    -h|--help)        usage; exit 0 ;;
    *)                usage >&2; die_usage "unknown argument: $1" ;;
  esac
done

started="$(date +%s)"
uri="${PP_DRILL_MONGODB_URI:-}"
unset PP_DRILL_MONGODB_URI
case "$uri" in ''|mongodb://*) ;; *) die_usage "PP_DRILL_MONGODB_URI must be a mongodb:// URI" ;; esac
[[ "$container" =~ ^[A-Za-z0-9._-]+$ ]] || die_usage "--container may hold letters, digits, dot, dash and underscore only"
[ -d "$dir" ] || die_usage "no backup folder: $dir"
dir="$(cd "$dir" && pwd)"
for tool in age docker; do command -v "$tool" >/dev/null 2>&1 || die_usage "$tool is not installed"; done
find_backup_node || die_usage "node was not found (PATH or ~/.nvm)"
app_dir="$(cd "$BACKUP_HOME/../.." && pwd)"
[ -f "$app_dir/apps/api/cli/pp.ts" ] || die_usage "run it from the application's folder (deploy/backup), not from an installed copy"

# ---- which backup, and may it be restored here -----------------------------------------------------------------------------
[ -n "$name" ] || name="$(blib sets "$dir" | tail -n 1)"
[[ "$name" =~ ^pp-[0-9]{8}T[0-9]{6}Z-[dwm]$ ]] || die_usage "no such backup in $dir"
problem="$(blib check-set "$dir" "$name" 2>&1)" || die_usage "$name cannot be used: ${problem#backup-lib: }"
manifest="$dir/$name.manifest.json"
source_db="$(blib field "$manifest" database)"
source_kind="$(blib field "$manifest" source)"
case "$source_kind" in development|test) production=0 ;; *) production=1 ;; esac # anything not known to be synthetic counts as production
if [ -n "$target_db" ] || [ "$i_mean_it" -eq 1 ]; then
  [ -n "$target_db" ] && [ "$i_mean_it" -eq 1 ] || die_usage "a restore over a real database needs both --target-db <name> and --i-mean-it"
  [[ "$target_db" =~ ^[A-Za-z0-9_-]{1,60}$ ]] || die_usage "--target-db is not a database name"
  case "$target_db" in admin|local|config) die_usage "--target-db is one of MongoDB's own databases" ;; esac
  recovery=1; database="$target_db"
else
  recovery=0; database="pp_drill_$(date -u +%Y%m%d%H%M%S)_$$"   # a name no application uses, so a drill can never hit a real database
fi
own=0 # 1: the drill makes and destroys its own MongoDB
if [ "$recovery" -eq 1 ]; then [ -n "$uri" ] || die_usage "a recovery needs PP_DRILL_MONGODB_URI, the MongoDB to restore into"
elif [ "$production" -eq 1 ] && { [ -n "$uri" ] || [ "$container_given" -eq 1 ]; }; then
  die_usage "$name holds production data (source: ${source_kind:-unknown}); its drill runs in a MongoDB of its own that is destroyed afterwards, never in an existing one: run it without PP_DRILL_MONGODB_URI and --container (OWN-D118)"
elif [ -z "$uri" ]; then
  [ "$container_given" -eq 0 ] || die_usage "--container goes with PP_DRILL_MONGODB_URI"
  own=1; container="$DRILL_PREFIX$(date -u +%Y%m%d%H%M%S)-$$"
fi
if [ "$production" -eq 1 ]; then
  if [ "$recovery" -eq 1 ]; then
    [ "$on_mac" -eq 0 ] || die_usage "$name holds production data (source: ${source_kind:-unknown}); on this Mac it may only be drilled into a MongoDB that is destroyed (OWN-D118, GR-16), never kept"
    [ "$key_from" != file ] || die_usage "--identity-file is for tests with synthetic data: the private key is never in a file (OPS-311)"
  else
    [ "$on_mac" -eq 1 ] || die_usage "$name holds production data (source: ${source_kind:-unknown}); its drill does not run here: the private key is never on the server (OPS-311). Run it on the owner's Mac (OWN-D118, deploy/README.md)"
    [ "$key_from" = keychain ] || die_usage "--identity-file and --identity-stdin are for tests with synthetic data: the key of a production backup stays in the Keychain (OWN-D118)"
  fi
fi
[ -n "$key_from" ] || die_usage "give the age key with --identity-stdin or --identity-file"

# A drill goes to a MongoDB on this machine only. The restore runs inside the container and the checks go through the URI, so both must be the same
# server: otherwise the data would stay in one while the other is checked and cleaned.
if [ "$recovery" -eq 0 ]; then
  case "$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null)" in unix://*) ;; *) die_usage "refused: docker does not point at this machine (its endpoint is not a unix:// socket)" ;; esac
fi
if [ "$recovery" -eq 0 ] && [ "$own" -eq 0 ]; then
  problem="$(PP_MONGODB_URI="$uri" blib local-target 2>&1)" || die_usage "refused: ${problem#backup-lib: }"
  published="$(docker port "$container" 27017/tcp 2>/dev/null)" || die_usage "refused: the container $container does not run or publishes no MongoDB port"
  problem="$(PP_MONGODB_URI="$uri" blib local-target "$published" 2>&1)" || die_usage "refused: ${problem#backup-lib: }"
fi
if [ "$own" -eq 1 ]; then
  leftover="$(docker ps -a --filter "name=^$DRILL_PREFIX" --format '{{.Names}}' 2>/dev/null)" || die_usage "refused: docker does not answer (is Docker Desktop running?)"
  [ -z "$leftover" ] || die_usage "refused: a drill is running, or one was killed and left its MongoDB with decrypted data behind. If no drill is running, remove it:  docker rm -f -v ${leftover//$'\n'/ }"
  docker image inspect "$DRILL_IMAGE" >/dev/null 2>&1 || die_usage "refused: the MongoDB image is not on this machine. Get it:  docker pull $DRILL_IMAGE"
  # MemAvailable of the machine Docker runs on, as any container sees it
  free_mb="$(docker run --rm --name "$container-room" --pull never --network none --memory 64m --entrypoint cat "$DRILL_IMAGE" /proc/meminfo 2>/dev/null | sed -nE 's/^MemAvailable: +([0-9]+) kB$/\1/p')"
  [[ "$free_mb" =~ ^[0-9]+$ ]] || die_usage "refused: could not read how much memory Docker has free"
  free_mb=$((free_mb / 1024))
  [ "$free_mb" -ge "$DRILL_NEEDS_MB" ] || die_usage "refused: Docker has $free_mb MB of memory free and the drill needs $DRILL_NEEDS_MB. Stop containers you do not need, or give Docker Desktop more memory (Settings, Resources)"
fi

# ---- the key: one unexported shell variable --------------------------------------------------------------------------------
identity=""
case "$key_from" in
  keychain) identity="$(security find-generic-password -a "$USER" -s pp-backup-age-key -w 2>/dev/null)" || die_usage "the Keychain has no readable item pp-backup-age-key" ;;
  file)     [ -f "$identity_file" ] && [ "$(file_mode "$identity_file")" = 600 ] || die_usage "--identity-file must be a mode 600 file"
            identity="$(grep '^AGE-SECRET-KEY-' "$identity_file")" ;;
  stdin)    [ ! -t 0 ] || die_usage "--identity-stdin reads a pipe, not the keyboard"
            identity="$(grep '^AGE-SECRET-KEY-')" ;;
esac
[[ "$identity" =~ ^AGE-SECRET-KEY-[A-Z0-9-]+$ ]] || die_usage "that is not one age private key"
decrypt() { age -d -i <(printf '%s\n' "$identity") "$1" </dev/null; }

# The login of the drill's own MongoDB: made for this run, in unexported shell variables. Empty for a MongoDB given by PP_DRILL_MONGODB_URI.
unset drill_user drill_password
drill_user=""; drill_password=""
if [ "$own" -eq 1 ]; then
  drill_user=drill
  drill_password="$("$NODE_BIN" -e 'process.stdout.write(require("crypto").randomBytes(24).toString("hex"))')"
  [[ "$drill_password" =~ ^[0-9a-f]{48}$ ]] || die_usage "could not make a password for the drill's MongoDB"
fi

# The scratch connection is in the environment of these child processes only. Their output is always captured: a node whose standard output is a
# terminal hangs when that window is closed, and the clean-up would wait for it.
pp_there() {
  (
    unset PP_MONGODB_USERNAME PP_MONGODB_PASSWORD
    export PP_MONGODB_URI="$uri" PP_MONGODB_DB="$database"
    [ -z "$drill_password" ] || export PP_MONGODB_USERNAME="$drill_user" PP_MONGODB_PASSWORD="$drill_password"
    cd "$app_dir" && exec "$NODE_BIN" --import tsx apps/api/cli/pp.ts "$@"
  )
}

# ---- the end: every way out goes through finish ----------------------------------------------------------------------------
result=fail; summary="it stopped before the end"; scratch="not made"; restoring=0

# apart PROGRAM ARGS...: runs it in a process group of its own, so that a Ctrl-C in the terminal does not reach it (docker and node act on one even when
# this shell ignores it). For this shell it is an ordinary command: a trap waits until it is done, so no `docker run` is under way during the removal.
apart() { if command -v perl >/dev/null 2>&1; then perl -e 'setpgrp(0, 0); exec @ARGV; exit 127' "$@" </dev/null; else "$@" </dev/null; fi; }

# The MongoDB of this drill. Nothing of it reaches a disk: the data, the key file and /tmp are in memory (tmpfs), the rest of the container is read-only,
# there is no log and no swap. It is a replica set of one because `pp verify` reads in a snapshot transaction, which a standalone server refuses; its
# oplog dies with it. The limits, and being the first to go when memory runs out, protect the other containers (an unlimited one once got the dev
# database killed). `docker inspect` shows no password: that arrives on standard input, later.
# shellcheck disable=SC2016
START_MONGOD='umask 077; head -c 512 /dev/urandom | base64 -w 0 >/tmp/keyfile && exec mongod --replSet drill --keyFile /tmp/keyfile --bind_ip_all --wiredTigerCacheSizeGB 0.25 --oplogSize 64'
start_mongo() {
  apart docker run -d --rm --name "$container" --pull never --memory 1g --memory-swap 1g --oom-score-adj 1000 --log-driver none \
    --read-only --cap-drop ALL --security-opt no-new-privileges --user mongodb --env HOME=/tmp \
    --tmpfs /data/db:size=768m,mode=0700,uid=999,gid=999 --tmpfs /data/configdb:size=1m --tmpfs /tmp:size=64m \
    --publish 127.0.0.1::27017 "$DRILL_IMAGE" sh -c "$START_MONGOD" >/dev/null
}
# Makes the replica set and its one user; the first line of standard input is the password. $1 is the user.
# shellcheck disable=SC2016
SET_UP='IFS= read -r DRILL_PASSWORD || exit 1; export DRILL_PASSWORD DRILL_USER="$1"; n=0
until mongosh --quiet --eval "db.hello().ok" >/dev/null 2>&1; do n=$((n + 1)); [ "$n" -lt 60 ] || exit 1; sleep 0.5; done
exec timeout 60 mongosh --quiet --eval "rs.initiate({ _id: \"drill\", members: [{ _id: 0, host: \"127.0.0.1:27017\" }] });
while (!db.hello().isWritablePrimary) sleep(100);
db.getSiblingDB(\"admin\").createUser({ user: process.env.DRILL_USER, pwd: process.env.DRILL_PASSWORD, roles: [\"root\"] })"'

# shellcheck disable=SC2329,SC2317
destroy_mongo() { # up to 10 attempts; only a docker that answers "no such container" proves that it is gone
  local attempt left
  for attempt in 1 2 3 4 5 6 7 8 9 10; do
    [ "$attempt" -eq 1 ] || sleep 1
    apart docker rm -f -v "$container" >/dev/null 2>&1
    left="$(docker ps -a --filter "name=^$container\$" --format '{{.Names}}' 2>/dev/null)" && [ -z "$left" ] && return 0
  done
  return 1
}

# An interrupted `docker exec` can leave its mongorestore running in the container, which would make the database again after the drop. This ends every
# process there that has the scratch name in its arguments; the name is sent on standard input so that this shell is not one of them.
# shellcheck disable=SC2016
STOP_RESTORE='IFS= read -r name || exit 1; n=0
while [ "$n" -lt 20 ]; do
  found=0; signal=TERM; [ "$n" -lt 10 ] || signal=KILL
  for p in /proc/[0-9]*; do
    case "$(tr "\0" " " <"$p/cmdline" 2>/dev/null)" in *"$name"*) found=1; kill -"$signal" "${p#/proc/}" 2>/dev/null ;; esac
  done
  [ "$found" -eq 1 ] || exit 0
  n=$((n + 1)); sleep 0.5
done; exit 1'

# shellcheck disable=SC2329,SC2317
drop_scratch() { # up to 5 attempts; --check fails while anything is left in the database, so it proves the drop
  local attempt
  if [ "$restoring" -eq 1 ]; then printf '%s\n' "$database" | docker exec -i "$container" sh -c "$STOP_RESTORE" pp-drill >/dev/null 2>&1; fi
  for attempt in 1 2 3 4 5; do
    [ "$attempt" -eq 1 ] || sleep 1
    if pp_there backup:scratch --drop >/dev/null 2>&1 && pp_there backup:scratch --check >/dev/null 2>&1; then return 0; fi
  done
  return 1
}

# shellcheck disable=SC2329,SC2317
finish() {
  trap - EXIT
  trap '' HUP INT TERM QUIT PIPE # a second Ctrl-C must not stop the drop
  local where=server by_hand="" kept_in="$database"
  if [ "$scratch" = made ] && [ "$own" -eq 1 ]; then
    if destroy_mongo; then scratch=destroyed
    else
      kept_in="$container"; by_hand="docker rm -f -v $container"
      scratch="NOT DESTROYED: $by_hand"
      [ "$result" = fail ] || summary="the drill's MongoDB was not destroyed"
      result=fail
    fi
  elif [ "$scratch" = made ]; then
    if drop_scratch; then scratch=dropped
    else
      by_hand="docker exec $container mongosh --quiet --eval 'db.getSiblingDB(\"$database\").dropDatabase()'"
      scratch="NOT DROPPED: $by_hand"
      [ "$result" = fail ] || summary="the scratch database was not dropped"
      result=fail
    fi
  fi
  [ "$on_mac" -eq 0 ] || where=mac
  [ "$recovery" -eq 0 ] || where="$where, recovery"
  if ! { mkdir -p "$dir/status" && apart "$NODE_BIN" "$BACKUP_HOME/backup-lib.mjs" drill-record "$dir" "$name" "$result" "$((($(date +%s) - started + 59) / 60))" "$where" "$summary" "$scratch" >/dev/null 2>&1; }; then
    echo "FAIL    restore-drill: the result could not be recorded in $dir/status/drills.jsonl" >&2; result=fail
  fi
  if [ "$result" = pass ] && [ "$recovery" -eq 1 ]; then echo "PASS    restore-drill: $name is restored into $database, which was kept"
  elif [ "$result" = pass ] && [ "$own" -eq 1 ]; then echo "PASS    restore-drill: $name restores and passes; the drill's MongoDB is destroyed with its data"
  elif [ "$result" = pass ]; then echo "PASS    restore-drill: $name restores and passes; the scratch database is dropped"
  elif [ "$own" -eq 1 ]; then echo "FAIL    restore-drill: $summary (the drill's MongoDB: ${scratch%%:*})" >&2
  else echo "FAIL    restore-drill: $summary (scratch database: ${scratch%%:*})" >&2; fi
  if [ -n "$by_hand" ]; then
    printf '\n******** DECRYPTED DATA MAY STILL BE IN %s ********\nRemove it now:  %s\n' "$kept_in" "$by_hand" >&2
  fi
  [ "$result" = pass ] || exit 1
  exit 0
}
fail_drill() { summary="$1"; exit 1; }
trap finish EXIT
trap 'result=fail; summary="interrupted"; exit 1' HUP INT TERM QUIT PIPE

echo "restore-drill: $name (database $source_db, schema version $(blib field "$manifest" schemaVersion), source ${source_kind:-unknown}) into $database$([ "$own" -eq 0 ] || echo " in $container")"
if [ "$recovery" -eq 1 ]; then scratch="none: a recovery, $database is kept"
else
  scratch=made # before anything is made: an interruption from here on is cleaned up
  if [ "$own" -eq 1 ]; then
    start_mongo || fail_drill "the drill's MongoDB could not be started"
    printf '%s\n' "$drill_password" | docker exec -i "$container" sh -c "$SET_UP" pp-drill "$drill_user" >/dev/null 2>&1 || fail_drill "the drill's MongoDB did not get ready"
    published="$(docker port "$container" 27017/tcp 2>/dev/null)" || fail_drill "the drill's MongoDB publishes no port"
    # a direct connection: the driver must not follow the name in the replica set, which on this machine is the port of the dev MongoDB
    uri="mongodb://127.0.0.1:${published##*:}/?directConnection=true"
    problem="$(PP_MONGODB_URI="$uri" blib local-target "$published" 2>&1)" || fail_drill "${problem#backup-lib: }"
  fi
  scratch_log="$(pp_there backup:scratch --check 2>&1)" || { [ "$own" -eq 1 ] || scratch="not made"; fail_drill "the scratch database could not be made (is MongoDB up, and does its user have the rights?): ${scratch_log#pp: }"; }
fi

# ---- restore ---------------------------------------------------------------------------------------------------------------
# The messages of the tools can quote a document, so they stay in variables. The last line of the output holds the two exit statuses.
restore=(--archive --gzip --nsInclude "$source_db.*" --nsFrom "$source_db.*" --nsTo "$database.*")
[ "$recovery" -eq 0 ] || restore+=(--drop)
restoring=1
restore_log="$(
  exec 3>&1
  { PP_MONGODB_URI="$uri" PP_MONGODB_USERNAME="$drill_user" PP_MONGODB_PASSWORD="$drill_password" blib mongo-config && decrypt "$dir/$name.archive.gz.age"; } 2>&3 \
    | mongo_tool "$container" mongorestore "${restore[@]}" 2>&1
  printf '\n%s\n' "${PIPESTATUS[*]}"
)"
statuses="$(printf '%s\n' "$restore_log" | tail -n 1)"
restore_log="$(printf '%s\n' "$restore_log" | sed '$d')"
decrypted="${statuses%% *}"; restored="${statuses##* }"
failed_docs="$(printf '%s\n' "$restore_log" | sed -nE 's/.* ([0-9]+) document\(s\) failed to restore.*/\1/p' | tail -n 1)"
if [ "$decrypted" != 0 ] || [ "$restored" != 0 ] || [ -z "$failed_docs" ]; then
  printf '%s\n' "$restore_log" | tail -n 5 | scrub >&2
  case "$decrypted" in 0|141) ;; *) fail_drill "the backup could not be decrypted" ;; esac # 141: mongorestore stopped first and broke the pipe
  [ "$restored" = 0 ] || fail_drill "mongorestore failed (exit $restored)"
  fail_drill "mongorestore did not say how many documents it restored"
fi
restoring=0

# ---- OPS-331 ---------------------------------------------------------------------------------------------------------------
checks=(--manifest "$manifest" --restore-exit "$restored" --restore-failed "$failed_docs" --started-at "$started")
if [ -f "$dir/$name.json.age" ]; then verify_log="$(pp_there verify "${checks[@]}" --export <(decrypt "$dir/$name.json.age") 2>&1)"; verified=$?
else verify_log="$(pp_there verify "${checks[@]}" 2>&1)"; verified=$?; fi
printf '%s\n' "$verify_log"
verdict="$(printf '%s\n' "$verify_log" | tail -n 1)"
expected="$("$NODE_BIN" -e 'const n = require("fs").readdirSync(process.argv[1]).map((f) => /^(\d{4})-.*\.ts$/.exec(f)?.[1]).filter(Boolean).sort().pop(); process.stdout.write(String(Number(n)))' "$app_dir/apps/api/migrations")"
if [ "$expected" != "$(blib field "$manifest" schemaVersion)" ]; then
  echo "NOTE    this checkout is at schema version $expected and the backup is not: item 4 compares with this checkout, so use the release the backup came from, with these scripts (deploy/README.md, \"The drill\", step 1)"
fi
# item 8 needs the live database, which a drill never reaches, and golden parity the seeded fixture; every other item must have run
unrun="$(printf '%s\n' "$verify_log" | grep '^NOT RUN' | grep -vE '^NOT RUN \((8\) counts|6\) golden)' || true)"
[ "$verified" -eq 0 ] || fail_drill "$verdict"
[ -z "$unrun" ] || fail_drill "a required item did not run: $(printf '%s\n' "$unrun" | head -n 1)"
result=pass; summary="$verdict"
exit 0
