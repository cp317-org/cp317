# CP317 — instructions for coding agents

These instructions apply throughout this repository. Follow the developer's current task and explicit constraints, including requests to explain code without executing tests. Keep changes small and tied to the selected story; preserve unrelated work.

## Read before working

- [README.md](README.md): setup, commands, and current deployment limits.
- [CONTRIBUTING.md](CONTRIBUTING.md): Scrum, review workflow, and Definition of Done.
- [docs/sprint-1.md](docs/sprint-1.md): workbook story/task IDs, acceptance gaps, and execution order.
- Inspect the relevant implementation, existing tests, `git status`, and current branch before editing. Do not assume an example in a document is implemented.

The product-backlog workbook is the course record. GitHub issues and PRs hold implementation and review evidence. Preserve the same story/task IDs across both. If the workbook is unavailable, use the checked-in sprint plan and state that you have not verified live workbook status.

## Stack and scope

- Frontend: React, TypeScript, Vite; source in `frontend/src/`.
- Backend: Django 5.2, Django REST Framework, Python 3.12; apps in `backend/`, project configuration in `backend/config/`.
- Database: PostgreSQL 17 through Docker Compose. Use Django models and migrations; keep development and tests on PostgreSQL.
- Dependencies: npm workspaces and root `package-lock.json`; Python direct dependencies in `backend/requirements.in` and the hash-pinned install file `backend/requirements.txt`.

The starter provides local development, a health screen/API, and CI. Notes, application login, AI enhancement, and quizzes still need implementation; inspect the code for subsequent progress. Sprint 1 covers UI-1 notes, UI-7 organization/retrieval, UI-2 AI enhancement, UI-3 quizzes, and BE-1 storage. Community and video features belong to later sprints.

Implement only the assigned slice. For initial product work, establish the schema and note create/save/retrieve path with agreed access rules before building dependent AI and quiz features. Authentication scope must be clarified with the team because the workbook has no explicit authentication story. Do not invent acceptance criteria, dates, owners, or completed work.

## Local setup

Use Node.js 24 (`.nvmrc`), npm 11+, and running Docker with Compose v2. Host Python/PostgreSQL installations are unnecessary for the normal workflow.

```sh
git clone https://github.com/gurshan005/cp317.git
cd cp317
git switch develop
npm ci
npm run dev
```

Run npm commands from the repository root unless stated otherwise. `npm run dev` builds/starts PostgreSQL, Django, and Vite, applying existing migrations before Django starts. It creates an ignored `.env` with a random local Django secret only when missing. Frontend: `http://localhost:5173`; API health: `http://localhost:8000/api/health/`. Source edits reload automatically. Frontend API calls use relative `/api/...` URLs through the Vite proxy. Preserve localhost-only port bindings and keep PostgreSQL off host/public ports.

Keep `.env` private and preserve existing values. Document new settings in `.env.example`. Stop with Ctrl+C; `npm run dev:down` removes containers while retaining database data. Do not delete volumes or use `docker compose down -v` to fix routine setup problems.

## Branches and pull requests

Start from a clean, updated `develop`; reuse the task's branch if already working on it:

```sh
git switch develop
git pull --ff-only
git switch -c feature/UI-1-notetaking
```

Replace the example with the assigned story/task. Use `feature/`, `fix/`, or `chore/` branches as described in CONTRIBUTING. Do not overwrite uncommitted work to switch branches.

Commit the feature, its tests, migrations, and necessary documentation together. Stage only relevant files. Push the working branch and open a PR into `develop`, using the existing PR template:

```sh
git push -u origin HEAD
gh pr create --base develop
```

Use the local GitHub CLI for GitHub operations. The PR needs the linked issue, workbook IDs, acceptance evidence, checks actually run, and remaining limitations. DevOps work absent from the workbook must be identified as additional work, not assigned a fabricated product-story ID.

`main` and `develop` require one teammate's approval and passing `frontend`, `backend`, and `compose` checks. Resolve review conversations and meet the up-to-date branch requirement. Never bypass protection, approve your own change as a teammate, push directly to shared branches, or force-push shared history. Report missing/pending checks honestly. Release promotion is a reviewed `develop` → `main` PR with a regular merge; merging does not currently deploy anything.

## Tests: location and behavior

Follow existing frameworks; no end-to-end browser test runner is installed.

| Code under test | Where tests belong | Existing example / tool |
| --- | --- | --- |
| React UI | Beside the component as `*.test.tsx` | `frontend/src/App.test.tsx`; Vitest + React Testing Library |
| Django APIs/models | In their app's `tests.py`; split into a `tests/` package only when needed | `backend/core/tests.py`; Django `TestCase`, DRF `APIClient` or `APITestCase` |
| Node setup scripts | `scripts/*.test.mjs` | `scripts/environment.test.mjs`; Node's test runner |

For a new notes feature, reasonable destinations are `backend/notes/tests.py` and `frontend/src/features/notes/NoteEditor.test.tsx`. These are proposed paths, not existing features. Register a new Django app in `INSTALLED_APPS`. If splitting `tests.py` into a package, use `tests/__init__.py` and `test_*.py` files; remove the old conflicting `tests.py`.

Write tests around agreed behavior: arrange realistic inputs, perform an action, assert an observable result. Use descriptive names such as `test_user_can_save_and_retrieve_own_note`. Cover an important failure or access restriction as well as success. Avoid tests that only repeat implementation details or assert a mock's own return value.

For **saving a note**, translate the agreed API contract into these checks:

1. Backend: authenticate a test user, POST valid title/Markdown, assert the agreed success status (normally 201), inspect the actual saved database row, then GET it and check its content. Derive ownership from the authenticated user, not a client-supplied owner ID.
2. Backend: invalid input produces a validation error without creating a row; anonymous access is rejected; another user cannot list, retrieve, edit, or delete the note or transfer its ownership. After a rejected write, verify the original data is unchanged.
3. Frontend: render the editor, find inputs/buttons by accessible label or role, enter content, save, and await visible success. Verify the request URL/method/payload and the resulting UI using a stubbed network response.
4. Frontend: a failed save keeps the entered content and shows a useful error/retry state. Test loading behavior and safe Markdown rendering with an XSS payload when implementing the preview.

Use the real isolated PostgreSQL test database for CRUD tests; do not mock persistence when claiming that saving works. Mock external AI calls and browser network requests for deterministic unit/component tests. Cover AI timeouts/errors and quiz validation/ownership when those features are implemented; tests must not make paid provider calls.

`force_authenticate` is useful for API behavior tests but bypasses login and CSRF. Add separate authentication/CSRF coverage when implementing those flows. A mocked frontend test does not prove the API works; a database test does not prove data survives container recreation. Record an integrated local acceptance check and, for persistence work, a separate safe restart/retrieval check using disposable test records.

## Validation and migrations

Choose checks relevant to the change; the full pre-PR commands are:

| Command from repo root | What it verifies |
| --- | --- |
| `npm run typecheck` | Frontend TypeScript correctness |
| `npm test` | Node setup tests and frontend Vitest tests |
| `npm run build` | Frontend type checking and production bundle; does not build/deploy the backend |
| `npm run test:backend` | Django tests in Docker against an isolated test database; requires the local environment/Docker |

With the development stack running, generate and apply schema changes using:

```sh
docker compose exec backend python manage.py makemigrations
docker compose exec backend python manage.py migrate
```

Commit migrations with model changes. CI also checks for missing migrations and boots the Compose stack. There is no `npm run lint` command. For documentation-only changes, inspect links/commands and run `git diff --check`; do not run the application suite unnecessarily. If asked not to execute tests/builds, respect that and state they were not run. Never claim local results or remote CI success without evidence.

## Security and dependencies

- Keep DRF's authenticated-by-default posture. Enforce per-user querysets/object permissions on the backend; hiding another user's data in React is insufficient. Preserve session CSRF protections. The health endpoint is intentionally public.
- Validate API inputs. Treat Markdown and AI output as untrusted; do not render raw HTML without an explicitly safe rendering approach and tests.
- Keep provider keys on the backend. Never place secrets in `VITE_*`, source, fixtures, logs, or PRs. Use synthetic test data and keep real user content out of development/CI.
- Reuse installed packages and existing patterns. Add dependencies only for the assigned work and explain the need/setup/cost in the PR. Update the applicable manifest and lock/install file together; preserve Python hashes and existing dependency security policies. Do not change package managers or upgrade unrelated packages.
- Preserve ignored local course documents and generated artifacts. Do not commit `.env`, `node_modules`, build output, database dumps, or credentials.
- The intended hosting direction is a rented VPS, not AWS. Deployment is separate planned work: no VPS, HTTPS, staging, backups, or production release automation is provisioned by this starter. Do not expose `npm run dev` publicly or buy/provision infrastructure as part of an unrelated feature.

## Scrum and handoff

Follow CONTRIBUTING's ceremonies and Definition of Done: plan the Sprint Goal/capacity/owners, inspect progress in a daily Scrum of at most 15 minutes, refine work, demonstrate the increment at review, and record an owned improvement at the retrospective. Keep story points separate from ideal hours. Additional infrastructure/testing work affects capacity and must be recorded.

Use real evidence for workbook/GitHub status and course blog entries. A merged PR or generated code alone does not make a story Done. Human review, acceptance criteria, relevant automated checks, integrated behavior, and documentation must be satisfied; report staging as unavailable until it exists. Do not invent meeting attendance, time spent, test results, or Product Owner acceptance.

Finish each task with the changed behavior/files, story/task reference, checks actually performed, and any remaining blocker or limitation. Keep this guide and linked docs accurate when the workflow changes.

## Example teammate request

> Read AGENTS.md, CONTRIBUTING.md, and docs/sprint-1.md. Work on UI-1.1's note-saving slice on a feature branch from develop. Inspect the current code, identify any missing acceptance or authentication decisions, implement the agreed frontend/API/database behavior, and add colocated tests for successful saving, failed saves, and ownership. Report validation evidence and prepare a PR into develop. Keep other sprint features out of scope.
