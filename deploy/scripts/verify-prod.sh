#!/usr/bin/env bash
# verify-prod.sh (OPS-690, OPS-700 (3)): the production verification, read-only, exit 1 on any failure. Run it on the server as the
# application user after every deploy. Adapted to the real deployment (OWN-D3): nginx with certbot TLS and HSTS, pm2 `pm-api` on
# loopback, MongoDB in one Docker container `pm-mongo`. There is no Compose, no Caddy and no root or sudo for the application user.
#
# Usage:  verify-prod.sh --base-url <https://host> [--env-file <path>] [--external-only]
#   --base-url       the public https origin, e.g. https://pm.example.org (or PP_BASE_URL); required, no default.
#   --env-file       the application's env file (or PP_ENV_FILE); default ~/apps/pm/.env. Check 8 inspects it; its token (never printed,
#                    never in argv, see lib.sh) is used for one authenticated read in check 6.
#   --external-only  run only the checks that talk to the public name (5, 6); host checks print "not run".
# Other settings (environment): PM_PM2_NAME (pm-api), PM_API_PORT (4100), PM_MONGO_CONTAINER (pm-mongo), PM_MONGO_PORT (27017).
#
# Each check prints one of: PASS, FAIL (fails the run), WARN (owner-managed state, OPS-700 (3); never fails), N/A (the OPS-690 check
# only exists for the Compose and Caddy stack, with the reason), NOT RUN (it cannot be asked here, or no backup is installed, with the reason).
#   1 listening ports (WARN)          5 TLS certificate valid more than 14 days     9 egress block (N/A: OWN-D158)
#   2 firewall (WARN)                 6 SEC-340 headers, HSTS, 401s, http 301       10 docker history (N/A)
#   3 sshd key-only, no root (WARN)   7 pm2 online, pm-mongo running, /readyz 200   11 last backup good and under 36 h (NOT RUN: none installed)
#   4 Mongo only on 127.0.0.1         8 env file mode 600, owned by this user
#   7 also reads the hardening of the database container (OWN-D158): PASS when it has every option of harden-mongo.sh; WARN when it was never
#   hardened (a deploy comes first, the hardening after it: the release is not bad); FAIL when it was and an option is gone (harden/latest exists).
#   7 also compares the image of the database container with the pin of lib.sh, by digest (SEC-510, OWN-D179): FAIL when it is another one.
#   11 also has a second line, "copy on the Mac" (OWN-D149): what the owner's Mac last reported about its copies. FAIL only for a copy that failed its
#   check there; WARN when the Mac has not reported for more than 3 days or never, when its last pull broke off, or when the report cannot be read.
# Nothing here changes state. The only network traffic is to the public name (5, 6) and to this host's own addresses (4).
set -u

# shellcheck source=lib.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() { sed -n '2,/^set -u/p' "${BASH_SOURCE[0]}" | sed '$d; s/^# \{0,1\}//' >&2; }

base_url="${PP_BASE_URL:-}"
env_file="${PP_ENV_FILE:-$(default_env_file)}"
external_only=0
while [ $# -gt 0 ]; do
  case "$1" in
    --base-url)      [ $# -ge 2 ] || die_usage "--base-url needs a value"; base_url="$2"; shift 2 ;;
    --env-file)      [ $# -ge 2 ] || die_usage "--env-file needs a value"; env_file="$2"; shift 2 ;;
    --external-only) external_only=1; shift ;;
    -h|--help)       usage; exit 0 ;;
    --token|--token=*|--bearer|--bearer=*) die_usage "the token is never taken as an argument; put PP_API_TOKEN in the env file" ;;
    *)               usage; die_usage "unknown argument: $1" ;;
  esac
done

pm2_name="${PM_PM2_NAME:-pm-api}"
api_port="${PM_API_PORT:-4100}"
mongo_name="${PM_MONGO_CONTAINER:-pm-mongo}"
mongo_port="${PM_MONGO_PORT:-27017}"
[[ "$pm2_name" =~ ^[A-Za-z0-9._-]+$ && "$mongo_name" =~ ^[A-Za-z0-9._-]+$ ]] || die_usage "PM_PM2_NAME and PM_MONGO_CONTAINER may hold letters, digits, dot, dash and underscore only"
[[ "$api_port" =~ ^[0-9]{1,5}$ && "$mongo_port" =~ ^[0-9]{1,5}$ ]] || die_usage "PM_API_PORT and PM_MONGO_PORT must be port numbers"

validate_base_url "$base_url"
[ "$BASE_SCHEME" = https ] || die_usage "verify-prod.sh checks the public https name; give an https base URL"
check_curl
make_tmp

HOST_ONLY_REASON="--external-only"
host_checks() { [ "$external_only" -eq 0 ]; }
if host_checks; then find_node; fi   # node reads the pm2 listing (check 7)

# ---- helpers over the listening sockets (ss, no root needed) ---------------------------------------------------------------
LISTENERS=""
if host_checks; then
  if command -v ss >/dev/null 2>&1; then LISTENERS="$(ss -H -ltn 2>/dev/null | awk '{print $4}')"; fi
fi
is_loopback_addr() { case "$1" in 127.*|"[::1]"|::1|"[::ffff:127."*) return 0 ;; *) return 1 ;; esac; }
# listeners_on_port PORT: the local addresses (without port) listening on PORT, one per line.
listeners_on_port() { printf '%s\n' "$LISTENERS" | awk -v p=":$1\$" '$0 ~ p { sub(p, ""); sub(/%.*/, ""); print }'; }

# ---- 1 listening ports -----------------------------------------------------------------------------------------------------
if ! host_checks; then
  notrun "1 listening ports: not run ($HOST_ONLY_REASON)"
elif [ -z "$LISTENERS" ]; then
  warn "1 listening ports: cannot list sockets here (ss unavailable or denied)"
else
  open_ports=""
  while IFS= read -r local_addr; do
    addr="${local_addr%:*}"; port="${local_addr##*:}"
    is_loopback_addr "$addr" && continue
    case "$port" in 22|80|443) ;; *) open_ports="$open_ports $port" ;; esac
  done <<<"$LISTENERS"
  open_ports="$(printf '%s\n' $open_ports | sort -un | tr '\n' ' ')"
  if [ -z "${open_ports// /}" ]; then pass "1 listening ports: only 22, 80 and 443 listen on a non-loopback address"
  else warn "1 listening ports: non-loopback listeners besides 22, 80, 443: ${open_ports}(owner-managed, OPS-700 (3))"; fi
fi

# ---- 2 firewall ------------------------------------------------------------------------------------------------------------
if ! host_checks; then
  notrun "2 firewall: not run ($HOST_ONLY_REASON)"
elif [ "$(id -u)" -ne 0 ]; then
  warn "2 firewall: cannot read the firewall state as $(id -un) (needs root; owner-managed, OPS-700 (3))"
elif command -v ufw >/dev/null 2>&1; then
  ufw status 2>/dev/null | grep -qi '^Status: active' && pass "2 firewall: ufw is active" || warn "2 firewall: ufw is not active (owner-managed)"
else
  warn "2 firewall: ufw is not installed; check the firewall by other means (owner-managed)"
fi

# ---- 3 sshd ----------------------------------------------------------------------------------------------------------------
# `sshd -T` needs root. Without it the config files are read: the first value of a keyword wins, drop-ins in sshd_config.d are read
# first (the stock Include line sits at the top of sshd_config). That is a reading of the files, not of the running daemon.
ssh_value() { # ssh_value KEYWORD -> the effective value, lowercase, from $SSH_CONFIG_TEXT
  printf '%s\n' "$SSH_CONFIG_TEXT" | awk -v k="$1" 'tolower($1) == k { print tolower($2); exit }'
}
if ! host_checks; then
  notrun "3 sshd: not run ($HOST_ONLY_REASON)"
else
  SSH_CONFIG_TEXT=""; ssh_source=""
  if [ "$(id -u)" -eq 0 ] && command -v sshd >/dev/null 2>&1 && SSH_CONFIG_TEXT="$(sshd -T 2>/dev/null)" && [ -n "$SSH_CONFIG_TEXT" ]; then
    ssh_source="sshd -T"
  elif [ -r /etc/ssh/sshd_config ]; then
    SSH_CONFIG_TEXT="$(cat /etc/ssh/sshd_config.d/*.conf 2>/dev/null; sed 's/#.*//' /etc/ssh/sshd_config)"
    SSH_CONFIG_TEXT="$(printf '%s\n' "$SSH_CONFIG_TEXT" | sed 's/#.*//' | grep -v '^[[:space:]]*$')"
    ssh_source="config files, not the running daemon"
  fi
  if [ -z "$ssh_source" ]; then
    warn "3 sshd: cannot read the sshd configuration here (sshd -T needs root; owner-managed, OPS-700 (3))"
  else
    password_auth="$(ssh_value passwordauthentication)"; root_login="$(ssh_value permitrootlogin)"
    problems=""
    [ "${password_auth:-yes}" = no ] || problems="$problems PasswordAuthentication is ${password_auth:-unset (default yes)};"
    case "${root_login:-prohibit-password}" in no|prohibit-password|without-password) ;; *) problems="$problems PermitRootLogin is $root_login;" ;; esac
    if [ -z "$problems" ]; then pass "3 sshd: key-only and no password root login ($ssh_source)"
    else warn "3 sshd:${problems} ($ssh_source; owner-managed, OPS-700 (3))"; fi
  fi
fi

# ---- 4 MongoDB reachable only on 127.0.0.1 ---------------------------------------------------------------------------------
if ! host_checks; then
  notrun "4 mongo exposure: not run ($HOST_ONLY_REASON)"
else
  if [ -z "$LISTENERS" ]; then
    fail "4 mongo exposure: cannot list sockets here (ss unavailable or denied), so the bind cannot be shown"
  else
    bound="$(listeners_on_port "$mongo_port")"
    exposed=""
    while IFS= read -r addr; do
      [ -n "$addr" ] || continue
      is_loopback_addr "$addr" || exposed="$exposed $addr"
    done <<<"$bound"
    if [ -z "$bound" ]; then fail "4 mongo exposure: nothing listens on port $mongo_port (is $mongo_name running?)"
    elif [ -n "$exposed" ]; then fail "4 mongo exposure: port $mongo_port is bound beyond loopback:$exposed"
    else pass "4 mongo exposure: port $mongo_port listens on loopback only"; fi
  fi
  # a connect to each of this host's own addresses must fail (the socket is opened and closed, nothing is sent)
  addrs="$(hostname -I 2>/dev/null || true)"
  [ -n "$addrs" ] || addrs="$(ip -o -4 addr show scope global 2>/dev/null | awk '{ sub(/\/.*/, "", $4); print $4 }' | tr '\n' ' ')"
  if [ -z "${addrs// /}" ] || ! command -v timeout >/dev/null 2>&1; then
    notrun "4 mongo exposure, probe of host addresses: not run (this host's addresses could not be listed, or timeout is missing)"
  else
    reachable=""
    for addr in $addrs; do
      [[ "$addr" =~ ^[0-9.]+$ || "$addr" =~ ^[0-9a-fA-F:]+$ ]] || continue
      if timeout 3 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$addr" "$mongo_port" 2>/dev/null; then reachable="$reachable $addr"; fi
    done
    [ -z "$reachable" ] && pass "4 mongo exposure: port $mongo_port refuses a connection on every other address of this host" \
                        || fail "4 mongo exposure: port $mongo_port accepts connections on$reachable"
  fi
  if command -v docker >/dev/null 2>&1 && published="$(docker port "$mongo_name" 2>/dev/null)" && [ -n "$published" ]; then
    if printf '%s\n' "$published" | grep -v ' -> 127\.0\.0\.1:' | grep -q .; then fail "4 mongo exposure: docker publishes $mongo_name beyond 127.0.0.1"
    else pass "4 mongo exposure: docker publishes $mongo_name on 127.0.0.1 only"; fi
  else
    notrun "4 mongo exposure, docker port mapping: not run (docker is not usable by $(id -un), or $mongo_name is not running)"
  fi
fi

# ---- 5 TLS certificate -----------------------------------------------------------------------------------------------------
if ! command -v openssl >/dev/null 2>&1; then
  fail "5 TLS certificate: openssl is not installed, so the certificate cannot be read"
else
  tls_out="$(printf '' | timeout 20 openssl s_client -connect "${BASE_HOSTNAME}:${BASE_PORT:-443}" -servername "$BASE_HOSTNAME" -verify_hostname "$BASE_HOSTNAME" -verify_return_error 2>&1)" || true
  if ! printf '%s\n' "$tls_out" | grep -q 'Verify return code: 0 (ok)'; then
    fail "5 TLS certificate: the certificate for $BASE_HOSTNAME does not verify ($(printf '%s\n' "$tls_out" | grep -m1 'Verify return code' || echo 'no certificate received'))"
  else
    not_after="$(printf '%s\n' "$tls_out" | openssl x509 -noout -enddate 2>/dev/null | sed 's/^notAfter=//')"
    if printf '%s\n' "$tls_out" | openssl x509 -noout -checkend 1209600 >/dev/null 2>&1; then pass "5 TLS certificate: valid for more than 14 days (expires $not_after)"
    else fail "5 TLS certificate: expires within 14 days or is unreadable (notAfter $not_after)"; fi
  fi
fi

# ---- 6 headers, HSTS, 401s, http redirect ---------------------------------------------------------------------------------
# HSTS is set by nginx (OWN-D3) and the application's own copy is hidden there, so exactly one header must arrive, max-age >= 31536000.
check_hsts() { # check_hsts LABEL
  local count value age
  count="$(header_count strict-transport-security)"; value="$(header_value strict-transport-security)"
  age="$(printf '%s' "$value" | sed -nE 's/.*max-age=([0-9]+).*/\1/p')"
  if [ "$count" != 1 ]; then fail "6 $1: $count strict-transport-security headers, expected exactly 1"
  elif [ "${age:-0}" -lt 31536000 ]; then fail "6 $1: strict-transport-security max-age is ${age:-missing}, expected at least 31536000"
  else pass "6 $1: one strict-transport-security header, max-age $age"; fi
}
check_sec340() { # check_sec340 LABEL
  local absent
  absent="$(missing_sec340_headers)"
  [ -z "$absent" ] && pass "6 $1: SEC-340 headers present" || fail "6 $1: missing $absent"
}

request GET / anon
if [ "$HTTP_CODE" = 200 ]; then pass "6 GET /: 200"; check_sec340 "GET /"; check_hsts "GET /"; else fail "6 GET / answered $HTTP_CODE, expected 200"; fi

request GET /api/v1/openapi.json anon
if [ "$HTTP_CODE" = 401 ]; then pass "6 GET /api/v1/openapi.json without credentials: 401"; check_sec340 "openapi.json 401"; check_hsts "openapi.json 401"
else fail "6 GET /api/v1/openapi.json without credentials answered $HTTP_CODE, expected 401"; fi

request POST /mcp anon '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
if [ "$HTTP_CODE" = 401 ]; then pass "6 POST /mcp without credentials: 401"; check_sec340 "/mcp 401"; check_hsts "/mcp 401"
else fail "6 POST /mcp without credentials answered $HTTP_CODE, expected 401"; fi

if try_load_token "$env_file"; then
  request GET /api/v1/openapi.json auth
  if [ "$HTTP_CODE" = 200 ]; then pass "6 GET /api/v1/openapi.json with the token: 200 (the 401 above is the credential check, not a missing route)"; check_sec340 "openapi.json 200"
  else fail "6 GET /api/v1/openapi.json with the token answered $HTTP_CODE, expected 200"; fi
else
  notrun "6 authenticated read of openapi.json: not run ($TOKEN_ERROR)"
fi

REQ_ORIGIN="http://${BASE_HOSTNAME}" request GET / anon
location="$(header_value location)"
if [ "$HTTP_CODE" = 301 ] && [[ "$location" == "https://${BASE_HOSTNAME}"* ]]; then pass "6 http://$BASE_HOSTNAME/ redirects with 301 to https"
else fail "6 http://$BASE_HOSTNAME/ answered $HTTP_CODE (Location ${location:-none}), expected 301 to https://$BASE_HOSTNAME"; fi

# ---- 7 processes healthy ---------------------------------------------------------------------------------------------------
# OPS-690 (7) reads `docker compose ps`; under OWN-D3 the equivalents are pm2 for the API and docker for the database container.
if ! host_checks; then
  notrun "7 processes: not run ($HOST_ONLY_REASON)"
else
  if ! command -v pm2 >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1 && nvm use "${NODE_VERSION:-24.18.1}" >/dev/null 2>&1
  fi
  if ! command -v pm2 >/dev/null 2>&1; then
    fail "7 pm2: pm2 is not on the PATH (also looked in ~/.nvm), so $pm2_name cannot be checked"
  else
    pm2 jlist 2>/dev/null | sed -n '/^\[/,$p' >"$TMP_DIR/pm2.json"
    pm2_state="$(json_eval "j.filter((p) => p.name === '$pm2_name').map((p) => p.pm2_env.status).join(',')" "$TMP_DIR/pm2.json")" || pm2_state=""
    [ "$pm2_state" = online ] && pass "7 pm2: $pm2_name is online" || fail "7 pm2: $pm2_name is ${pm2_state:-not listed} (expected online)"
  fi
  api_bound="$(listeners_on_port "$api_port")"
  if [ -z "$api_bound" ]; then fail "7 pm2: nothing listens on port $api_port"
  elif printf '%s\n' "$api_bound" | while IFS= read -r addr; do is_loopback_addr "$addr" || exit 1; done; then pass "7 pm2: $pm2_name listens on loopback only (port $api_port)"
  else fail "7 pm2: port $api_port is bound beyond loopback"; fi
  if command -v docker >/dev/null 2>&1 && mongo_state="$(docker inspect -f '{{.State.Status}}{{if .State.Health}} {{.State.Health.Status}}{{end}}' "$mongo_name" 2>/dev/null)" && [ -n "$mongo_state" ]; then
    case "$mongo_state" in
      "running"|"running healthy") pass "7 docker: $mongo_name is $mongo_state" ;;
      *) fail "7 docker: $mongo_name is '$mongo_state' (expected running, and healthy where a healthcheck exists)" ;;
    esac
  else
    notrun "7 docker: $mongo_name state not run (docker is not usable by $(id -un), or the container does not exist)"
  fi
  request GET /readyz anon
  [ "$HTTP_CODE" = 200 ] && pass "7 GET /readyz is 200 (the API reaches the database at the expected schema version)" || fail "7 GET /readyz answered $HTTP_CODE, expected 200"
fi
# OPS-690 (7), the no-new-privileges clause (OWN-D158): read from the container itself. Only its HostConfig is asked for: the rest holds its environment.
if ! host_checks; then
  notrun "7 container hardening: not run ($HOST_ONLY_REASON)"
elif command -v docker >/dev/null 2>&1 && host_config="$(docker inspect --type container -f '{{json .HostConfig}}' "$mongo_name" 2>/dev/null)" && [ -n "$host_config" ]; then
  printf '[{"HostConfig":%s}]\n' "$host_config" >"$TMP_DIR/mongo.json"
  if hardening="$("$NODE_BIN" "$LIB_DIR/harden-lib.mjs" hardening "$TMP_DIR/mongo.json" 2>/dev/null)"; then pass "7 container hardening: $mongo_name has $hardening"
  elif [ -z "$hardening" ]; then fail "7 container hardening: the options of $mongo_name could not be read"
  elif [ -s "$(dirname "$env_file")/harden/latest" ]; then fail "7 container hardening: $mongo_name was hardened and is not any more; $hardening"
  else warn "7 container hardening: $mongo_name is not hardened yet; $hardening. Run deploy/scripts/harden-mongo.sh (a dry run without --apply)"; fi
else
  notrun "7 container hardening: not run (docker is not usable by $(id -un), or $mongo_name does not exist)"
fi
# SEC-510, the image pin (OWN-D179). The container is asked for its image and the image for the digests it was published under (RepoDigests); the
# tag says nothing, it can be moved. Only `.Image` is asked for: the rest of the container's description holds its environment.
if ! host_checks; then
  notrun "7 database image: not run ($HOST_ONLY_REASON)"
elif command -v docker >/dev/null 2>&1 && mongo_image="$(docker inspect --type container -f '{{.Image}}' "$mongo_name" 2>/dev/null)" && [ -n "$mongo_image" ]; then
  if ! repo_digests="$(docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$mongo_image" 2>/dev/null)"; then
    fail "7 database image: the image of $mongo_name could not be read, so its digest is not known"
  elif [ -z "$repo_digests" ]; then
    fail "7 database image: the image of $mongo_name has no published digest; expected $MONGO_IMAGE"
  elif grep -qxF -- "${MONGO_IMAGE##*@}" <<<"$(sed 's/^.*@//' <<<"$repo_digests")"; then
    pass "7 database image: $mongo_name has the pinned image, $MONGO_IMAGE"
  else
    fail "7 database image: $mongo_name has another image than the pinned one: found $(tr '\n' ' ' <<<"$repo_digests" | sed 's/ *$//'), expected $MONGO_IMAGE. If the database was upgraded on purpose, change MONGO_IMAGE in deploy/scripts/lib.sh and compose.dev.yaml"
  fi
else
  notrun "7 database image: not run (docker is not usable by $(id -un), or $mongo_name does not exist)"
fi

# ---- 8 secret files --------------------------------------------------------------------------------------------------------
# OPS-700 (4) wants /opt/pp/.env root-owned 0600. Under OWN-D3 it is ~/apps/pm/.env owned by the application user, mode 0600.
if ! host_checks; then
  notrun "8 secret files: not run ($HOST_ONLY_REASON)"
elif [ ! -f "$env_file" ]; then
  fail "8 secret files: the env file does not exist: $env_file"
else
  mode="$(file_mode "$env_file")"; owner="$(file_owner "$env_file")"
  if [ "$mode" != 600 ]; then fail "8 secret files: the env file has mode $mode, expected 600 ($env_file)"
  elif [ "$owner" != "$(id -u)" ]; then fail "8 secret files: the env file is owned by uid $owner, not by the application user ($(id -u))"
  else pass "8 secret files: the env file is mode 600 and owned by the application user"; fi
  dir_mode="$(file_mode "$(dirname "$env_file")")"
  if [ $((8#${dir_mode:-777} & 8#022)) -eq 0 ]; then pass "8 secret files: the env file's directory is not writable by group or others (mode $dir_mode)"
  else fail "8 secret files: the env file's directory is writable by group or others (mode $dir_mode)"; fi
fi

# ---- 9, 10, 11 -------------------------------------------------------------------------------------------------------------
na "9 egress block from the API: not applicable (OWN-D158: a Compose network rule, and pm-api is no container under OWN-D3; that the API opens no outbound connection is shown by a lint rule and a test, not by this server)"
na "10 .env content in docker history: not applicable (OWN-D3: nginx+pm2; there is no application image, pm-api runs from the rsynced source and pm-mongo is the stock mongo image)"
# R4-BACKUP (OWN-D110): installed means a recipient in the env file or a backup folder beside it; from then on a missing status is a failure.
backup_dir="$(dirname "$env_file")/backups"
if ! host_checks; then
  notrun "11 backup status: not run ($HOST_ONLY_REASON)"
elif [ ! -d "$backup_dir" ] && { [ ! -r "$env_file" ] || [ -z "$(env_file_value "$env_file" PP_BACKUP_AGE_RECIPIENT)" ]; }; then
  notrun "11 backup status: not run: no backup service"
else
  if backup_state="$("$NODE_BIN" "$LIB_DIR/../backup/backup-lib.mjs" check-status "$backup_dir" 2>&1)"; then
    pass "11 backup status: $backup_state"
  else
    fail "11 backup status: ${backup_state:-the status could not be read}"
  fi
  # R3-BACKUPCHECK (OWN-D149): what the owner's Mac last said about its copies (status/mac-copy.json, read as untrusted input). A laptop may be off, so
  # silence, a pull that broke off and a report that cannot be read are warnings; only a copy that failed its check on the Mac is a failure.
  mac_copy="$("$NODE_BIN" "$LIB_DIR/../backup/backup-lib.mjs" check-mac-copy "$backup_dir" 2>/dev/null)"
  case $? in
    0) pass "11 copy on the Mac: $mac_copy" ;;
    1) if [ -n "$mac_copy" ]; then fail "11 copy on the Mac: $mac_copy"; else warn "11 copy on the Mac: the check did not run"; fi ;;
    *) warn "11 copy on the Mac: ${mac_copy:-the check did not run}" ;;
  esac
fi

summary verify-prod
