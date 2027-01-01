# deploy/

Release 1 is deployed with the owner's existing nginx (TLS by certbot) and pm2, not the Compose and Caddy stack of OPS-200.

- `deploy.sh`: builds, prepares the new release beside the one that runs, installs, applies migrations, switches, reloads pm2 and waits for `/readyz` ("A deploy, step by step" below). Run it with `DEPLOY_HOST` set to the SSH target and `DEPLOY_USER` to the login name on the server. No server name is kept in this repository. Optional, off by default: with `DEPLOY_VERIFY_URL=<https origin>` it then runs `pp verify`, `smoke.sh` and `verify-prod.sh` on the server. A failed check there exits 1 after the deploy (it does not roll back).
- `scripts/release.sh`: the part of a deploy that runs on the server, and the quick way back.
- `scripts/smoke.sh`, `scripts/verify-prod.sh` and `scripts/lib.sh`: the post-deploy checks (below). They live in `deploy/scripts/` next to `deploy.sh` because the deploy copies `app/` whole, so they arrive at `~/apps/pm/app/deploy/scripts/` on the server. They read only; they never change state.
- `scripts/harden-mongo.sh`: makes the `pm-mongo` container again, locked down, with the same data ("Hardening the database container" below). A dry run unless `--apply` is given.
- `backup/`: the nightly encrypted backups, the copy on the owner's Mac and the restore drill ("Backups" below).
- Not built: `compose.prod.yaml`, the Caddyfile and the runbook (Part 8 OPS-200 onward).

## A deploy, step by step (OWN-D167)

On the server, in `~/apps/pm/`: `app/` is the release that runs (always a real folder with this name: cron, pm2 and the checks use the path), `app.next/` the one being made ready, `app.previous/` the one before, `app.failed/` one that did not come up.

1. `app.next/` is made from a copy of `app/` without its packages, the new files are synced over it, and the packages are installed in it (pnpm links what its store already has).
2. The migrations run with the new code while the old release still serves.
3. `app/` becomes `app.previous/`, `app.next/` becomes `app/`, pm2 reloads, and `/readyz` must answer 200 by the public name (`PP_PUBLIC_BASE_URL`) within 60 seconds.

| Failure | What runs afterwards |
|---|---|
| Build, sync or install | The old release; its folder was not touched |
| A migration | The old release, its folder not touched. What the failed migration did to the data is rolled back, but its validators and indexes may already be the new ones, and one before it in the same run may be applied (the output names it), so the old release may refuse writes: correct the cause and deploy again soon |
| The new release does not come up, no new migration | The old release: put back and reloaded by the script (exit 1). The new one is in `app.failed/` |
| The new release does not come up, with a new migration | Nothing is put back (exit 3): see below |
| Neither the old nor the new release answers `/readyz` | Nothing is put back (exit 3): the cause is probably not the release |

**After a migration.** A release answers `/readyz` with 200 only at exactly its own schema version. The old release keeps serving on a newer database, with `/readyz` at 503, and that is safe only when the migration added something the old code does not touch; when it removed or rewrote something, the old code can fail or refuse writes. The safe way is forward: correct the cause and deploy again (an applied migration is not run twice). The way back is the backup made before the deploy: restore it, then run `release.sh back --database-restored`. A release that never came up becomes `app.failed/` at the next deploy, so `app.previous/` stays the last good one while a correction is tried. So make a backup before every deploy with a migration, as until now.

**The quick way back**, for a release that runs but is wrong: `bash ~/apps/pm/app/deploy/scripts/release.sh back` on the server. It exchanges `app/` and `app.previous/`, reloads, waits, and says at its end which command goes forward again. That is the same command, except after the first deploy with `release.sh`: the release put back is from before the script and does not have it, so go forward with `bash ~/apps/pm/app.previous/deploy/scripts/release.sh back`. It refuses when the two releases have different migrations.

## Running the checks

All three read the connection or token from the server's environment file and never take a secret as an argument.

```
# on the server, as the application user
cd ~/apps/pm/app
node --env-file=$HOME/apps/pm/.env --import tsx apps/api/cli/pp.ts verify          # or: pnpm pp verify with the env loaded
bash deploy/scripts/smoke.sh       --base-url https://pm.example.org
bash deploy/scripts/verify-prod.sh --base-url https://pm.example.org
```

Common to both scripts: the base URL comes from `--base-url` or `PP_BASE_URL` and has no default (the script stops with exit 2 without it); it must be an https origin (plain http only for 127.0.0.1 or localhost, so the token never travels in clear). The env file comes from `--env-file` or `PP_ENV_FILE`, default `~/apps/pm/.env`; it must be mode 600 and hold `PP_API_TOKEN` (`pp_` plus 32 or more URL-safe characters). Exit 0: no check failed. Exit 1: a check failed. Exit 2: bad usage or configuration. `curl` 7.55 or later and `node` (on the PATH or in `~/.nvm`) are needed.

**How the token is protected.** The env file is parsed with grep and sed, never `source`d, so nothing in it runs. The value lives in one unexported shell variable and reaches curl on its standard input as a header file: `printf 'Authorization: Bearer %s\n' "$TOKEN" | curl --header @- ...`. `printf` is a shell builtin, so the token is in no process's argument list and `curl -H @-` keeps it off the disk. It is never echoed, traced or logged, and a test (`apps/api/test/p10/deploy-scripts.test.ts`) checks the scripts for any other use. No wrong token is ever sent (a bad token records a failed sign-in); the 401 checks send no credentials.

### `pp verify [--uri <uri>]` (OPS-700 (2), OPS-331 items 4 to 6)

`apps/api/cli/verify.ts`, run through `apps/api/cli/pp.ts`. Read-only (find, aggregate, list and the snapshot read; it runs no migration and writes nothing). Exit 0 all passed, 1 a check failed or the database cannot be read, 2 bad usage. It prints counts and ids only, never the URI.

- Connection: `PP_MONGODB_URI`, `PP_MONGODB_DB`, `PP_MONGODB_USERNAME`, `PP_MONGODB_PASSWORD` from the environment, as the other `pp` commands. `--uri` replaces the URI; with it the environment's database credentials are not applied (put credentials in the URI only for a scratch server; they would show in the process list, so prefer a URI without them and a local scratch instance).
- (4) every collection has the validator generated from the schema package, strict and error; every declared index exists with its keys, uniqueness, collation, partial filter and TTL.
- (5) no milestone, task, assignment or dependency without an existing project; no task whose milestone is missing or in another project; every `version` an integer of at least 1; every `projects.key` unique.
- (6) `plan.summary`, `load`, `dependencyTracker`, `scheduleNotes` and `health` run without throwing and hold no NaN or infinite number. The golden comparison for seeded data is asserted by `apps/api/test/p10/verify-cli.test.ts` on the synthetic fixture (the QA-208 worksheet numbers); it is not a runtime check.
- OPS-331 items 1 to 3 and 7 to 9 compare a restored copy with its backup. They run with `--manifest` (`backup/restore-drill.sh` passes it and the other inputs) and print as `NOT RUN ... (R4-BACKUP)` without it.

### `smoke.sh` (OPS-261, OPS-700 (5))

`--base-url`, `--env-file`, `--expected-version` (or `PP_EXPECTED_VERSION`). Seven checks: `/healthz` and `/readyz` are 200; `GET /api/v1/plan/summary` is 200 and `data.version` equals the deployed version; MCP `tools/list` returns exactly the tools of the committed snapshot; `GET /api/v1/projects` with no credentials is 401 and carries the SEC-340 headers; `GET /` serves the SPA with the SEC-340 headers and a CSP free of `unsafe-inline` and `unsafe-eval`.

- The only POST is `tools/list` on `/mcp` (JSON-RPC is POST-only); it reads and changes nothing.
- The snapshot is `apps/api/test/p12/tools-list.snapshot.json` (46 tools), which the P12-AC-03 test writes from the running tool list, so it is generated from code. The script compares names, not only the count. `PP_MCP_READONLY=true` hides the writers and would fail the check.
- "Version" is `ServiceConfig.appVersion`, which `plan/summary` reports. Nothing sets it from the build (`apps/api/src/services/create-services.ts` defaults it to `0.0.0`), so the expected value defaults to the `version` in the deployed `package.json` (also `0.0.0`). Until `appVersion` is wired from the build the check cannot tell a stale deploy from a fresh one; pass `--expected-version` once it is.

### `verify-prod.sh` (OPS-690, OPS-700 (3))

`--base-url`, `--env-file`, `--external-only` (only the checks that use the public name). Statuses: PASS, FAIL (fails the run), WARN (owner-managed, never fails), N/A (Compose or Caddy only, with the reason), NOT RUN (cannot be asked here, with the reason).

| OPS-690 check | Under OWN-D3 |
|---|---|
| 1 listening ports | WARN if a non-loopback listener other than 22, 80, 443 exists (`ss`) |
| 2 firewall | WARN: reading it needs root (checked when run as root) |
| 3 sshd key-only, no root | WARN: `sshd -T` needs root, so the config files are read instead |
| 4 Mongo only on 127.0.0.1 | PASS or FAIL: the 27017 listener is loopback only; a connect to each of the host's own addresses is refused; `docker port` shows 127.0.0.1 when docker is usable |
| 5 TLS certificate | PASS or FAIL: verifies for the host name and has more than 14 days left |
| 6 headers | PASS or FAIL: SEC-340 headers and exactly one HSTS (max-age 31536000 or more, set by nginx) on `/`, the 401 of `/api/v1/openapi.json` and the 401 of `/mcp`; an authenticated `openapi.json` is 200; `http://` answers 301 to https |
| 7 healthy | PASS or FAIL: pm2 `pm-api` is online and listens on loopback, `pm-mongo` is running (healthy if it has a healthcheck), `/readyz` is 200. A second line, "container hardening", reads the `HostConfig` of `pm-mongo` (`no-new-privileges`, dropped capabilities, read-only root, memory and pids limits, restart policy; OWN-D158): PASS with all of them; **WARN** while the container was never hardened, naming `harden-mongo.sh`, because a release is deployed before the hardening and is not bad for it; **FAIL** when it was hardened (`~/apps/pm/harden/latest` exists) and an option is gone. A third line, "database image" (SEC-510, OWN-D179), looks for the digest pinned as `MONGO_IMAGE` in `scripts/lib.sh` among the published digests (`RepoDigests`) of the image `pm-mongo` was made from: PASS when it is there; **FAIL** when the image is another one, has no published digest or cannot be read |
| 8 secret files | PASS or FAIL: the env file is mode 600 and owned by the application user (OWN-D3 replaces the root-owned `/opt/pp/.env`), its directory is not group or world writable. The mongo keyFile is not checked (its location is not recorded here) |
| 9 egress block | N/A: a Compose network rule; `pm-api` is no container under OWN-D3. That the API opens no outbound connection is shown by the lint rule `pp/no-http-client` and `apps/api/test/security/no-outbound.test.ts` (OWN-D158); there is no firewall rule for it |
| 10 `.env` in `docker history` | N/A: no application image under OWN-D3 |
| 11 backup status | PASS: the last run succeeded, the newest backup is under 36 hours old, and its files are encrypted, mode 600 and match the manifest. FAIL otherwise. `not run: no backup service` only while no backup is installed (no `PP_BACKUP_AGE_RECIPIENT` in the env file and no `backups/` beside it) |
| 11 copy on the Mac (OWN-D149) | A second line of check 11, once a backup is installed: what the owner's Mac last reported about its copies. PASS: it reported within 3 days that every copy matched its manifest. **WARN, never a failure:** no report for more than 3 days or none yet (a laptop may be off), the Mac's last pull did not complete, or the report cannot be read. **FAIL only** when the Mac reported a copy that failed its check and was quarantined. The line repeats what the Mac said; it does not look at the Mac |

### Hardening the database container (`harden-mongo.sh`, OWN-D158)

The container was made by hand and its definition is in no file, so the script reads it from `docker inspect` and makes it again with the same image, command, environment, volumes, network and loopback port, plus: `no-new-privileges`, every capability dropped but the four the image's entrypoint needs, a read-only root with a tmpfs at `/tmp`, a memory limit (2g, `PM_MONGO_MEMORY`), a pids limit and a restart policy. Its header lists every step and exit code.

- It refuses unless a good managed backup is younger than 120 minutes and `/readyz` answers 200. The API is stopped while it works.
- Any failure puts the old container back and starts the API. The old container stays, stopped and with its restart policy off, until it is removed by hand (`docker rm`, never with `-v`).
- `~/apps/pm/harden/` (mode 700) holds the saved `docker inspect`, which includes the container's root password. Delete the folder's files only when no rollback is wanted; keep `latest`.
- `/readyz` is asked by the public name: in production the API refuses `127.0.0.1` as a host name.

**Upgrading MongoDB (`--image`, OWN-D179).** The same script moves the container to a new image, pinned by digest, with everything else kept, the hardening included:

1. Raise `MONGO_IMAGE` in `scripts/lib.sh` and both services in `compose.dev.yaml` to the new `name:tag@sha256:<digest>`, test (with `PP_TEST_MONGODB_URI` pointing at a MongoDB of that image, never production) and deploy.
2. On the server: `backup/pp-backup.sh --label before-mongo-upgrade`, then `scripts/harden-mongo.sh --image <the new MONGO_IMAGE>` (a dry run that shows both image ids), then the same with `--apply`.
3. `verify-prod.sh`: check 7 "database image" passes once the running image is the pinned one. It fails between steps 1 and 2 by design.

**Notice of a new patch:** `.github/dependabot.yml` has Dependabot check weekly for a new 7.0.x image and open a pull request. It raises the pin in `compose.dev.yaml` only: add the same image to `MONGO_IMAGE` in `scripts/lib.sh` on that branch (test OWN-D179-AC-02 fails until they match), then follow the steps above. Minor and major versions are ignored.

Keep to patch releases of one series (7.0.x): `--rollback --apply` puts the previous container, with its image, back on the same data, which mongod allows within a series. A step to another series changes the feature compatibility version and needs its own plan.

If docker is not usable by the application user, the docker parts of checks 4 and 7, the image among them, print NOT RUN with that reason rather than passing.

Tests: `apps/api/test/p10/verify-cli.test.ts` and `apps/api/test/p10/deploy-scripts.test.ts`; `apps/api/test/p10/backup.test.ts` for the backups and check 11; `tools/test/security/image-pin.test.ts` for the image line of check 7. No test runs the check scripts against a real server: the tests check them statically, run the helpers of `lib.sh` with a stub `curl`, run `verify-prod.sh` with nothing behind its address and a stand-in `docker` for the lines of checks 7 (image) and 11, and send smoke's requests to the real application on loopback.

## Backups (R4-BACKUP, OWN-D110)

| Where | What | When |
|---|---|---|
| Server, application user's crontab | `backup/pp-backup.sh --scheduled`: dump and JSON export, encrypted with `age`, into `~/apps/pm/backups/` (mode 700, files 600) | 02:30 server time; a failed run is repeated once after 30 minutes |
| Owner's Mac, launchd agent `local.project-planner.backup-pull` | `mac-pull.sh`: fetches every backup it does not have into `~/Backups/project-planner/`, checks the hashes, and then tells the server how its copies are (OWN-D149, "The copy on the Mac, as the server sees it" below) | 09:00 (or when the Mac wakes) and at login |
| Owner's Mac, by hand | `backup/restore-drill.sh`: restores a backup into a MongoDB made for that one drill, checks it and destroys that MongoDB | monthly, after a migration run and after a change to the backup scripts (OPS-330) |

Nothing here needs root. Each backup is three files, `pp-<UTC time>-<d, w or m>` with `.archive.gz.age` (mongodump), `.json.age` (JSON export) and `.manifest.json`. The manifest is not encrypted, so the Mac can check a copy without the key; it holds counts, ids and hashes. Kept on both sides: 14 daily, 8 weekly (Sunday), 12 monthly (the 1st) (OPS-320; `PP_BACKUP_KEEP_DAILY`, `_WEEKLY`, `_MONTHLY` in the server's env file). Results are in `status/last-run.json` on the server and `status/pull.json` on the Mac.

The owner sees the last good backup in the application under Settings, General, with a warning when it is older than 36 hours or the last run failed (OWN-D133). The application reads `last-run.json` in `~/apps/pm/backups/status`; only if the backups are in another folder, set `PP_STATUS_DIR` in the env file and restart. That line does not check the files themselves; `verify-prod.sh` check 11 does.

### The copy on the Mac, as the server sees it (R3-BACKUPCHECK, OWN-D149)

After every pull, good or bad, `mac-pull.sh` writes one small file, `status/mac-copy.json`, into the server's status folder (`~/apps/pm/backups/status/`), with the same `rsync` over the same ssh access as the pull. Nothing new is opened for it: no key, port, endpoint, token or service. The file holds five members and nothing else: `formatVersion`, `at` (UTC), `result`, `newestSet` and `sets`. It holds no message, path, host or user name, hash or key.

| `result` | Meaning, about the copies **on the Mac** |
|---|---|
| `ok` | every set the Mac holds matched its manifest |
| `quarantined` | at least one copy failed its check and was moved to `quarantine/` on the Mac |
| `pull_failed` | the pull itself did not complete (the server was not reached, a copy broke off, or the Mac's retention failed) |

A stale or failed backup **on the server** is not in the report: the pull still ends 1 and says so in the Mac's log and `status/pull.json`, but the server knows that about itself.

The application does not show this report: Settings names the server's own last backup only (owner 2026-12-30). The report is read by `verify-prod.sh` check 11, as a second line; the API still returns it to the owner (`macCopy` of `system.backupStatus` and `system.status`).

- **What the owner must do, once:** on the Mac, in the repository, `bash deploy/backup/mac-setup.sh` (no options; the saved settings are used and the key is kept). launchd runs an installed copy of the pull script, so until this is done the Mac does not report and check 11 warns that it has not reported yet. Nothing changes on the server: the application user's ssh login that the pull uses may already write that folder.
- **If that ssh login is ever restricted** (a forced command or `rrsync -ro` in `authorized_keys`), the report can no longer be written; the pull still works and logs `NOTE    mac-pull: the report could not be sent to the server`. The narrowest thing to allow then is a write of the single file `mac-copy.json` in `~/apps/pm/backups/status/`. Do not widen the login for it.
- **It is a statement by the Mac, not a proof.** The server cannot look at the Mac. Whoever controls the server, or the Mac's ssh login, can write a report that says `ok`. The Mac's own log (`~/Library/Logs/project-planner-backup.log`) and `~/Backups/project-planner/status/pull.json` are the authority on the copies; the line of check 11 is a reminder to look, and a restore drill is the only proof that a copy restores.
- **The server reads the file as untrusted input**, on request only: at most 1024 bytes, exactly the five members, the set-name pattern, no time more than 5 minutes in the future, and a newest set that this server itself made (in the backup folder or named as a good backup in `last-run.json` or `history.jsonl`). A link is not followed. Anything else reads "The Mac's report cannot be read.", never as good. The file is never executed and never changes what the server does.
- **A report cannot weaken the Mac or the key:** it travels from the Mac to the server only, the server still holds no credential for the Mac, and the private key is not read by the pull.

### Install, once

1. **Mac:** `brew install age`, then in the repository `bash deploy/backup/mac-setup.sh --key-only`. The last line it prints is `PP_BACKUP_AGE_RECIPIENT=age1...`, the public key.
2. **Deploy** this release (`deploy/deploy.sh`), so the scripts are in `~/apps/pm/app/deploy/backup/`.
3. **Server:** add that line to `~/apps/pm/.env` (mode 600). The application does not read it; no restart is needed.
4. **Server:** `bash ~/apps/pm/app/deploy/backup/install-server.sh --dry-run`, read it, then run it without `--dry-run`. It shows the server's time zone; if that is not UTC, give 02:30 UTC in local time with `--schedule`.
5. **Server:** `bash ~/apps/pm/app/deploy/backup/pp-backup.sh` makes the first backup. Expect `PASS`.
6. **Mac:** `bash deploy/backup/mac-setup.sh --ssh-target <user>@<host>` installs the agent, which pulls at once. ssh must work without a question (`ssh -o BatchMode=yes <user>@<host> true`). The log is `~/Library/Logs/project-planner-backup.log`.
7. **Server:** `verify-prod.sh`; check 11 is PASS.
8. **Server, the next morning:** `~/apps/pm/backups/backup.log` has the 02:30 run with `PASS`, and check 11 is still PASS. This is the first proof that cron runs it.
9. **Mac:** the first drill, by the steps of "The drill" below. Until a drill has passed, no real backup is proved to restore.

Repeat step 6 after a change to `mac-pull.sh`, `common.sh`, `backup-lib.mjs` or `scripts/lib.sh`: launchd may not read `~/Documents`, so the agent runs an installed copy in `~/.local/share/project-planner/`. **The release with R3-BACKUPCHECK (OWN-D149) is such a change:** run `bash deploy/backup/mac-setup.sh` on the Mac once after it, or the Mac does not report its copies to the server.

Before an upgrade: `pp-backup.sh --label pre-upgrade`.

### The drill (OPS-330, OWN-D118)

**When:** monthly, and after every migration run and every change to the backup scripts (OPS-330).

**Where:** a real backup is drilled on the owner's Mac only. The key stays in the login Keychain and is never on the server (OPS-311), so the script refuses a production backup there. The owner runs the drill, not an agent.

**How:** the script starts its own MongoDB in a container `pp-drill-<UTC time>-<process id>`, and removes it with all its data when the drill ends. The data is in the container's memory only. The dev MongoDB (`pp-mongo-1`) is not used and need not run.

On the Mac, in the repository's `app` folder:

1. Find the release that made the backup: `"schemaVersion"` in the newest `~/Backups/project-planner/pp-*.manifest.json` is the number of its last migration. If the last file in `apps/api/migrations/` has the same number, go to step 2. If not, item 4 (validators) would fail: check out that release, but keep the drill scripts of `main`:

   ```
   git switch --detach <release>
   git checkout main -- deploy/backup deploy/scripts
   ```
   After the drill, undo it: `git restore --source=HEAD --staged --worktree deploy/backup deploy/scripts`, then `git switch main`. Never drill a real backup with a script that asks for `PP_DRILL_MONGODB_URI`: that is the older one, which restores into the dev MongoDB and leaves copies in its oplog.
2. Start Docker Desktop if it is not running, and check that no earlier drill left its MongoDB behind. This prints nothing:

   ```
   docker ps -a --filter name=pp-drill- --format '{{.Names}}'
   ```
   If it prints a name and no drill is running, remove it: `docker rm -f -v <name>`. The drill refuses to start until that is done.
3. Run the drill on the newest backup. Once a quarter, use the oldest monthly one instead: add `--backup <its name, ending in -m>`.

   ```
   bash deploy/backup/restore-drill.sh
   ```
   macOS may ask for the Keychain. Leave the window open until the last line.
4. Expect `pp verify: PASS (17 passed, 0 failed, 2 not run)` and, as the last line, `PASS    restore-drill: <backup name> restores and passes; the drill's MongoDB is destroyed with its data`. The two items not run are golden parity (test suite only) and item 8, which needs the live database.
5. Repeat the command of step 2. It prints nothing.
6. The last line of `~/Backups/project-planner/status/drills.jsonl` is the record of the drill. It ends with `"scratch":"destroyed"`.

**How it ends.** After a success, a failed check, a failed restore, a wrong key, Ctrl-C, a closed window or a `kill`, the script removes the container, asks Docker whether it is gone, and records the result with `"scratch":"destroyed"`. (A `kill` of the script alone takes effect when the current step ends.) If the removal fails, the drill fails, and the script prints and records `NOT DESTROYED` with the command to run. `kill -9` cannot be caught: the container keeps running, with the decrypted plan, and there is no record. Run step 2 after one. After a power loss or a stop of Docker the data is gone, because it was in memory; run step 2 for the container itself.

**What stays on the Mac after a drill:** the encrypted files, their manifests and the drill record. The script writes no decrypted data, no key and no password to a file. (While a drill runs, macOS itself may write memory of Docker's virtual machine to its swap file.)

**The container:** the image pinned as `MONGO_IMAGE` in `scripts/lib.sh`, the same as in `compose.dev.yaml`; 1 GB of memory at most and a 0.25 GB cache, so that it cannot push out the dev MongoDB; published on a free port of 127.0.0.1 only; a random password for each drill, given to it on standard input and to `pp` in the environment, never as an argument. It is a replica set of one, because `pp verify` reads in a snapshot transaction, which a standalone MongoDB refuses.

**What it refuses (exit 2):** a Docker that is not on this machine or does not answer; a leftover `pp-drill-` container; a missing image (it prints the `docker pull` command); less than 1200 MB of free memory in Docker (stop containers you do not need, or give Docker Desktop more memory); `PP_DRILL_MONGODB_URI` or `--container` with a production backup, so that one never goes into an existing MongoDB; and keeping a production backup on the Mac (`--target-db`). `PP_DRILL_MONGODB_URI`, `--container`, `--identity-file` and `--identity-stdin` are for tests with synthetic data; a recovery also uses them, except `--identity-file`.

### Recovery

The dump holds the application's database only: not MongoDB's users, not `~/apps/pm/.env`.

Before choosing a set, look at the Mac itself: `~/Library/Logs/project-planner-backup.log` and `~/Backups/project-planner/status/pull.json` say which copies passed their check. They are the authority. The line "11 copy on the Mac" of `verify-prod.sh` (OWN-D149) repeats what the Mac last told the server; it is not proof, and a server that is damaged or in other hands can show anything there.

1. Stop the application: `pm2 stop pm-api`.
2. If the damaged database can still be read, keep it: `pp-backup.sh --label before-recovery`.
3. On a new server: install the application, `pm-mongo` and its database user as the first time, write a new `~/apps/pm/.env`, and copy the wanted set from the Mac with `rsync` into `~/apps/pm/backups/`.
4. Deploy the release that made the backup (`schemaVersion` in the manifest is its last migration number).
5. Drop the application's database with `mongosh` as the administrator. The restore replaces the collections in the backup, but would leave any other collection behind.
6. Put the MongoDB administrator's connection in a mode 600 file `~/apps/pm/drill.env` on the new server, and delete the file afterwards. It holds one line, `PP_DRILL_MONGODB_URI='mongodb://...'`: in single quotes, because a shell reads it, and with the user name and password percent-encoded. Then, from the Mac:

   ```
   security find-generic-password -a "$USER" -s pp-backup-age-key -w | ssh <user>@<host> \
     'set -a; . ~/apps/pm/drill.env; set +a; bash ~/apps/pm/app/deploy/backup/restore-drill.sh --identity-stdin --backup <name> --target-db <database name> --i-mean-it'
   ```
   It restores, runs `pp verify` and keeps the database. The key passes through the new server's memory, never its disk: OPS-311 allows a restore host. This is for a real recovery only, never for a drill (OWN-D118).
7. `pm2 start pm-api`, then `smoke.sh` and `verify-prod.sh`. Upgrade to a newer release afterwards, not before.
8. Tell the owner what is lost: everything after the backup's time.

#### The second way: the JSON export (OWN-D133)

Use it only when the dump (`.archive.gz.age`) cannot be restored. `pp import-json` loads the `.json.age` of the same backup and needs no Mongo tools.

Do steps 1 to 5 above, with three differences. Copying the set to the server (step 3) is not needed. In step 4 deploy a release that has `import-json` and whose last migration has the number `schemaVersion` of the manifest; a backup from before migration 0030 has no such release, so only its dump can be restored. And the deploy starts the application, so run `pm2 stop pm-api` again just before step 5 drops the database. Then, instead of step 6, from the Mac:

```
age -d -i <(security find-generic-password -a "$USER" -s pp-backup-age-key -w) ~/Backups/project-planner/<name>.json.age | ssh <user>@<host> \
  'cd ~/apps/pm/app && ~/.nvm/versions/node/v24.24.0/bin/node --env-file=$HOME/apps/pm/.env --import tsx apps/api/cli/pp.ts import-json -'
```

The key stays on the Mac. The decrypted plan goes through the two pipes and ssh into the database, never to a disk. Expect `pp import-json: PASS: <n> documents in <n> collections are in <database>, each equal to the export of <time>`. Then check it on the server, and go on with step 7:

```
cd ~/apps/pm/app && node --env-file=$HOME/apps/pm/.env --import tsx apps/api/cli/pp.ts verify
```

Run `verify` without `--manifest`: the migration records are made anew, so they are not those of the manifest.

- **What it does.** It checks the whole input, runs the migrations (collections, validators, indexes), loads every document with its id, version and dates, then exports the database again and compares. A file name instead of `-` also works, but then the decrypted plan is on a disk: do not do that with a real backup.
- **What the export does not hold:** sessions (everybody signs in again), sign-in throttling, idempotency keys, system events, the migration records, and the password hashes, second factors and recovery codes of accounts. The web password and the API token are in `~/apps/pm/.env`, so signing in works as before.
- **Exit 1, refused, nothing changed:** a database with a document in any collection; an export of another schema version (it names both: deploy the matching release) or format; an input that is empty, cut off or not whole; on a Mac, an export that is not known to be synthetic (OWN-D118: a production copy is never kept there).
- **Exit 1, failed while loading:** the command removes what it loaded, so it can be repeated. If it says `INCOMPLETE`, or if it was interrupted (Ctrl-C, a lost connection), drop the database first and do not start the application.
- **Rights:** the database user needs `readWrite` and `dbAdmin` on the application's database, as the migrations of a deploy do. Without them it answers `Unauthorized`.
- **Exit 2:** bad usage, or `PP_MONGODB_URI` or `PP_MONGODB_DB` is not set. There is no default database, and a key or a connection string is never an argument.

### Limits

- The Mac must be on, logged in and able to reach the server. Missed nights are caught up while the server still has them. Nothing sends an alarm: look at Settings, General in the application (the server's own backup only), at `verify-prod.sh` check 11 and at the Mac's log.
- The server knows about the Mac's copies only what the Mac tells it (OWN-D149). A Mac that is off says nothing, which reads as a warning after 3 days; a report can be false if the server or the Mac's ssh login is in other hands.
- The private key is only in the Mac's login Keychain. If that is lost, no backup can be read. Any program running as the owner on that Mac can ask the Keychain for it.
- A lost server cannot delete the Mac's copies, but someone who controls the server can make false new ones: `age` hides the content, it does not prove who wrote it.
- The dump covers one database without `--oplog`, so writes made during the seconds it runs may be only partly in it.
- The JSON export holds no accounts' passwords or second factors, and is loaded by a build of the same schema version only.
