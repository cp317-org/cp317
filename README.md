# Group 12 Education Platform

CP317 web application for Markdown notes, AI note enhancement, quizzes, and later community and video features.

This project uses React, Vite, and TypeScript for the frontend; Django 5.2 and Django REST Framework for the backend; and PostgreSQL for data. The Sprint 1 frontend supports Markdown notes, a searchable library, AI conversation, and saved practice quizzes. The backend provides session authentication, owned Markdown notes, saved quizzes, and callable Gemini chat/quiz services. The core application is [deployed on AWS](https://production.d3j5now5dnu5kv.amplifyapp.com); live Gemini features remain deferred until the backend key and model are supplied.

## Try the frontend MVP

```sh
npm ci
npm run dev:frontend
```

Open http://localhost:5173. **Browser demo** works without Docker: create/edit/save notes, preview Markdown, ask sample AI questions, and generate/save/reopen sample quizzes. Saved demo data stays in this browser; it is not cloud storage. Switch to **Account workspace** to sign in and use the backend. It never uploads demo data automatically. Production builds open at sign-in and do not show the demo selector.

The [documentation folder](documentation/README.md) contains the team guides and a downloadable [plain-text file tree](documentation/file-tree.txt).

Backend developers: start with [the backend structure and request trees](documentation/backend-plan.md#file-tree-and-responsibility-boundaries) and the surrounding schema/API documentation. Use [the frontend API contract](documentation/frontend-api.md) for exact integration shapes and behavior. Run the full stack below when testing Django integration. See the [production runbook](documentation/deployment.md) for deployment evidence and the remaining real-Gemini verification.

The frontend adds `react-markdown` to render Markdown safely without injecting HTML. It installs through the existing npm workspace, requires no extra service or provider key, and is bundled into the static build. Raw HTML and remote images are disabled.

## Start locally

Install **Node.js 24** and **Docker with Compose v2**. Keep Docker running. Node packages and containers are installed locally; no VPS is needed to develop.

Clone the repository and start the development branch:

```sh
git clone https://github.com/cp317-org/cp317.git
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

Use the superuser to create ordinary student accounts in `/admin/`, then choose **Account workspace** in Studyspace and sign in. Students do not need staff access. Accounts are created explicitly; startup does not create a default administrator. If an earlier version created an `admin` account, reset its password with `docker compose exec backend python manage.py changepassword admin` before sharing the environment.

Optional AI: set `GEMINI_API_KEY` and `GEMINI_MODEL` in the **repository-root `.env`** (beside `compose.yaml`), then recreate the backend with `docker compose up -d --force-recreate backend`. No key is needed for notes or saved quizzes. Never put the key in a `VITE_` variable. See the [deployment and Gemini handoff](documentation/deployment.md).

Compose waits for API readiness once at startup and then stops checking it. The API workspace also checks once when opened; later checks use **Check connection** / **Retry connection**. For a manual terminal check, run `curl --fail http://localhost:8000/api/health/`. There is no recurring API health polling.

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

## Working together

Start a short feature branch from an up-to-date `develop`, for example `feature/UI-1-notetaking`. Open its pull request against `develop`. Promote reviewed, tested changes from `develop` to `main` through a separate pull request.

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the Scrum workflow and Definition of Done, and [documentation/sprint-1.md](documentation/sprint-1.md) for the current backlog and missing infrastructure work.

## Deployment boundary

The frontend build output is **`frontend/dist`**, generated by `npm ci` then `npm run build` from the repository root. The root [`amplify.yml`](amplify.yml) configures this npm workspace for AWS Amplify. Keep generated `dist` files out of Git.

`compose.yaml` remains the local development setup. Production uses [`compose.production.yaml`](compose.production.yaml): Amplify serves the frontend, while Lightsail runs Caddy HTTPS, Django/Gunicorn, and private PostgreSQL. [`scripts/production.sh`](scripts/production.sh) provides deployment, backup, restore verification, and status commands. Follow the [production runbook](documentation/deployment.md) for the configured resources, release procedure, and outstanding acceptance checks. Gemini activation is deferred until its backend key and model are supplied.
