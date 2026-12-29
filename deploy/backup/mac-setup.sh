#!/usr/bin/env bash
# mac-setup.sh (R4-BACKUP, OWN-D110): sets up the owner's Mac: the age key in the login Keychain, and a launchd agent that pulls the backups.
# Safe to repeat: an existing key is kept, never replaced.
#
# Usage:  mac-setup.sh [--ssh-target <user@host>] [--remote-dir <path>] [--dest <path>] [--key-only] [--dry-run]
#   --ssh-target  the server, as ssh knows it; needed the first time. Kept in ~/.config/project-planner/backup.env, never in the repository
#   --remote-dir  the backup folder there, relative to the home folder, default apps/pm/backups
#   --dest        where the copies go, default ~/Backups/project-planner (mode 700)
#   --key-only    only make (or find) the key and print the public recipient
#   --dry-run     say what would happen; no key, no file, no agent
# It prints the PUBLIC recipient, for PP_BACKUP_AGE_RECIPIENT in the server's env file. The private key is never printed, never in an argument
# and never in a file. It is only in the login Keychain: if that is lost, the backups cannot be read (accepted by the owner, OWN-D110).

# shellcheck source=common.sh
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"

KEY_SERVICE=pp-backup-age-key
AGENT=local.project-planner.backup-pull
CONFIG="$HOME/.config/project-planner/backup.env"
# launchd may not read ~/Documents (macOS privacy protection), so the agent runs an installed copy, not the repository
INSTALLED="$HOME/.local/share/project-planner"
PLIST="$HOME/Library/LaunchAgents/$AGENT.plist"
LOG="$HOME/Library/Logs/project-planner-backup.log"

usage() { sed -n '5,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

ssh_target=""; remote_dir=""; dest=""; key_only=0; dry_run=0
while [ $# -gt 0 ]; do
  case "$1" in
    --ssh-target) [ $# -ge 2 ] || die_usage "--ssh-target needs a value"; ssh_target="$2"; shift 2 ;;
    --remote-dir) [ $# -ge 2 ] || die_usage "--remote-dir needs a value"; remote_dir="$2"; shift 2 ;;
    --dest)       [ $# -ge 2 ] || die_usage "--dest needs a value"; dest="$2"; shift 2 ;;
    --key-only)   key_only=1; shift ;;
    --dry-run)    dry_run=1; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            usage >&2; die_usage "unknown argument: $1" ;;
  esac
done
refuse() { echo "FAIL    mac-setup: $1" >&2; exit 1; }
would() { if [ "$dry_run" -eq 1 ]; then echo "WOULD   $1"; else echo "DO      $1"; fi; }

[ "$(uname -s)" = Darwin ] || refuse "this is for the owner's Mac"
[ "$(id -u)" -ne 0 ] || refuse "run it as yourself, not as root"
for tool in age age-keygen security rsync ssh launchctl plutil; do command -v "$tool" >/dev/null 2>&1 || refuse "$tool is not installed (age: brew install age)"; done
find_backup_node || refuse "node was not found (PATH or ~/.nvm)"

saved() { if [ -f "$CONFIG" ]; then env_file_value "$CONFIG" "$1"; fi; }
[ -n "$ssh_target" ] || ssh_target="$(saved PP_BACKUP_SSH_TARGET)"
[ -n "$remote_dir" ] || remote_dir="$(saved PP_BACKUP_REMOTE_DIR)"
[ -n "$dest" ] || dest="$(saved PP_BACKUP_DEST)"
remote_dir="${remote_dir:-apps/pm/backups}"
dest="${dest:-$HOME/Backups/project-planner}"
if [ "$key_only" -eq 0 ]; then
  [[ "$ssh_target" =~ ^[A-Za-z0-9_][A-Za-z0-9._@-]*$ ]] || die_usage "--ssh-target is needed, for example --ssh-target user@host"
  [[ "$remote_dir" =~ ^[A-Za-z0-9._/][A-Za-z0-9._/-]*$ ]] || die_usage "--remote-dir may hold letters, digits, dot, dash, underscore and slash"
  safe_path "$dest" || die_usage "--dest must be an absolute path without spaces"
  safe_path "$HOME" || refuse "the home folder's path holds a character this script does not support"
  case "$dest/" in "$HOME/Documents/"*|"$HOME/Desktop/"*|"$HOME/Downloads/"*) die_usage "--dest must not be in Documents, Desktop or Downloads: launchd may not write there" ;; esac
fi

# ---- the key ---------------------------------------------------------------------------------------------------------------
# recipient_of_keychain: the public half of the stored key. The key goes from `security` to `age-keygen` through a pipe.
recipient_of_keychain() { security find-generic-password -a "$USER" -s "$KEY_SERVICE" -w 2>/dev/null | age-keygen -y 2>/dev/null; }

security find-generic-password -a "$USER" -s "$KEY_SERVICE" >/dev/null 2>&1; found=$?
recipient=""
if [ "$found" -eq 0 ]; then
  if [ "$dry_run" -eq 1 ]; then echo "OK      the key is in the Keychain ($KEY_SERVICE)"
  else
    recipient="$(recipient_of_keychain)"
    valid_recipient "$recipient" || refuse "the Keychain item $KEY_SERVICE exists but cannot be read as an age key; nothing changed"
    echo "OK      the key is in the Keychain ($KEY_SERVICE); kept"
  fi
elif [ "$found" -ne 44 ]; then   # 44: no such item. Anything else (locked, denied) must not lead to a second key
  refuse "the Keychain did not answer (security exit $found); unlock it and try again"
else
  would "make an age key (X25519, OPS-311) and store it in the login Keychain as $KEY_SERVICE"
  if [ "$dry_run" -eq 0 ]; then
    identity="$(age-keygen -pq=false 2>/dev/null | grep '^AGE-SECRET-KEY-1')"
    [[ "$identity" =~ ^AGE-SECRET-KEY-1[A-Z0-9]{50,}$ ]] || refuse "age-keygen gave no key"
    made="$(printf '%s\n' "$identity" | age-keygen -y 2>/dev/null)"
    # `security -i` reads its command from standard input, so the key is in no process's arguments; without -U it never replaces an item
    printf 'add-generic-password -a "%s" -s %s -l "Project Planner backup key" -w %s\n' "$USER" "$KEY_SERVICE" "$identity" | security -i >/dev/null 2>&1
    identity=""
    recipient="$(recipient_of_keychain)"
    if ! valid_recipient "$recipient" || [ "$recipient" != "$made" ]; then refuse "the key was not stored in the Keychain; do not use it"; fi
  fi
fi

# ---- the config, the installed copy and the agent --------------------------------------------------------------------------
if [ "$key_only" -eq 0 ]; then
  would "write $CONFIG (server, folders; mode 600), make $dest (mode 700), install the scripts in $INSTALLED"
  would "install the launchd agent $PLIST: mac-pull.sh every day at 09:00 (or when the Mac wakes) and at login"
  if [ "$dry_run" -eq 0 ]; then
    mkdir -p "$(dirname "$CONFIG")" "$dest/status" "$INSTALLED/backup" "$INSTALLED/scripts" "$(dirname "$PLIST")" "$(dirname "$LOG")" || refuse "a folder could not be made"
    chmod 700 "$dest" "$dest/status" || refuse "$dest cannot be made mode 700"
    printf 'PP_BACKUP_SSH_TARGET=%s\nPP_BACKUP_REMOTE_DIR=%s\nPP_BACKUP_DEST=%s\nPP_BACKUP_NODE=%s\n' "$ssh_target" "$remote_dir" "$dest" "$NODE_BIN" >"$CONFIG" || refuse "$CONFIG cannot be written"
    chmod 600 "$CONFIG"
    if ! { cp "$BACKUP_HOME/common.sh" "$BACKUP_HOME/backup-lib.mjs" "$BACKUP_HOME/mac-pull.sh" "$INSTALLED/backup/" && cp "$BACKUP_HOME/../scripts/lib.sh" "$INSTALLED/scripts/"; }; then refuse "the scripts could not be installed"; fi
    cat >"$PLIST" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$AGENT</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$INSTALLED/backup/mac-pull.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>9</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
XML
    plutil -lint "$PLIST" >/dev/null || refuse "the launchd file is not valid"
    launchctl bootout "gui/$(id -u)/$AGENT" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST" || refuse "launchd did not accept the agent"
  fi
fi

if [ "$dry_run" -eq 1 ]; then echo "PASS    mac-setup: dry run, nothing changed"; exit 0; fi
echo "PASS    mac-setup. The public recipient, one line for the server's env file:"
echo "PP_BACKUP_AGE_RECIPIENT=$recipient"
