# Restaurant Solution

A Next.js App Router application for Phase 1 dine-in service and feedback. The home page provides a startup check. The scaffold runs without external accounts or environment variables.

## Run locally

Install the Node.js version in `.nvmrc` (24.6.0 with npm 11.5.1). With nvm installed, run these commands from the repository root.

```sh
nvm install
nvm use
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000).

## Project checks

| Command | Purpose |
| --- | --- |
| `npm run lint` | Lint application and test code with Biome. |
| `npm run typecheck` | Generate Next.js route types and check TypeScript. |
| `npm test` | Run the Node.js test suite, including VEN-02 staff access. |
| `npm run build` | Build the production application. |
| `npm start` | Serve the production build locally. |

GitHub Actions installs with `npm ci`, runs the checks, starts the production server and checks the home page for pushes and pull requests targeting `main` or `develop`.

## Working on a feature

Read [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md) for the next PRD task. The requirements and contracts live in [DOC](DOC/). App Router pages and route handlers belong under `src/app/`, server-side logic under `src/server/`, and automated tests under `test/`.

Start each feature branch from the latest `develop`. Open its pull request against `develop` and update the tracker with acceptance checks and test evidence. For release, freeze the candidate, complete QA against that revision, then merge `develop` into `main` through a release pull request.
