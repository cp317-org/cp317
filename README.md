# Group 12 Education Platform

CP317 web application for Markdown notes, AI note enhancement, quizzes, and later community and video features.

This starter uses React, Vite, and TypeScript for the frontend; Django 5.2 and Django REST Framework for the backend; and PostgreSQL for data. It currently provides a development environment and an API health endpoint. Notes, authentication, AI, and quizzes still need implementation.

## Start locally

Install **Node.js 24** and **Docker with Compose v2**. Keep Docker running. Node packages and containers are installed locally; no VPS is needed to develop.

Clone the repository and start the development branch:

```sh
git clone https://github.com/gurshan005/cp317.git
cd cp317
git switch develop
npm ci
npm run dev
```

Use the actual cloned directory name if it differs from `cp317`.

The first start builds the containers, installs their dependencies, and creates an ignored `.env` from `.env.example` with a random local Django secret. Later starts reuse it. Keep `.env` private; commit changes to `.env.example` when the team needs a new setting.

| Service | Local address |
| --- | --- |
| Frontend | http://localhost:5173 |
| API health | http://localhost:8000/api/health/ |
| Django admin | http://localhost:8000/admin/ |

Edit files in `frontend/` or `backend/` with your usual editor. The development servers reload when source files change. Database schema changes also need a migration. Local service ports bind to `127.0.0.1`; other computers cannot connect directly.

Press `Ctrl+C` to stop the running development services. To remove the stopped containers without deleting database data:

```sh
npm run dev:down
```

PostgreSQL data lives in a Docker volume. Do not use `docker compose down -v` unless you intend to erase that local database.

If a port is already in use, change `FRONTEND_PORT` or `BACKEND_PORT` in `.env` and restart the stack. If the frontend port changes, update `DJANGO_CSRF_TRUSTED_ORIGINS` to match the new frontend addresses as well. The URLs above use the default ports.

## Database work

With the stack running:

```sh
docker compose exec backend python manage.py makemigrations
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py createsuperuser
```

Commit model changes together with their migration files. A superuser is optional for local admin access; do not share its password or use production data locally.

## Before a pull request

```sh
npm run typecheck
npm test
npm run build
npm run test:backend
```

The backend tests use Docker. Include relevant manual acceptance checks in the pull request as well as automated results.

CI reports three checks: `frontend`, `backend`, and `compose`. Frontend validation includes strict TypeScript checking, tests, and a production build. There is no separate lint command in this starter.

Pushes to `main`/`develop` and pull requests targeting either branch trigger CI automatically. Maintainers can also run the same checks through the local GitHub CLI:

```sh
gh workflow run ci.yml --repo gurshan005/cp317 --ref develop
gh run list --repo gurshan005/cp317 --workflow ci.yml --limit 5
```

Use a branch containing the manual trigger when choosing `--ref`. Check the reported run's result; an accepted dispatch alone does not mean validation passed.

## Working together

Start a short feature branch from an up-to-date `develop`, for example `feature/UI-1-notetaking`. Open its pull request against `develop`. Promote reviewed, tested changes from `develop` to `main` through a separate pull request.

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the Scrum workflow and Definition of Done, and [docs/sprint-1.md](docs/sprint-1.md) for the current backlog and missing infrastructure work.

## Deployment boundary

This setup is for local development. A staging environment, production VPS, domain, HTTPS configuration, deployment credentials, backups, and production release automation have not been provisioned. `npm run dev` is not the production serving command. Deployment work must be planned and verified before exposing the application publicly.
