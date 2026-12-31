# shellcheck shell=bash
# Shared helpers of smoke.sh, verify-prod.sh, harden-mongo.sh and the wait of deploy.sh (R1-DEPLOY, OWN-D3: nginx + pm2 + a Mongo container). Sourced, never run.
#
# Token handling (OPS-700 (5)): the API token is read from an env FILE, never from an argument and never from the process
# environment of the caller. It is looked up with grep and sed (the file is never `source`d, so nothing in it runs and its other
# secrets stay out of this shell), kept in an unexported shell variable, and handed to curl on STANDARD INPUT as a header file:
#     printf 'Authorization: Bearer %s\n' "$TOKEN" | curl -H @- ...
# `printf` is a shell builtin, so the token is in no process's argument list (`ps`), and `-H @-` (curl 7.55 or later) means it is
# in no file on disk either. Nothing here echoes it, traces it or writes it to a log; `set -x` is switched off while it is used.
# Response bodies and headers go to a 0700 temporary directory that is removed on exit.

set -o pipefail

LIB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The image of MongoDB, tag AND digest (SEC-510, SEC-511): the one place where the scripts keep it. verify-prod.sh compares the container of
# production with it and restore-drill.sh runs it. compose.dev.yaml cannot read this file and says it again; a test keeps the two equal. An
# upgrade of the database changes it here first. The digest is that of the multi-platform index, which is what a pull records.
# shellcheck disable=SC2034
MONGO_IMAGE='mongo:7.0.48@sha256:41e8195b2791692695e1dc9bd21cd51d0a3af05fff8ace9304a5c1acf94f1ae1'

PASS_COUNT=0
FAIL_COUNT=0
WARN_COUNT=0
NA_COUNT=0
NOTRUN_COUNT=0

die_usage() { printf '%s\n' "$*" >&2; exit 2; }

# ---- the report ------------------------------------------------------------------------------------------------------------
# PASS and FAIL count toward the exit code (FAIL makes it 1). WARN, N/A and NOT RUN never fail the run.
pass()   { PASS_COUNT=$((PASS_COUNT + 1));     printf 'PASS    %s\n' "$*"; }
fail()   { FAIL_COUNT=$((FAIL_COUNT + 1));     printf 'FAIL    %s\n' "$*"; }
warn()   { WARN_COUNT=$((WARN_COUNT + 1));     printf 'WARN    %s\n' "$*"; }
na()     { NA_COUNT=$((NA_COUNT + 1));         printf 'N/A     %s\n' "$*"; }
notrun() { NOTRUN_COUNT=$((NOTRUN_COUNT + 1)); printf 'NOT RUN %s\n' "$*"; }

# summary NAME: prints the totals and returns the exit status (0 unless a check failed).
summary() {
  printf '%s: %s (%d passed, %d failed, %d warnings, %d not applicable, %d not run)\n' \
    "$1" "$([ "$FAIL_COUNT" -eq 0 ] && echo PASS || echo FAIL)" "$PASS_COUNT" "$FAIL_COUNT" "$WARN_COUNT" "$NA_COUNT" "$NOTRUN_COUNT"
  [ "$FAIL_COUNT" -eq 0 ]
}

# ---- temporary files -------------------------------------------------------------------------------------------------------
TMP_DIR=""
make_tmp() {
  umask 077
  TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pp-check.XXXXXX")" || die_usage "cannot create a temporary directory"
  trap 'rm -rf "$TMP_DIR"' EXIT
}

# ---- configuration -----------------------------------------------------------------------------------------------------------

# validate_base_url URL: sets BASE_URL (no trailing slash), BASE_SCHEME, BASE_HOSTNAME and BASE_PORT. An origin only (no path, no
# credentials). Plain http is accepted for loopback only, so the token is never sent in clear over a network.
validate_base_url() {
  local url="${1%/}"
  [ -n "$url" ] || die_usage "the base URL is required (--base-url <url> or PP_BASE_URL), for example https://pm.example.org"
  if [[ ! "$url" =~ ^(https?)://([A-Za-z0-9.-]+)(:([0-9]{1,5}))?$ ]]; then
    die_usage "the base URL must be an origin such as https://pm.example.org (no path, user or query)"
  fi
  BASE_SCHEME="${BASH_REMATCH[1]}"
  BASE_HOSTNAME="${BASH_REMATCH[2]}"
  BASE_PORT="${BASH_REMATCH[4]:-}"
  BASE_URL="$url"
  if [ "$BASE_SCHEME" = http ] && [ "$BASE_HOSTNAME" != 127.0.0.1 ] && [ "$BASE_HOSTNAME" != localhost ]; then
    die_usage "plain http is allowed for 127.0.0.1 and localhost only; use https for any other host"
  fi
}

# env_file_value FILE NAME: the value of NAME= in FILE (the last such line), without quotes or a carriage return. Prints nothing
# when absent. The file is read, never sourced.
env_file_value() {
  local line
  line="$(grep -E "^(export[[:space:]]+)?$2=" "$1" | tail -n 1)" || true
  [ -n "$line" ] || return 0
  line="${line#*=}"
  line="${line%$'\r'}"
  case "$line" in
    \"*\") line="${line#\"}"; line="${line%\"}" ;;
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
  esac
  printf '%s' "$line"
}

# file_mode PATH: the octal permission bits (GNU stat on the server, BSD stat on a Mac).
file_mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1" 2>/dev/null; }
# file_owner PATH: the numeric owner id.
file_owner() { stat -c '%u' "$1" 2>/dev/null || stat -f '%u' "$1" 2>/dev/null; }

# default_env_file: ~/apps/pm/.env, the place OWN-D3 keeps the environment file.
default_env_file() { printf '%s/apps/pm/.env' "$HOME"; }

TOKEN=""   # deliberately never exported
TOKEN_ERROR=""
# try_load_token ENV_FILE: reads PP_API_TOKEN into TOKEN and returns 0, or returns 1 with the reason in TOKEN_ERROR. Refuses a file
# that is missing, not a regular file, or readable by group or others (a token file must be 0600), and a value that is not of the
# shape pp_ plus 32 or more URL-safe characters (which also rules out a newline or a space reaching the header). Never prints the value.
try_load_token() {
  local file="$1" mode
  TOKEN=""
  TOKEN_ERROR=""
  if [ ! -f "$file" ] || [ ! -r "$file" ]; then TOKEN_ERROR="the env file is missing or unreadable: $file"; return 1; fi
  mode="$(file_mode "$file")"
  if [ -z "$mode" ] || [ $((8#$mode & 8#077)) -ne 0 ]; then TOKEN_ERROR="the env file must not be readable by group or others (mode $mode, expected 600): $file"; return 1; fi
  TOKEN="$(env_file_value "$file" PP_API_TOKEN)"
  if [ -z "$TOKEN" ]; then TOKEN_ERROR="PP_API_TOKEN is not set in $file"; return 1; fi
  if [[ ! "$TOKEN" =~ ^pp_[A-Za-z0-9_-]{32,}$ ]]; then
    TOKEN=""
    TOKEN_ERROR="PP_API_TOKEN in $file is not of the form pp_ followed by 32 or more URL-safe characters"
    return 1
  fi
}
# load_token ENV_FILE: as try_load_token, but a failure ends the script with exit status 2.
load_token() { try_load_token "$1" || die_usage "$TOKEN_ERROR"; }

# ---- node (JSON) -------------------------------------------------------------------------------------------------------------
NODE_BIN=""
# find_node: node on PATH, else the per-user nvm install the deployment uses (deploy.sh).
find_node() {
  if command -v node >/dev/null 2>&1; then NODE_BIN="$(command -v node)"; return 0; fi
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 && nvm use "${NODE_VERSION:-24.24.0}" >/dev/null 2>&1 && NODE_BIN="$(command -v node)"
  fi
  [ -n "$NODE_BIN" ] || die_usage "node is needed to read JSON and was not found (PATH or ~/.nvm)"
}

# json_eval EXPR FILE: evaluates a JavaScript expression over the parsed JSON document `j` in FILE and prints the result. An event
# stream body (data: lines) is accepted too. EXPR comes from the scripts, never from the network.
json_eval() {
  "$NODE_BIN" -e '
    const text = require("fs").readFileSync(process.argv[2], "utf8");
    const raw = /^\s*[\[{]/.test(text) ? text : (text.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).pop() ?? "");
    const j = JSON.parse(raw);
    const out = eval(process.argv[1]);
    process.stdout.write(typeof out === "string" ? out : JSON.stringify(out));
  ' "$1" "$2" 2>/dev/null
}

# ---- HTTP --------------------------------------------------------------------------------------------------------------------
HTTP_CODE=""
HDR_FILE=""
BODY_FILE=""
REQ_N=0

check_curl() {
  command -v curl >/dev/null 2>&1 || die_usage "curl is required"
  local version
  version="$(curl --version | head -n 1 | sed -E 's/^curl ([0-9]+)\.([0-9]+).*/\1 \2/')"
  # shellcheck disable=SC2086
  set -- $version
  if [ "${1:-0}" -lt 7 ] || { [ "${1:-0}" -eq 7 ] && [ "${2:-0}" -lt 55 ]; }; then
    die_usage "curl 7.55 or later is required (the token is passed with -H @-)"
  fi
}

# request METHOD PATH [auth|anon] [JSON_BODY]
# Sets HTTP_CODE, HDR_FILE and BODY_FILE. Never follows redirects. `auth` sends the token on stdin (see the header of this file).
# A transport failure sets HTTP_CODE to 000. Only GET is used, except `tools/list` over POST /mcp, which reads and changes nothing.
request() {
  local method="$1" path="$2" mode="${3:-anon}" body="${4:-}"
  REQ_N=$((REQ_N + 1))
  HDR_FILE="$TMP_DIR/h$REQ_N"
  BODY_FILE="$TMP_DIR/b$REQ_N"
  # REQ_ORIGIN overrides the target for one call (verify-prod.sh asks the plain-http port for its redirect); it never carries the token
  local origin="${REQ_ORIGIN:-$BASE_URL}" proto='=https'
  case "$origin" in http://*) proto='=http' ;; esac
  [ "$mode" = auth ] && [ "$proto" = '=http' ] && [ "$BASE_SCHEME" != http ] && die_usage "internal error: the token must not be sent over plain http"
  local args=(--silent --show-error --max-time 20 --connect-timeout 5 --proto "$proto" --request "$method"
              --dump-header "$HDR_FILE" --output "$BODY_FILE" --write-out '%{http_code}')
  if [ -n "$body" ]; then
    args+=(--header 'content-type: application/json' --header 'accept: application/json, text/event-stream' --data-binary "$body")
  fi
  local code
  case "$-" in *x*) set +x ;; esac
  if [ "$mode" = auth ]; then
    code="$(printf 'Authorization: Bearer %s\n' "$TOKEN" | curl "${args[@]}" --header @- "${origin}${path}" 2>/dev/null)" || code="000"
  else
    code="$(curl "${args[@]}" "${origin}${path}" </dev/null 2>/dev/null)" || code="000"
  fi
  HTTP_CODE="${code:-000}"
  : >>"$HDR_FILE"; : >>"$BODY_FILE"
}

# wait_ready SECONDS: asks GET /readyz through BASE_URL every 2 s until it answers 200 (returns 0) or SECONDS have passed (returns 1, the last
# answer in HTTP_CODE). By the public name, never by 127.0.0.1: in production the API answers a loopback Host header with 403
# host_not_allowed (SEC-342), so a wait on loopback never ends well.
wait_ready() {
  local until=$((SECONDS + $1))
  while :; do
    request GET /readyz anon
    [ "$HTTP_CODE" = 200 ] && return 0
    [ "$SECONDS" -lt "$until" ] || return 1
    sleep 2
  done
}

# header_value NAME: the value of a response header of the last request (case-insensitive), first occurrence, trimmed.
header_value() {
  grep -i "^$1:" "$HDR_FILE" | head -n 1 | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]+$//' || true
}
# header_count NAME: how many times the header occurs in the last response.
header_count() { grep -ic "^$1:" "$HDR_FILE" || true; }

# The SEC-340 headers the application sets on every response (apps/api/src/http/hooks.ts SECURITY_HEADERS). A unit test keeps this
# list equal to that table. HSTS is not here: nginx adds it (OWN-D3), see verify-prod.sh.
SEC340_HEADERS=(content-security-policy x-content-type-options referrer-policy x-frame-options permissions-policy cross-origin-opener-policy cross-origin-resource-policy)

# missing_sec340_headers: prints the SEC-340 headers absent from the last response.
missing_sec340_headers() {
  local name missing=()
  for name in "${SEC340_HEADERS[@]}"; do
    [ -n "$(header_value "$name")" ] || missing+=("$name")
  done
  printf '%s' "${missing[*]:-}"
}
