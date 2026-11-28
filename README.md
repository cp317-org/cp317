# Group 12 Education Platform

CP317 web application for Markdown notes, AI study support, practice quizzes, communities, and discussion resources.

This project uses React, Vite, and TypeScript for the frontend; Django 5.2 and Django REST Framework for the backend; and PostgreSQL for data. The application supports account registration and sign-in, private notes and saved quizzes, persistent public/private communities, memberships, threaded discussions, reporting and moderation, and Markdown/PDF resource sharing. The backend uses Amazon Bedrock for note chat and quiz generation, with validation, deadlines and capacity limits.

An earlier core release is [deployed on AWS](https://production.d3j5now5dnu5kv.amplifyapp.com). The Sprint 2 changes are under review in [PR #13](https://github.com/cp317-org/cp317/pull/13); the live link does not establish that those features are deployed. See [Sprint 2 readiness](documentation/sprint-2-readiness.md) for code evidence, validation, and the remaining cloud checks.

## Try the frontend MVP

```sh
npm ci
npm run dev:frontend
```

Open http://localhost:5173. **Browser demo** works without Docker: create/edit/save notes, preview Markdown, ask sample AI questions, and generate/save/reopen sample quizzes. Saved demo data stays in this browser; it is not cloud storage. Switch to **Account workspace** to sign in and use the backend. It never uploads demo data automatically. Production builds open at sign-in and do not show the demo selector.

The [documentation folder](documentation/README.md) contains the team guides and a downloadable [plain-text file tree](documentation/file-tree.txt).

Backend developers: start with [the backend structure and request trees](documentation/backend-plan.md#file-tree-and-responsibility-boundaries) and the surrounding schema/API documentation. Use [the frontend API contract](documentation/frontend-api.md) for exact integration shapes and behavior. Run the full stack below when testing Django integration. See the [production runbook](documentation/deployment.md) for deployment evidence and the Bedrock rollout and verification.

The frontend adds `react-markdown` to render Markdown safely without injecting HTML. It installs through the existing npm workspace, requires no extra service or provider key, and is bundled into the static build. Raw HTML and remote images are disabled.

## Personal ChatGPT plans

With an approved Studyspace registration, a signed-in student can choose **Continue with ChatGPT** in Study tools. Summaries, questions and practice quizzes then use that student's plan. The tab keeps the short-lived grant in memory. Opening a new tab, reloading, or reaching expiry requires connecting again. Students can disconnect in Study tools and manage access in [ChatGPT usage settings](https://chatgpt.com/settings/usage).

Deploy the Django OAuth endpoints and their database migration along with the matching frontend. Configure the backend using the client ID, token authentication method and optional client secret supplied for Studyspace. Use the exact registered frontend callback ending in `/auth/openai/callback.html`. See [the production environment example](infra/production.env.example) for the setting names and [OpenAI's website registration guide](https://developers.openai.com/siwc/request-client-id) for enrollment. Request the **Sign in and ChatGPT plan use for AI requests** capability. Keep client secrets in the private backend environment.

To check a live registration, sign in to Studyspace, save a note with the text “In this example, a blue token counts as three points,” connect the test user's plan, and ask “How many points does a blue token count for?” The response should say three. Check the connected app in ChatGPT usage settings, then disconnect in Studyspace.

### Pair a personal installation on your Mac

Start the API and frontend on loopback with a local database and a private study workspace. The frontend must bind to the literal address `127.0.0.1`. Configure these values in the **local Django process** before running migrations and starting it:

```sh
export DJANGO_DEBUG=true
export STUDYSPACE_LOCAL_CHATGPT=1
export STUDYSPACE_LOCAL_ORIGIN=http://127.0.0.1:15173
export STUDYSPACE_LOCAL_STATE_DIR="$HOME/.studyspace/chatgpt"
```

Use the matching Vite frontend and route its `/api` proxy to the local Django server. In the account workspace, choose **Pair this Mac**, copy the Studyspace code, then open the pairing page. Enter the code there and complete OpenAI consent. A successful first sign-in registers Studyspace for the selected ChatGPT workspace. The host identifier stays in the private state directory, and the app stores the issued client ID and verified subject for that local Studyspace user. The tab holds the short-lived access token. For each study request, the browser sends the selected note and grant to the loopback Django process on this Mac. That process checks the Studyspace user, fetches the plan’s model catalog, and calls OpenAI over HTTPS. Reloading the tab requires reconnecting. [OpenAI’s personal project guide](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)

## Start locally

Install **Node.js 24** and **Docker with Compose v2**. Keep Docker running. Node packages and containers are installed locally; no VPS is needed to develop.

Clone the repository and start the Sprint 2 review branch. After PR #13 is merged, use the updated `develop` branch:

```sh
git clone https://github.com/cp317-org/cp317.git
cd cp317
git switch feature/sprint-2-readiness
npm ci
npm run dev
```

Use the actual cloned directory name if it differs from `cp317`.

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

To enable live study tools, give the backend its AWS workload identity and set `BEDROCK_MODEL_ID=amazon.nova-lite-v1:0` in `us-east-2`. Students sign in, save a note, and choose **Summarize this note** or **Practice quiz**. The local example leaves the model blank for offline development. [Bedrock setup and verification](documentation/deployment.md#enable-amazon-bedrock-for-note-chat-and-quizzes)

Existing local installations also need a unique `LOCAL_KEK_B64` before saving personal keys. Use `npm run setup:keys` to add the setting safely if absent. Keep `.env` owned by you with mode `0600` (`chmod 600 .env`). The helper starts the local database, builds the backend check image and reads the database without running migrations; the database remains running afterward. Existing assignments, including empty or placeholder values, are preserved for manual review. If the check finds encrypted records, recover their matching key instead of generating a replacement. Preserve the value across restarts and keep a recovery copy separate from database backups. The [key setup and recovery instructions](documentation/aws-handoff.md#private-backend-configuration-and-preflight) explain both local and production choices.

Resources use private local files under `backend/media/` in development. Only metadata is stored in PostgreSQL. Uploads accept UTF-8 `.md` and PDF-signature `.pdf` files up to 10 MiB; downloads require access to the containing discussion. Production uses a private S3 bucket in `us-east-2` or `us-east-1` (`AWS_REGION` must be the bucket's own Region), configured separately as described in the [runbook](documentation/deployment.md#sprint-2-release-gates). Uploaded files are attachments and are separate from the study tools’ saved-note input.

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

Run `npm run check:release` with Node 24+, Python 3.12, and Docker. If `python3` is another version, set `CP317_CHECKS_PYTHON` to a Python 3.12 executable. It validates the application, production configuration, private-storage template, migrations, and backup recovery using disposable local services. It does not load production credentials or contact AWS.

After committing reviewed changes, run `npm run package:release`. The package contains the exact committed source, its frontend build, a checksum manifest, and the [AWS handoff](documentation/aws-handoff.md). The handoff provides private configuration, preflight, deployment, and two-account HTTP smoke commands. Live cloud acceptance remains separate.

Production `deploy` also checks the candidate encryption key against every existing stored user-key record after the database starts, before backup, migrations or application updates. A wrong key, corrupt record or database error stops deployment without changing those records. Offline `preflight` remains a configuration check and cannot establish this database compatibility.

For configuration changes on an existing release, use `scripts/production.sh restart-backend` with the same private environment and optional `CP317_KEK_FILE` path. It checks configuration and stored-key compatibility before recreating the backend; failed checks leave the current container running. Pass `CP317_BEDROCK_IDENTITY_DIR=/etc/cp317/aws` to select the certificate for Bedrock while preserving the host’s S3 credentials and add `--require-ai` when enabling Bedrock. Follow the runbook commands so the selected key-file mount is retained.

## Deployment boundary

The frontend build output is **`frontend/dist`**, generated by `npm ci` then `npm run build` from the repository root. The root [`amplify.yml`](amplify.yml) configures this npm workspace for AWS Amplify. Keep generated `dist` files out of Git.

`compose.yaml` remains the local development setup. Production uses [`compose.production.yaml`](compose.production.yaml): Amplify serves the frontend, while Lightsail runs Caddy HTTPS, Django/Gunicorn, and private PostgreSQL. [`scripts/production.sh`](scripts/production.sh) provides deployment, checked backend restarts, backup, restore verification, and status commands. Follow the [production runbook](documentation/deployment.md) for the configured resources, release procedure, and outstanding acceptance checks. Confirm live model access by requesting a note summary and quiz through the deployed site.
