# Group 12 Education Platform

CP317 web application for Markdown notes, AI study support, practice quizzes, communities, and discussion resources.

This project uses React, Vite, and TypeScript for the frontend; Django 5.2 and Django REST Framework for the backend; and PostgreSQL for data. The application supports account registration and sign-in, private notes and saved quizzes, persistent public/private communities, memberships, threaded discussions, reporting and moderation, and Markdown/PDF resource sharing. Gemini chat and quiz services run on the backend with validation, deadlines, and capacity limits.

An earlier core release is [deployed on AWS](https://production.d3j5now5dnu5kv.amplifyapp.com). The Sprint 2 changes from [PR #13](https://github.com/cp317-org/cp317/pull/13) are merged into `develop` at `4795c45`. Deployment and hosted acceptance are tracked separately in the [Sprint 2 acceptance record](documentation/sprint-2-acceptance.md); the live link alone does not establish which release is running. See [Sprint 2 readiness](documentation/sprint-2-readiness.md) for the implementation review and retained test evidence.

## Try the frontend MVP

```sh
npm ci
npm run dev:frontend
```

Open http://localhost:5173. **Browser demo** works without Docker: create/edit/save notes, preview Markdown, ask sample AI questions, and generate/save/reopen sample quizzes. Saved demo data stays in this browser; it is not cloud storage. Switch to **Account workspace** to sign in and use the backend. It never uploads demo data automatically. Production builds open at sign-in and do not show the demo selector.

The [documentation folder](documentation/README.md) contains the team guides and a downloadable [plain-text file tree](documentation/file-tree.txt).

Backend developers: start with [the backend structure and request trees](documentation/backend-plan.md#file-tree-and-responsibility-boundaries) and the surrounding schema/API documentation. Use [the frontend API contract](documentation/frontend-api.md) for exact integration shapes and behavior. Run the full stack below when testing Django integration. See the [production runbook](documentation/deployment.md) for deployment evidence and the remaining real-Gemini verification.

The frontend adds `react-markdown` to render Markdown safely without injecting HTML. It installs through the existing npm workspace, requires no extra service or provider key, and is bundled into the static build. Raw HTML and remote images are disabled.

## Ask about a note on the hosted site

Sign in with your existing Studyspace account, save a note, and open **Study tools → Ask AI**. When the server enables shared Gemini, select **Summarize this note**, or type a question and choose **Send message**. Your saved note and question go through Studyspace to Google Gemini. The answer appears in Studyspace, where you can ask a follow-up. Open **Practice quiz → Generate quiz** to practice the same note, check your answers, and save the quiz. Studyspace supplies the Gemini key on the server. Your Studyspace sign-in is all you need.

The frontend enables this flow when the signed-in response from `GET /api/chatgpt/config/` includes `"shared_gemini": true`. If Studyspace cannot check the AI service, choose **Retry study tools**. On older hosted deployments, **Copy note and question** and **Open ChatGPT** let you paste your saved note title, content, and question into a separate ChatGPT conversation. Answers and follow-ups appear there. If your browser blocks clipboard access, select and copy the text shown in Studyspace.

## Create a study video

Save a note, then open **Study tools → Video** to preview its animated recap. Select **Generate video** to play the finished video right in Studyspace. Use the player to pause, seek, or replay it. The download button saves the same MP4 or WebM file. Export uses Remotion in the browser and produces a silent 960 × 540 video. The preview and download use the same scenes. Long notes contribute up to five highlights. Students who have connected a personal ChatGPT plan can optionally choose **Draft script with ChatGPT** to send their note for a rewritten script before exporting.

Eligible projects can use Remotion's free license. For a company deployment that requires a paid license, set the public renderer key in `VITE_REMOTION_LICENSE_KEY` when building the frontend. [Remotion licensing](https://github.com/remotion-dev/remotion/blob/v4.0.545/LICENSE.md) · [Public license keys](https://www.remotion.dev/docs/options/license-key)

## Start locally

Install **Node.js 24** and **Docker with Compose v2**. Keep Docker running. Node packages and containers are installed locally; no VPS is needed to develop.

Clone the repository and switch to `develop`, the team's current integration branch. `main` records reviewed release candidates and may contain an older version:

```sh
git clone https://github.com/cp317-org/cp317.git
cd cp317
git switch develop
npm ci
npm run dev
```

Use the actual cloned directory name if it differs from `cp317`.

For an existing clone, first check `git status -sb` and preserve any uncommitted work. With a clean working tree, update the shared version:

```sh
git fetch origin
git switch develop
git pull --ff-only origin develop
```

`git pull` updates the current branch; it does not switch branches. If the fast-forward fails, inspect the local commits with a teammate before merging or rebasing. Keep the existing `.env`, matching encryption key and database volume.

The first start builds the containers, installs their dependencies, and creates an ignored `.env` from `.env.example` with random local Django and API-key encryption secrets. Later starts reuse them without changing existing configuration. Keep `.env` private; commit changes to `.env.example` when the team needs a new setting.

| Your setup | What to run |
| --- | --- |
| Fresh local clone with a new database | `npm ci`, then `npm run dev`; local secrets are generated once. |
| Existing local `.env` without an encryption-key setting | `npm run setup:keys`, then `npm run dev`. The setup checks for encrypted database records before adding a key and never replaces an existing assignment. |
| Production | Supply the existing matching key through a private runtime file, or retain the private-environment method. Follow the [production key instructions](documentation/aws-handoff.md#production-key-delivery). |

GitHub Actions secrets are available only to workflows that explicitly use them. They do not arrive in a clone or configure local Docker. The current CI uses disposable test configuration and needs no production key. Keep production secrets out of source, Docker build arguments, images and frontend variables; see [GitHub and Docker secret handling](documentation/aws-handoff.md#github-actions-secrets).

If this clone will reuse an existing Docker database volume, restore its previous private `.env` or matching encryption key before starting. With `.env` missing, setup refuses to generate secrets when it finds the existing local `cp317` database volume. A fresh clone does not make encrypted records compatible with a new key.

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

Startup, shutdown and backend tests use the same explicit local Compose file and project. They ignore inherited Compose-file overrides and reject remote Docker contexts. Shutdown and tests require the existing `.env`; they do not generate or replace secrets.

PostgreSQL data lives in a Docker volume. Do not use `docker compose down -v` unless you intend to erase that local database.

If a port is already in use, change `FRONTEND_PORT` or `BACKEND_PORT` in `.env` and restart the stack. If the frontend port changes, update `DJANGO_CSRF_TRUSTED_ORIGINS` to match the new frontend addresses as well. The URLs above use the default ports.

## Database work

With the stack running:

```sh
docker compose exec backend python manage.py makemigrations
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py createsuperuser
```

Choose **Account workspace**, then **Create one** on the sign-in page to register an ordinary student account. A superuser can also manage accounts through `/admin/`. Students do not need staff access. Accounts are created explicitly; startup does not create a default administrator. If an earlier version created an `admin` account, reset its password with `docker compose exec backend python manage.py changepassword admin` before sharing the environment.

Optional AI: set `GEMINI_MODEL` in the **repository-root `.env`** (beside `compose.yaml`), then stop the running development command with `Ctrl+C` and restart `npm run dev`. Signed-in students can save a personal Gemini key under **API keys** (`/keys`). An optional `GEMINI_API_KEY` supplies the server fallback only when a student has no saved key. No key is needed for notes, saved quizzes, communities, or file sharing. `GEMINI_TIMEOUT_SECONDS` defaults to 60; at most two provider operations run concurrently per backend process. Never put the key in a `VITE_` variable. See the [deployment and Gemini handoff](documentation/deployment.md).

Existing local installations also need a unique `LOCAL_KEK_B64` before saving personal keys. Use `npm run setup:keys` to add the setting safely if absent. Keep `.env` owned by you with mode `0600` (`chmod 600 .env`). The helper starts the local database, builds the backend check image and reads the database without running migrations; the database remains running afterward. Existing assignments, including empty or placeholder values, are preserved for manual review. If the check finds encrypted records, recover their matching key instead of generating a replacement. Preserve the value across restarts and keep a recovery copy separate from database backups. The [key setup and recovery instructions](documentation/aws-handoff.md#private-backend-configuration-and-preflight) explain both local and production choices.

Resources use private local files under `backend/media/` in development. Only metadata is stored in PostgreSQL. Uploads accept UTF-8 `.md` and PDF-signature `.pdf` files up to 10 MiB; downloads require access to the containing discussion. Production uses a private S3 bucket in `us-east-2`, configured separately as described in the [runbook](documentation/deployment.md#sprint-2-release-gates). Uploaded files are attachments and are not sent to Gemini.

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

CI runs on all branch pushes and reports three checks: `frontend`, `backend`, and `compose`. It also validates production configuration, upgrades an older schema, and verifies backups using disposable PostgreSQL databases. Frontend validation includes strict TypeScript checking, tests, and a production build. There is no separate lint command in this starter.

## Working together

Start a short feature branch from an up-to-date `develop`, for example `feature/UI-1-notetaking`. Open its pull request against `develop`. Promote reviewed, tested changes from `develop` to `main` through a separate pull request.

Read [CONTRIBUTING.md](CONTRIBUTING.md) for the Scrum workflow and Definition of Done, and [Sprint 2 readiness](documentation/sprint-2-readiness.md) for current findings and release gates. The [Sprint 1 plan](documentation/sprint-1.md) remains a historical scope record.

## Prepare a release

Run `npm run check:release` with Node 24+, Python 3.12, and Docker. If `python3` is another version, set `CP317_CHECKS_PYTHON` to a Python 3.12 executable. It validates the application, production configuration, private-storage template, migrations, and backup recovery using disposable local services. It does not load production credentials or contact AWS/Gemini.

After committing reviewed changes, run `npm run package:release`. The package contains the exact committed source, its frontend build, a checksum manifest, and the [AWS handoff](documentation/aws-handoff.md). The handoff provides private configuration, preflight, deployment, and two-account HTTP smoke commands. Live cloud acceptance remains separate.

Production `deploy` also checks the candidate encryption key against every existing stored user-key record after the database starts, before backup, migrations or application updates. A wrong key, corrupt record or database error stops deployment without changing those records. Offline `preflight` remains a configuration check and cannot establish this database compatibility.

For configuration changes on an existing release, use `scripts/production.sh restart-backend` with the same private environment and optional `CP317_KEK_FILE` path. It checks configuration and stored-key compatibility before recreating the backend; failed checks leave the current container running. Add `--require-ai` when enabling Gemini. Follow the runbook commands so the selected key-file mount is retained.

## Deployment boundary

The frontend build output is **`frontend/dist`**, generated by `npm ci` then `npm run build` from the repository root. The root [`amplify.yml`](amplify.yml) configures this npm workspace for AWS Amplify. Keep generated `dist` files out of Git.

`compose.yaml` remains the local development setup. Production uses [`compose.production.yaml`](compose.production.yaml): Amplify serves the frontend, while Lightsail runs Caddy HTTPS, Django/Gunicorn, and private PostgreSQL. [`scripts/production.sh`](scripts/production.sh) provides deployment, checked backend restarts, backup, restore verification, and status commands. Follow the [production runbook](documentation/deployment.md) for the configured resources, release procedure, and outstanding acceptance checks. Gemini activation is deferred until its backend key and model are supplied.
