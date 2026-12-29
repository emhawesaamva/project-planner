#!/usr/bin/env bash
# smoke.sh (OPS-261, OPS-700 (5)): the post-deploy smoke test of the Project Planner application. Non-interactive, READ CALLS ONLY, exit 1 on any
# failure. Adapted to the real deployment (OWN-D3): nginx with certbot TLS in front of pm2's `pm-api`; there is no Compose and no Caddy.
#
# Usage:  smoke.sh --base-url <https://host> [--env-file <path>] [--expected-version <v>] [--expected-build <commit>]
#   --base-url          the public origin, e.g. https://pm.example.org (or PP_BASE_URL); required, no default. Plain http only for loopback.
#   --env-file          file holding PP_API_TOKEN (or PP_ENV_FILE); default ~/apps/pm/.env. Must be mode 600.
#   --expected-version  the version plan/summary must report (or PP_EXPECTED_VERSION); default: "version" of the deployed package.json.
#   --expected-build    the commit the running process must report (or PP_EXPECTED_BUILD); deploy.sh passes the one it built. Default: `.build` of the
#                       deployed tree, which cannot tell that the copy itself failed. With neither, check 8 is not run.
# The token is read from the env file only. It is never taken as an argument, never printed and never in a process list (see lib.sh).
#
# Checks (each prints PASS or FAIL):
#   1  GET /healthz is 200                                  5  GET /api/v1/projects without credentials is 401
#   2  GET /readyz is 200                                   6  GET / serves the SPA with the SEC-340 headers, CSP included
#   3  GET /api/v1/plan/summary is 200 and its version      7  the 401 of check 5 carries the SEC-340 headers too
#      equals the deployed version                          8  GET /api/v1/version reports the deployed commit
#   4  MCP tools/list (POST /mcp) returns exactly the tools of the committed snapshot
# Check 4 is a POST because MCP is JSON-RPC over POST, but tools/list reads and changes nothing. No wrong token is ever sent (a bad
# token records a failed sign-in); the 401 checks send no credentials at all.
set -u

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() { sed -n '2,/^set -u/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//' >&2; }

base_url="${PP_BASE_URL:-}"
env_file="${PP_ENV_FILE:-$(default_env_file)}"
expected_version="${PP_EXPECTED_VERSION:-}"
expected_build="${PP_EXPECTED_BUILD:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    --base-url)         [ $# -ge 2 ] || die_usage "--base-url needs a value"; base_url="$2"; shift 2 ;;
    --env-file)         [ $# -ge 2 ] || die_usage "--env-file needs a value"; env_file="$2"; shift 2 ;;
    --expected-version) [ $# -ge 2 ] || die_usage "--expected-version needs a value"; expected_version="$2"; shift 2 ;;
    --expected-build)   [ $# -ge 2 ] || die_usage "--expected-build needs a value"; expected_build="$2"; shift 2 ;;
    -h|--help)          usage; exit 0 ;;
    --token|--token=*|--bearer|--bearer=*) die_usage "the token is never taken as an argument; put PP_API_TOKEN in the env file" ;;
    *)                  usage; die_usage "unknown argument: $1" ;;
  esac
done

validate_base_url "$base_url"
[[ "$expected_version" =~ ^[A-Za-z0-9._+-]*$ ]] || die_usage "--expected-version holds characters that are not part of a version"
[[ "$expected_build" =~ ^([0-9a-f]{7,40}(-dirty)?)?$ ]] || die_usage "--expected-build is not a commit id"
check_curl
find_node
make_tmp
load_token "$env_file"

APP_DIR="$(cd "$LIB_DIR/../.." && pwd)"
MCP_SNAPSHOT="${PP_MCP_SNAPSHOT:-$APP_DIR/apps/api/test/p12/tools-list.snapshot.json}"

if [ -z "$expected_version" ]; then
  # What "version" means: plan.summary reports ServiceConfig.appVersion. Today nothing wires that from the build (create-services.ts
  # defaults it to 0.0.0), so the deployed version is the package.json version only while both are 0.0.0. See deploy/README.md.
  [ -f "$APP_DIR/package.json" ] || die_usage "no package.json at $APP_DIR; give --expected-version"
  expected_version="$(json_eval 'j.version' "$APP_DIR/package.json")"
  version_source="package.json"
else
  version_source="given"
fi
[ -n "$expected_version" ] || die_usage "could not determine the expected version"

printf 'smoke: %s (expected version %s from %s)\n' "$BASE_URL" "$expected_version" "$version_source"

# 1, 2: liveness and readiness
request GET /healthz anon
[ "$HTTP_CODE" = 200 ] && pass "1 GET /healthz is 200" || fail "1 GET /healthz answered $HTTP_CODE, expected 200"
request GET /readyz anon
[ "$HTTP_CODE" = 200 ] && pass "2 GET /readyz is 200" || fail "2 GET /readyz answered $HTTP_CODE, expected 200"

# 3: an authenticated read, and the version
request GET /api/v1/plan/summary auth
if [ "$HTTP_CODE" != 200 ]; then
  fail "3 GET /api/v1/plan/summary answered $HTTP_CODE, expected 200"
else
  reported="$(json_eval 'j.data.version' "$BODY_FILE")" || reported=""
  if [ -z "$reported" ]; then
    fail "3 plan/summary answered 200 but holds no data.version"
  elif [ "$reported" = "$expected_version" ]; then
    pass "3 GET /api/v1/plan/summary is 200 and version is $reported"
  else
    fail "3 plan/summary version is $reported, expected $expected_version"
  fi
fi

# 8: the commit. The process reads `.build` once, when it starts, so a process that was not reloaded reports the old one. Only the token sees it.
[ -n "$expected_build" ] || expected_build="$(head -n 1 "$APP_DIR/.build" 2>/dev/null || true)"
if [ -z "$expected_build" ]; then
  notrun "8 the running commit: no commit is known to compare with (no --expected-build and no .build)"
else
  request GET /api/v1/version auth
  running="$(json_eval 'j.data.build' "$BODY_FILE")" || running=""
  if [ "$HTTP_CODE" != 200 ]; then
    fail "8 GET /api/v1/version answered $HTTP_CODE, expected 200"
  elif [ "$running" = "$expected_build" ]; then
    pass "8 the running commit is $running"
  else
    fail "8 the running commit is ${running:-not reported}, deployed was $expected_build: the copy or the reload did not take effect"
  fi
fi

# 4: MCP tools/list against the committed snapshot (apps/api/test/p12/tools-list.snapshot.json, written by the P12-AC-03 test)
if [ ! -f "$MCP_SNAPSHOT" ]; then
  fail "4 the tools/list snapshot is missing: $MCP_SNAPSHOT"
else
  request POST /mcp auth '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
  if [ "$HTTP_CODE" != 200 ]; then
    fail "4 POST /mcp tools/list answered $HTTP_CODE, expected 200"
  else
    json_eval 'j.map((t) => t.name).sort().join("\n")' "$MCP_SNAPSHOT" >"$TMP_DIR/want.txt" || : >"$TMP_DIR/want.txt"
    json_eval 'j.result.tools.map((t) => t.name).sort().join("\n")' "$BODY_FILE" >"$TMP_DIR/got.txt" || : >"$TMP_DIR/got.txt"
    count_want="$(grep -c . "$TMP_DIR/want.txt" || true)"
    count_got="$(grep -c . "$TMP_DIR/got.txt" || true)"
    if [ "$count_got" -eq 0 ] || [ "$count_want" -eq 0 ]; then
      fail "4 tools/list answered 200 but the tool list could not be read"
    elif cmp -s "$TMP_DIR/want.txt" "$TMP_DIR/got.txt"; then
      pass "4 MCP tools/list returns the $count_want tools of the snapshot"
    else
      extra="$(comm -13 "$TMP_DIR/want.txt" "$TMP_DIR/got.txt" | tr '\n' ' ')"
      lacking="$(comm -23 "$TMP_DIR/want.txt" "$TMP_DIR/got.txt" | tr '\n' ' ')"
      fail "4 tools/list returns $count_got tools, the snapshot has $count_want (not in snapshot: ${extra:-none}; not returned: ${lacking:-none}; PP_MCP_READONLY=true hides the writers)"
    fi
  fi
fi

# 5, 7: no credentials is 401, with the SEC-340 headers
request GET /api/v1/projects anon
[ "$HTTP_CODE" = 401 ] && pass "5 GET /api/v1/projects without credentials is 401" || fail "5 GET /api/v1/projects without credentials answered $HTTP_CODE, expected 401"
absent="$(missing_sec340_headers)"
[ -z "$absent" ] && pass "7 the 401 carries the SEC-340 headers" || fail "7 the 401 lacks: $absent"

# 6: the SPA and its headers
request GET / anon
if [ "$HTTP_CODE" != 200 ]; then
  fail "6 GET / answered $HTTP_CODE, expected 200"
else
  absent="$(missing_sec340_headers)"
  if ! grep -qi 'id="root"' "$BODY_FILE"; then
    fail "6 GET / is 200 but is not the SPA page (no root element)"
  elif [ -n "$absent" ]; then
    fail "6 GET / lacks the SEC-340 headers: $absent"
  elif header_value content-security-policy | grep -Eq "unsafe-(inline|eval)"; then
    fail "6 GET / carries a content-security-policy with unsafe-inline or unsafe-eval"
  else
    pass "6 GET / serves the SPA with the SEC-340 headers and a content-security-policy"
  fi
fi

summary smoke
