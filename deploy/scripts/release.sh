#!/usr/bin/env bash
# release.sh (R1-DEPLOY, OWN-D167): puts a release in the place of the one that runs. deploy.sh runs `prepare` and `activate` on the
# server; `back` is for a person, on the server:  bash ~/apps/pm/app/deploy/scripts/release.sh back
# It says at its end which command goes forward again. That is the same one, unless the release put back is from before this script (after the
# first deploy with it): then the script is only in the other folder:  bash ~/apps/pm/app.previous/deploy/scripts/release.sh back
#
# Usage:  release.sh prepare|activate|back [<dir>] [<node version>] [--database-restored]
#   <dir>            the installation, relative to the home directory (apps/pm); holds .env, ecosystem.config.cjs and app/
# In <dir>:  app/           the release that runs. Always a real folder with this name: cron, pm2 and the checks use the path.
#            app.next/      the release being made ready; nothing reads it
#            app.previous/  the release before this one, complete with its packages
#            app.failed/    a release that did not come up and was taken out again, to look at; the next deploy removes it
# A release that never came up (no file .came-up in it) is not worth going back to: the next deploy makes it app.failed/, and app.previous/ stays.
#
#   prepare    makes app.next/ from a copy of app/ without its packages. deploy.sh then syncs the new files over it.
#   activate   1 installs the packages in app.next/ (pnpm links what its store has, so unchanged packages cost nothing)
#              2 applies the migrations with the new code, while the old release still serves
#              3 renames app/ to app.previous/ and app.next/ to app/, reloads pm2 and waits for /readyz
#   back       exchanges app/ and app.previous/, reloads and waits
#
# What a failure leaves:
#   in prepare, the sync, or 1     the old release runs and its folder was not touched. Deploy again.
#   in 2                           the old release runs, its folder not touched. What a failed migration did to the data is rolled back, but its
#                                  validators and indexes may already be the new ones, and a migration before it in the same run may be
#                                  applied: the old release can then refuse writes. Correct the cause and deploy again soon. See below.
#   in 3, no new migration         the old release is put back and reloaded by itself (exit 1)
#                                  (not when /readyz of that one was not 200 at the start either: exit 3, and a person decides)
#   in 3, with a new migration     the new release stays in place (exit 3): the old one is not put back by itself. See below.
# A database that is ahead of the code: a release answers /readyz only at exactly its own schema version. The old release goes on serving
# with a newer database, with /readyz at 503, and that is safe only when the migration added something the old code does not touch. When it
# removed or rewrote something, the old code can fail or refuse writes. So after a migration the safe way is forward: correct the cause
# and deploy again (a migration that is applied is not run twice). The way back is to restore the backup made before the deploy and
# then run `back --database-restored`.
# Exit status: 0 done; 1 failed, and the release from before runs; 2 refused, nothing changed; 3 failed, and a person must act (it says how).
set -uo pipefail

say() { printf 'release: %s\n' "$*"; }
stop() { local status="$1"; shift; printf 'release: %s\n' "$*" >&2; exit "$status"; }

# An exchange that was cut off between its two renames left no app/: the release from before takes its place again.
recover() { if [ ! -e app ] && [ -d app.previous ]; then say "app/ is missing (an exchange was cut off): app.previous/ takes its place"; mv app.previous app; fi; }

migrations_of() { (cd "$1/apps/api/migrations" 2>/dev/null && ls) | grep -E '^[0-9]{4}-.*\.ts$'; }

use_node() {
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh" && nvm use "$NODE_VERSION" >/dev/null || stop 2 "node $NODE_VERSION is not there"
}

# read_origin FOLDER: loads that release's lib.sh and the public origin of the env file, through which /readyz is asked (on loopback
# the API answers 403 host_not_allowed in production)
read_origin() {
  # shellcheck source=lib.sh
  . "$1/deploy/scripts/lib.sh" || stop 2 "$1/deploy/scripts/lib.sh is missing"
  validate_base_url "$(env_file_value "$BASE/.env" PP_PUBLIC_BASE_URL)"
  check_curl
  local mask; mask="$(umask)"
  make_tmp
  umask "$mask"   # its own is for its temporary files, not for the packages and pm2
}

# reload_and_wait: 0 when the release in app/ runs and is ready
reload_and_wait() {
  { pm2 reload pm-api --update-env || pm2 start ecosystem.config.cjs; } </dev/null || { say "pm2 could not start the release"; return 1; }
  wait_ready "${PP_READY_SECONDS:-60}" || { say "/readyz did not answer 200 in time (last answer: $HTTP_CODE)"; return 1; }
  : >app/.came-up
  pm2 save </dev/null || say "pm2 save failed: after a reboot pm2 starts what it last saved"
}

prepare() {
  recover
  rm -rf app.next app.failed && mkdir app.next || stop 1 "app.next/ could not be made; the release that runs was not touched"
  [ -d app ] || return 0
  tar -C app --exclude=node_modules --exclude=.came-up -cf - . | tar -C app.next -xf - || stop 1 "app/ could not be copied to app.next/; the release that runs was not touched"
}

activate() {
  [ -f app.next/package.json ] || stop 2 "there is no release in app.next/"
  recover
  use_node
  read_origin "$BASE/app.next"
  # asked before anything changes: when even the release that runs is not answered, a silent new one proves nothing and is not taken out again
  local was_ready=0
  request GET /readyz anon
  if [ "$HTTP_CODE" = 200 ]; then was_ready=1; elif [ -d app ]; then say "NOTE: /readyz of the release that runs answers $HTTP_CODE now"; fi
  say "install"
  (cd app.next && pnpm install --frozen-lockfile) </dev/null || stop 1 "the install FAILED; the release that runs was not touched"
  local new_migrations=0
  [ ! -d app ] || [ "$(migrations_of app)" = "$(migrations_of app.next)" ] || new_migrations=1
  say "migrate"
  (cd app.next && node --env-file="$BASE/.env" --import tsx tools/migrate.ts) </dev/null \
    || stop 1 "a migration FAILED; the release that runs was not touched. The change of data was rolled back, but validators and indexes may already be the new ones, and a migration named above as applied stays applied, so that release may refuse writes: correct the cause and deploy again soon (see the head of release.sh)"

  say "switch"
  trap '' HUP PIPE   # a lost connection does not stop it half way
  local kept=app.previous
  if [ "$was_ready" -eq 0 ] && [ ! -e app/.came-up ] && [ -d app.previous ]; then kept=app.failed; say "the release in app/ never came up: it becomes app.failed/, and app.previous/ stays the one to go back to"; fi
  rm -rf app.older app.failed
  [ "$kept" = app.failed ] || [ ! -d app.previous ] || mv app.previous app.older || stop 1 "app.previous/ could not be moved; the release that runs was not touched"
  if [ -d app ] && ! mv app "$kept"; then
    [ ! -d app.older ] || mv app.older app.previous
    stop 1 "app/ could not be moved; the release that runs was not touched"
  fi
  if ! mv app.next app; then
    [ ! -d "$kept" ] || mv "$kept" app || stop 3 "app/ is missing: rename $kept/ to app/ in $BASE"
    [ ! -d app.older ] || mv app.older app.previous
    stop 1 "app.next/ could not be moved; the release that runs is in its place again and was not restarted"
  fi
  rm -rf app.older
  if reload_and_wait; then say "the new release runs; the one to go back to is app.previous/"; return 0; fi

  [ -d app.previous ] || stop 3 "the first release did not come up, and there is none before it: look at it (pm2 logs pm-api)"
  if [ "$new_migrations" -eq 1 ]; then
    stop 3 "the new release did not come up, and it brought a migration the one before it does not know. NOTHING was put back. Look at it (pm2 logs pm-api), correct the cause and deploy again; the way back needs the backup from before the deploy (see the head of release.sh)"
  fi
  [ "$was_ready" -eq 1 ] || stop 3 "the new release does not answer, but neither did the one before it. NOTHING was put back. Look at it (pm2 logs pm-api); to exchange them: release.sh back"
  say "the new release did not come up: the one before it is put back"
  mv app app.failed && mv app.previous app || stop 3 "it could not be put back: in $BASE rename app.previous/ to app/, then pm2 reload pm-api"
  reload_and_wait || stop 3 "the release from before is in its place again but does not answer either: look at it (pm2 logs pm-api). The failed one is in app.failed/"
  stop 1 "the new release did not come up; the one before it runs again. The failed one is in app.failed/"
}

# again: how to exchange the two releases once more: the command, from the folder that has this script
again() {
  local folder=app
  if [ "$(migrations_of app)" != "$(migrations_of app.previous)" ]; then printf 'deploy it (its migrations must run on the database that was restored)'; return; fi
  [ -f app/deploy/scripts/release.sh ] || folder=app.previous
  printf 'bash ~/%s/%s/deploy/scripts/release.sh back%s' "$DIR" "$folder" "$ARGUMENTS"
}

back() {
  recover
  [ -d app.previous ] || stop 2 "there is no app.previous/ to go back to"
  if [ "$DATABASE_RESTORED" -eq 0 ] && [ "$(migrations_of app)" != "$(migrations_of app.previous)" ]; then
    stop 2 "the two releases have different migrations, so the one before does not fit the database as it is. Restore the backup made before the deploy, then add --database-restored"
  fi
  use_node
  read_origin "$BASE/app"
  trap '' HUP PIPE
  rm -rf app.next
  mv app app.next && mv app.previous app && mv app.next app.previous || stop 3 "the folders could not be exchanged: look in $BASE"
  reload_and_wait || stop 3 "the previous release is in place but does not answer: look at it (pm2 logs pm-api). To exchange the two once more: $(again)"
  say "the previous release runs; the one it replaced is in app.previous/. To go forward again: $(again)"
}

main() {
  local command="${1:-}" words=()
  [ $# -eq 0 ] || shift
  DATABASE_RESTORED=0
  while [ $# -gt 0 ]; do
    if [ "$1" = --database-restored ]; then DATABASE_RESTORED=1; else words+=("$1"); fi
    shift
  done
  DIR="${words[0]:-apps/pm}"
  BASE="$HOME/$DIR"
  ARGUMENTS="${words[*]:+ ${words[*]}}"
  NODE_VERSION="${words[1]:-24.18.1}"
  case "$command" in prepare|activate|back) ;; *) stop 2 "usage: release.sh prepare|activate|back [<dir>] [<node version>] [--database-restored]" ;; esac
  cd "$BASE" || stop 2 "there is no $BASE"
  "$command"
  exit 0
}
# On one line at the end: bash has read all of the file before anything runs, whether it comes over ssh on standard input or from a folder that is renamed.
main "$@"
