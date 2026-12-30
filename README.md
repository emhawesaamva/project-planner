# Project Planner

Project Planner is a web app for planning a team's projects. It holds the projects, their milestones and tasks, the people and how much of their time each project gets, and the dependencies between projects. From these it works out when each project will end and how loaded each person is.

Open work is listed in [TODO.md](TODO.md).

## How it works

- **The End date is calculated.** A project has a size (its scope in working days), a start date and people with an allocation. The app divides the work that remains by what those people can give, skipping weekends, holidays and time away. To move an End date you change the scope, the people or the start.
- **Every change shows its effect first.** Before a save, the app previews which End dates and milestones move. Every change can be undone.
- **The screens** are Home, Projects, a page per project, Roadmap, Team, Workload, Dependencies, Quarters, Goals, What if and Settings.
- **An AI assistant can use the plan too.** The same operations are offered over MCP at `/mcp`, with a token that the client reads from the environment variable `PP_API_TOKEN`.

The code is a pnpm workspace:

| Folder | What it holds |
|---|---|
| `packages/schema` | The data model: types, validation and names shared by everything else |
| `packages/engine` | The calculations (End dates, load, plan health); no database, no clock |
| `apps/api` | The server: REST API, MCP endpoint, sign-in, MongoDB storage, migrations, the `pp` command line |
| `apps/web` | The screens, a React app that the server serves once built |
| `e2e` | Browser tests (Playwright) |
| `fixtures` | Made-up plan data for tests; never real data |
| `tools` | Development scripts and the security checks |
| `deploy` | Deploy, backup and server check scripts |
| `docs` | Data files that the security and API checks read |

## Running it

You need Node.js 24 (see `.nvmrc`), Docker, and pnpm through `corepack enable`.

```sh
pnpm install --frozen-lockfile
pnpm setup:env   # once: writes .env.development with random secrets
pnpm dev         # database, API on http://127.0.0.1:3000, web on http://127.0.0.1:5173
```

The development database holds made-up data only. `.env.example` lists every setting.

## Testing it

```sh
pnpm db:up       # the tests need the development database
pnpm test        # unit and API tests (Vitest)
pnpm build && pnpm e2e   # browser tests (once: pnpm exec playwright install chromium)
pnpm typecheck
pnpm lint
pnpm verify      # all of the above, plus the dependency, licence, secret and API drift checks
```

`pnpm e2e:cross` runs a smaller set on Firefox and WebKit.

## Deploying it

A deploy builds the app here, copies it to the server beside the running release, applies migrations, switches over and waits until the new release answers.

1. Make a backup on the server with `deploy/backup/pp-backup.sh`.
2. Run `DEPLOY_HOST=<ssh host> DEPLOY_USER=<login name> DEPLOY_VERIFY_URL=<https address of the site> ./deploy/deploy.sh`. It also runs the checks on the server.
3. To go back to the previous release, run `deploy/scripts/release.sh back` on the server.

The server's address and its secrets are not kept in this repository. The steps in full, backups and recovery are in [deploy/README.md](deploy/README.md).
