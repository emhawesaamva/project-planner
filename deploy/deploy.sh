#!/usr/bin/env bash
# R1-DEPLOY: build locally, ship to the VPS beside the release that runs, install, migrate, switch, reload under pm2, wait for /readyz.
# The release that runs is not touched before the new one is installed, and is kept in app.previous/. What each failure leaves, what is safe
# after a migration, and the way back: the head of deploy/scripts/release.sh, which does the part on the server (OWN-D167).
# Usage: DEPLOY_HOST=<ssh host> DEPLOY_USER=<login name> ./deploy/deploy.sh      (DEPLOY_DIR, NODE_VERSION optional)
# Optional post-deploy checks, OFF unless asked: DEPLOY_VERIFY_URL=https://pm.example.org ./deploy/deploy.sh
#   runs `pp verify`, deploy/scripts/smoke.sh and deploy/scripts/verify-prod.sh ON THE SERVER after the reload (read-only; see
#   deploy/README.md). They never run by default. The URL is the public https origin; the token comes from the server's env file.
# Secrets live only in $DEPLOY_DIR/../.env on the server (never in this repo); this script never reads or prints them.
set -euo pipefail

DEPLOY_HOST="${DEPLOY_HOST:?set DEPLOY_HOST to the ssh host name of the server}"
DEPLOY_USER="${DEPLOY_USER:?set DEPLOY_USER to the login name on the server}"
DEPLOY_DIR="${DEPLOY_DIR:-apps/pm}"          # relative to the remote home; holds .env, ecosystem.config.cjs and app/
NODE_VERSION="${NODE_VERSION:-24.18.1}"
TARGET="${DEPLOY_USER}@${DEPLOY_HOST}"

VERIFY_URL="${DEPLOY_VERIFY_URL:-}"
if [ -n "$VERIFY_URL" ] && [[ ! "$VERIFY_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]]; then
  echo "deploy: DEPLOY_VERIFY_URL must be an https origin such as https://pm.example.org" >&2
  exit 2
fi

cd "$(dirname "$0")/.."

# the arguments travel through the server's shell: only plain ones
for word in "$DEPLOY_DIR" "$NODE_VERSION"; do
  if [[ ! "$word" =~ ^[A-Za-z0-9._][A-Za-z0-9._/-]*$ ]]; then echo "deploy: DEPLOY_DIR and NODE_VERSION must be plain" >&2; exit 2; fi
done
on_server() { ssh "$TARGET" bash -s -- "$1" "$DEPLOY_DIR" "$NODE_VERSION" <deploy/scripts/release.sh; }

if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); else
  PNPM=(npx -y "$(node -p "require('./package.json').packageManager")")
fi

echo "deploy: build"
"${PNPM[@]}" build

# The commit the tree was built from, for Settings, System (apps/api/src/config/build.ts reads `.build` at the top of the tree; the copy on
# the server has no .git). `-dirty` when anything differs from that commit, untracked files included: rsync would ship them. Without git
# nothing is written, `--delete` removes the server's old file and the page says "dev". Not left behind here: a checkout is no build.
BUILD_FILE="$PWD/.build"
trap 'rm -f "$BUILD_FILE"' EXIT
rm -f "$BUILD_FILE"
if BUILD_COMMIT="$(git rev-parse --short=7 HEAD 2>/dev/null)"; then
  [ -z "$(git status --porcelain 2>/dev/null)" ] || BUILD_COMMIT="$BUILD_COMMIT-dirty"
  printf '%s\n' "$BUILD_COMMIT" >"$BUILD_FILE"
  echo "deploy: commit $BUILD_COMMIT"
fi

echo "deploy: rsync"
on_server prepare   # app.next/, beside the release that runs
rsync -az --delete \
  --exclude node_modules --exclude '.env*' --exclude .git --exclude test-results \
  --exclude .mcp-smoke-home --exclude progress --exclude fixtures --exclude 'pnpm-lock 2.yaml' \
  ./ "${TARGET}:${DEPLOY_DIR}/app.next/"

echo "deploy: install, migrate, switch, reload, wait"
status=0
on_server activate || status=$?
if [ "$status" -ne 0 ]; then
  echo "deploy: FAILED; the lines above say which release runs now and what to do" >&2
  exit "$status"
fi

if [ -z "$VERIFY_URL" ]; then
  echo "deploy: post-deploy checks not run (set DEPLOY_VERIFY_URL=<https origin> to run pp verify, smoke.sh and verify-prod.sh)"
  echo "deploy: done"
  exit 0
fi

echo "deploy: post-deploy checks (read-only) against $VERIFY_URL"
status=0
ssh "$TARGET" bash -s -- "$DEPLOY_DIR" "$NODE_VERSION" "${VERIFY_URL%/}" "${BUILD_COMMIT:-}" <<'REMOTE' || status=$?
set -uo pipefail
DIR="$1"; NODE_VERSION="$2"; URL="$3"; BUILD="${4:-}"
source "$HOME/.nvm/nvm.sh"
nvm use "$NODE_VERSION" >/dev/null
cd "$HOME/$DIR/app" || exit 1
failed=0
echo "--- pp verify"
node --env-file="$HOME/$DIR/.env" --import tsx apps/api/cli/pp.ts verify || failed=1
echo "--- smoke.sh"
bash deploy/scripts/smoke.sh --base-url "$URL" --env-file "$HOME/$DIR/.env" --expected-build "$BUILD" || failed=1
echo "--- verify-prod.sh"
bash deploy/scripts/verify-prod.sh --base-url "$URL" --env-file "$HOME/$DIR/.env" || failed=1
exit "$failed"
REMOTE
if [ "$status" -ne 0 ]; then
  echo "deploy: the release is deployed, but a post-deploy check FAILED (see above); to go back: bash ~/$DEPLOY_DIR/app/deploy/scripts/release.sh back (on the server)" >&2
  exit 1
fi
echo "deploy: done"
