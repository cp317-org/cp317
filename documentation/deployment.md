# Production deployment and Gemini runbook

Sprint 2 runbook updated November 13, 2026. Backend `f5d886cb55ccafcfe4eeda02246e283b47904a84` is deployed and healthy; matching frontend Amplify job `6` succeeded at 10:49:29 p.m. Toronto. Hosted two-user HTTP checks, browser Markdown/PDF upload-refresh-download, real S3 access controls, backend-restart persistence and database/key/object recovery checks passed. Remaining acceptance evidence and deferred Gemini checks are listed in the [Sprint 2 acceptance record](sprint-2-acceptance.md). Historical core-app acceptance from November 1, 2026 remains below and is not evidence for this release.

## Deployment inventory

| Item | Configuration |
| --- | --- |
| AWS project / selected Region | `317 Education Platform` / `us-east-2` |
| AWS CLI profile | `cp317` |
| Lightsail instance | `cp317-production`, Ubuntu 24.04, 2 GB plan at $12/month before other services and usage |
| Static IP | `77.112.174.47` |
| Backend HTTPS origin | `https://77-112-174-47.sslip.io` |
| Amplify app | `d3j5now5dnu5kv` |
| Amplify production branch | Inspect the branch whose display name is `production` in Amplify before releasing; its existing Git mapping is unchanged by this review. |
| Frontend URL | [Production Studyspace](https://production.d3j5now5dnu5kv.amplifyapp.com) |
| Initial maintenance release | `678c1f1`; the same application code was verified in Amplify build `2` |
| Pre-upgrade application observed during Sprint 2 preparation | `e4776b7`; retained as historical pre-migration evidence |
| Current Sprint 2 backend | `f5d886cb55ccafcfe4eeda02246e283b47904a84`; deployed and healthy |
| Sprint 2 frontend publication | Job `6`, `f5d886cb55ccafcfe4eeda02246e283b47904a84`, succeeded November 13 at 10:49:29 p.m. Toronto; prior job `5` for `a074eff` also succeeded |
| Production study-resource bucket | `cp317-study-resources-product-studyresourcesbucket-taa9ziklrduo`, created by `cp317-study-resources-production` in `us-east-2` |
| Managed application secret | Secrets Manager `cp317/production/application`; existing Django/database values preserved, new encryption key initialized only after checking there were no stored user keys |
| Backend storage identity | [IoT certificate/process credentials](workload-identity.md); actual `custom-process` issuance and scoped S3 probe passed; refresh unit-tested, real expiry/renewal not observed |
| Server releases | `/srv/cp317/releases/<shortsha>`; never edit an existing release directory |
| Active release pointer | Resolve `/srv/cp317/current` with `readlink -f /srv/cp317/current`; the target directory name is the active image tag |
| Server command wrapper | `/usr/local/bin/cp317`; updated version resolves the release/image and discovers standard key/identity paths when present |
| Runtime secrets | `/etc/cp317/production.env`, mode `0600`, outside Git; optional stable key file at `/etc/cp317/secrets/local_kek` |
| Database backups | `/var/backups/cp317`, directory mode `0700`, dump files mode `0600` |
| Scheduled database dumps | Daily at `03:15 UTC`; 14-day retention |
| Lightsail automatic snapshots | Enabled at `07:00 UTC`; seven daily snapshots retained |
| Initial manual snapshot | `cp317-production-initial-20261102`, `available`, 60 GB |

The backend currently depends on the third-party `sslip.io` DNS service. Replace it with a team-owned domain when available; update DNS, `BACKEND_HOST`, Django's allowed hosts, and the Amplify rewrite together. Keep the old route available until the new HTTPS route passes the signed-in checks.

## How the services connect

```text
Browser → Amplify React frontend
        → same-origin /api/... rewrite
        → Lightsail Caddy HTTPS → Gunicorn/Django → private PostgreSQL
```

[`compose.production.yaml`](../compose.production.yaml) runs Caddy, one Gunicorn worker with four threads, and PostgreSQL 17. Only Caddy publishes ports 80/443. Database files and Caddy certificates use persistent Docker volumes. The Caddy 2.11.7 image is pinned by digest. This remains a single-server deployment: the team owns patching, monitoring, capacity, backups, and recovery.

[`backend/config/production.py`](../backend/config/production.py) forces debug off, secure cookies, HTTPS redirects, and one-hour HSTS. Subdomain HSTS and browser preloading are deliberately disabled; their two `check --deploy` warnings are expected. WhiteNoise serves admin assets collected into the backend image. API/admin responses are private and `no-store`. Django's database cache stores throttle state in `cp317_cache`; throttles remain best-effort rather than a hard provider-spend cap.

[`infra/Caddyfile`](../infra/Caddyfile) accepts forwarded client addresses only from configured AWS `CLOUDFRONT_ORIGIN_FACING` ranges, then replaces the upstream forwarding headers. Keep `CLOUDFRONT_TRUSTED_PROXIES` current from [AWS's published IP ranges](https://ip-ranges.amazonaws.com/ip-ranges.json); the loopback value in the example environment file is a placeholder. Never replace the trusted ranges with all internet addresses. Gunicorn must remain unreachable from public ports.

`compose.yaml` and `npm run dev` remain local-development tools. Production uses the separate Compose file and [`scripts/production.sh`](../scripts/production.sh).

[`compose.aws.yaml`](../compose.aws.yaml) adds the backend's read-only certificate identity and renewable SDK credential process. The service role receives only the scoped storage policy. The deployment operator retrieves application secrets from Secrets Manager; the backend role has no secret-read permission. Follow [workload identity setup and recovery](workload-identity.md) before enabling this overlay.

## Amplify configuration

| Setting | Value |
| --- | --- |
| Repository | `cp317-org/cp317` |
| Automatic build branch | Existing branch mapped to display name `production`; verify the exact Git name in Amplify. |
| Monorepo app root | `frontend` |
| Branch environment | `AMPLIFY_MONOREPO_APP_ROOT=frontend`, configured and verified for production and `develop` |
| Build working directory | Repository root, `buildPath: /` |
| Node.js / install / build | Node 24 / `npm ci` / `npm run build` |
| Published output | Contents of `frontend/dist`, files `**/*` |
| Browser API base | `/api`; leave `VITE_API_BASE_URL` unset |

[`amplify.yml`](../amplify.yml) is the build definition. Generated `dist` files do not belong in Git. The branch environment must match `appRoot`, as described in [AWS's monorepo configuration](https://docs.aws.amazon.com/amplify/latest/userguide/monorepo-configuration.html).

The existing Amplify `develop` branch also builds automatically when commits reach it. Its `AMPLIFY_MONOREPO_APP_ROOT=frontend` setting has been configured and verified for [PR #12](https://github.com/cp317-org/cp317/pull/12). The new build file applies to both branches; configure the same app-root setting for any additional connected branch.

The configured rewrite appears before any SPA fallback:

| Source | Target | Type |
| --- | --- | --- |
| `/api/<*>` | `https://77-112-174-47.sslip.io/api/<*>` | `200 (Rewrite)` |

The browser keeps using the frontend origin so it can read the CSRF cookie and send session cookies. An unrelated API URL alone does not implement cross-origin authentication. AWS reverse-proxy targets require HTTPS; see the [rewrite reference](https://docs.aws.amazon.com/amplify/latest/userguide/redirect-rewrite-examples.html). Preserve API errors as JSON, and do not apply positive caching to `/api/*`; AWS documents [zero-second reverse-proxy caching by default](https://docs.aws.amazon.com/amplify/latest/userguide/caching.html).

This rewrite is configured for the Amplify app, so the `develop` frontend also uses the **same production API and database**. It is not an isolated staging environment: signing in there and saving a note changes that account's production data. The deployed `develop` origin is already included in Django's trusted CSRF origins; retain that explicit entry while this connection is intended. Merging frontend changes into `develop` does not deploy a new Lightsail backend.

## Server configuration

Use [`infra/production.env.example`](../infra/production.env.example) as the list of required values, not as usable credentials. The server file needs a unique Django secret, unique database password, backend hostname, exact allowed hosts, the frontend's HTTPS CSRF origin, and current CloudFront origin ranges. Keep Gemini's two values empty until supplied. The Compose file selects `config.production` and private database host `db` automatically.

Preserve the existing Django/database secrets and use Secrets Manager as their source of truth. Retrieve managed values through the authorized deployment operator and inject their protected server copies; use `sudoedit /etc/cp317/production.env` for other private settings. Do not print the complete file, source it into shell command history, commit it, or copy local-development credentials into production. SSH access belongs to authorized team members; keep their private SSH keys on their own computers.

The production commands below use [runtime key-file delivery](aws-handoff.md#production-key-delivery) and the [certificate workload identity](workload-identity.md). Pass `CP317_KEK_FILE=/etc/cp317/secrets/local_kek` and `CP317_AWS_IDENTITY_DIR=/etc/cp317/aws` on release-directory commands so both overlays are retained. The updated `infra/cp317` wrapper discovers these standard paths when they exist; install it from the reviewed release before relying on that behavior. For deliberate environment-only key delivery, omit `CP317_KEK_FILE` and `compose.secrets.yaml`, retain the matching inline key and leave `LOCAL_KEK_B64_FILE` blank. Keep the AWS identity overlay whenever `AWS_CREDENTIAL_MODE=iot`. Changing delivery method is not encryption-key rotation.

## Release an update

GitHub CI validates the frontend, backend, and local Compose stack. It does not deploy Lightsail. Amplify automatically builds a push to its configured production Git branch, so deploy a compatible backend first and coordinate changes that require both sides.

1. Review the intended commit and migration compatibility. Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:backend`; require the relevant CI checks to pass. Preserve the previous server release and image.
2. Package the exact reviewed commit on the developer computer, then transfer its archive to the server with your own authorized SSH key:

   ```sh
   release_sha=$(git rev-parse HEAD)
   release=$(git rev-parse --short=7 "$release_sha")
   git archive --format=tar.gz --output="/tmp/cp317-${release}.tar.gz" "$release_sha"
   scp -i /path/to/your-ssh-key "/tmp/cp317-${release}.tar.gz" ubuntu@77.112.174.47:/tmp/
   ```

   An archive contains committed files only. It does not include uncommitted fixes or ignored environment files. Record the full SHA alongside the short release name.

3. On the server, set `release` to that short SHA and create a new directory. Do not reuse an existing release directory:

   ```sh
   release=REVIEWED_SHORT_SHA
   (
     set -eu
     sudo test ! -e "/srv/cp317/releases/$release"
     sudo install -d -m 0755 "/srv/cp317/releases/$release"
     sudo tar -xzf "/tmp/cp317-${release}.tar.gz" -C "/srv/cp317/releases/$release"
     cd "/srv/cp317/releases/$release"
     sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
       CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws \
       ./scripts/production.sh deploy
   )
   ```

   Stop if any command fails. The script builds `cp317-backend:<release>` and checks production configuration, waits for PostgreSQL, verifies that the selected key decrypts all stored user keys, backs up an existing schema, applies migrations, creates the shared cache table, checks production settings, and starts the services with health checks. Invalid configuration or an incompatible key stops before replacing the running backend. It aborts on errors and does not automatically roll back migrations.

4. Verify `https://77-112-174-47.sslip.io/api/health/` returns `{"status":"ok","database":"ok"}`. Update the active pointer only after the backend checks succeed:

   ```sh
   sudo ln -sfnT "/srv/cp317/releases/$release" /srv/cp317/current
   ```

5. Publish the same reviewed commit to the production Git branch through the team's reviewed release process, without force-pushing. Wait for its Amplify job to succeed, check the deployed commit, and complete the signed-in checks below. Do not treat a successful static build as a working full application.

After installing this release's [`infra/cp317`](../infra/cp317) as `/usr/local/bin/cp317`, the wrapper resolves `/srv/cp317/current`, sets `CP317_RELEASE` to its directory name, discovers the standard key/identity paths when present, and runs that release's script. Explicit paths remain supported for routine server commands:

```sh
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws cp317 status
```

Use the release-directory command in step 3 for a **new** deployment; the wrapper still points to the previous release until step 4. For backend logs:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws \
  docker compose --env-file /etc/cp317/production.env \
  -f compose.production.yaml -f compose.secrets.yaml -f compose.aws.yaml \
  logs --tail 100 backend
```

Do not publish logs containing private notes or credentials.

## Accounts and acceptance checks

Startup does not create a default admin. An authorized operator can create one interactively on the server:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws \
  docker compose --env-file /etc/cp317/production.env \
  -f compose.production.yaml -f compose.secrets.yaml -f compose.aws.yaml \
  exec backend python manage.py createsuperuser
```

After the Sprint 2 release, students can register through the sign-in screen. The Django admin at the backend origin's `/admin/` also supports account management; students do not need staff permissions. Reset any legacy seeded administrator password if migrating an older database. Share account credentials privately.

Record each result, its timestamp, and the frontend/backend commits:

- Direct backend and frontend `/api/health/` both return database-ready JSON over HTTPS.
- The production frontend opens at sign-in, and login/logout work through Amplify with secure cookies and CSRF validation.
- Create and edit a note, save it, sign out/in, and reopen it. A second account cannot read or change it.
- Save and reopen a quiz using a valid fixture while Gemini remains deferred; do not describe this as live AI generation.
- Repeat persistence checks after a backend restart or redeployment. Confirm API responses remain private and uncached.
- Run the backup restore check, and demonstrate an application rollback with a compatible schema.
- Complete real Gemini checks only after its key and model are configured.

### Sprint 2 deployment checkpoint

The backend at `f5d886c` passed [CI run 43553051415](https://github.com/cp317-org/cp317/actions/runs/43553051415): **430 tests** across the recorded suites (227 Django, 140 frontend, 44 Node, 14 smoke-client, three packaging and two production middleware/upgrade). The earlier 400- and 428-test runs remain historical evidence in the acceptance record.

| Hosted check | Result and limits |
| --- | --- |
| Backend and production-route health | Healthy; Amplify job `6` succeeded for the same `f5d886c` commit as the backend. |
| Two-user HTTP acceptance | Passed with fixture `CP317 smoke 20261114T034750Z-ea24ae32`, at approximately November 13, 10:47 p.m. Toronto. Covers authentication/CSRF/cookies, note/quiz ownership, personal-key CRUD, membership/privacy, real Markdown/PDF bytes, group-owner moderation and sign-out/sign-in persistence. AI skipped; no service-restart claim. |
| Workload credentials and storage permissions | Real `custom-process` credentials issued; upload/download and AES256 encryption passed. Bucket listing and reads/writes outside `resources/` were denied. Deleted-object access was denied. |
| Secret delivery | Secrets Manager retrieval matched the preserved Django/database values and the delivered unique encryption key. No secret values recorded. |
| Database restoration | Pre-migration dump `/var/backups/cp317/cp317-20261114T033739Z-753457.dump` and post-fixture dump `/var/backups/cp317/cp317-20261114T034126Z-756042.dump` both passed all-public-table content/sequence fingerprint checks. Scratch databases were verified removed. |
| Final post-browser backup | `/var/backups/cp317/cp317-20261114T040553Z-765831.dump` was created after browser acceptance. This newest dump was not separately restored; the two earlier dumps above passed restoration. All production containers were healthy at the final check. |
| Encrypted-key recovery | Restored post-fixture database passed `check_key_storage` with its matching key. The synthetic test key was removed from the live database. This proves fixture decryption, not a real Gemini call. |
| Resource recovery | An operator recovered the original S3 object version and verified matching bytes. |
| Backend-restart persistence | `sudo cp317 restart-backend` recreated the backend successfully on `f5d886c`; the original authenticated session survived. The acceptance user's three notes, two quizzes, three groups, three forums and two resource records were unchanged, and both Markdown/PDF downloads matched their original bytes. Health remained database-ready. Completed November 13 at 10:59:10 p.m. Toronto; evidence `output/review/aws-restart-persistence.json`. This was a backend recreation, not a full-server reboot or schema rollback. |
| Browser notes and input checks | Safari login, empty-note validation, valid save/reload/preview and the expected unconfigured-AI `503` passed. A hosted non-sensitive XSS fixture rendered without image/script elements, event-handler attributes or JavaScript URLs; normal bold formatting and the note title remained intact. |
| Browser resource and persistence journey | Live Chromium UI uploaded a 594-byte PDF and 135-byte Markdown file. After a full-page reload and reopening the private community/post, both download clicks returned exact original bytes/SHA-256. UI logout/sign-in preserved both files, a reply and an upvote. Evidence: `output/review/aws-hosted-browser-checks.json`. |
| Safari resource scope | Resource refresh and both downloads passed: the local 594-byte PDF and 135-byte Markdown file matched their uploaded bytes at November 13, 11:03:17 and 11:03:56 p.m. Toronto respectively. Full-page reload restored the authenticated session and four saved notes; the app was left on the Sprint 2 deployment review note's Preview. File-picker automation left upload disabled, so this is not a Safari upload pass. The complete upload/refresh/download journey passed in Chromium. |

Local operator logs are `/tmp/cp317-hosted-smoke-regional.log`, `/tmp/cp317-live-storage-probe.log`, `/tmp/cp317-hosted-restore-before.log`, `/tmp/cp317-hosted-restore-after.log` and `/tmp/cp317-hosted-key-recovery.log`. Retain redacted evidence with the course handoff; do not publish credentials or signed URLs.

The first hosted file-download run failed because a global S3 signed URL returned a `307` redirect. [Commit `f5d886c`](https://github.com/cp317-org/cp317/commit/f5d886cb55ccafcfe4eeda02246e283b47904a84) selects regional virtual-hosted S3 URLs and adds an actual-SDK presigning regression; the subsequent regional-host HTTP run passed. The initial CI fixture-cleanup failure was fixed in [`a074eff`](https://github.com/cp317-org/cp317/commit/a074eff5a3f5d50f66a131e358889ae479fc2b8c). The workload configuration in [`c6f6d4f`](https://github.com/cp317-org/cp317/commit/c6f6d4fe0729683c75d042122bce0be1ba501084) also sets both SDK profile variables so inherited `AWS_DEFAULT_PROFILE` cannot shadow the selected workload profile.

No Sprint 2 application/schema rollback or hour-long live credential-refresh observation has been completed. SDK refresh is covered by unit tests. Real Gemini is deferred until the teammate supplies a usable key; full accessibility, course reconciliation and independent final review remain open.

### Deployment evidence

This is historical core-release evidence from November 1, 2026 (Toronto), not Sprint 2 acceptance. Initial acceptance passed on `d2f01a1`, followed by maintenance release `678c1f1`. The deployment operator confirmed:

| Check | Result |
| --- | --- |
| Amplify releases | Builds `1` (`d2f01a1`) and `2` (`678c1f1`) both `SUCCEED` |
| GitHub CI | [Run 41382899841](https://github.com/cp317-org/cp317/actions/runs/41382899841): frontend, backend, and Compose checks all succeeded |
| Review handoff | [Draft PR #12](https://github.com/cp317-org/cp317/pull/12) opened |
| Direct and Amplify-proxied API health | HTTPS `200`, database `ok` |
| Login/logout, CSRF-cookie rotation, forged-CSRF rejection | Passed through the public frontend route |
| Note creation/editing and saved-quiz storage | Passed; two-user ownership isolation also passed |
| Private response caching | `no-store` verified |
| Browser acceptance | Signed in, edited a persisted note, answered a saved fixture quiz with `1/1` correct, and saw a clear AI-not-configured response |
| Gemini | Intentionally unconfigured; expected `503` verified, real-provider tests deferred |
| Scheduled backup runner | Manual run succeeded at `03:14:04 UTC`; actual cron run started `03:15:01` and completed `03:15:02 UTC` on November 2, 2026 (November 1 in Toronto) |
| Live database restore-check | Passed: users/notes/quizzes = `3/1/1`; scratch database removed |
| Runtime environment and backup permissions | Both verified as mode `0600` |
| Manual snapshot | `cp317-production-initial-20261102` is `available`, 60 GB |
| Compatible application release switch | Switched `678c1f1` → `d2f01a1`, verified the original note and quiz while signed in, then returned to healthy `678c1f1` |
| Full-server reboot persistence | Lightsail reboot succeeded; server booted November 2, 2026 at `03:26:02 UTC`, with Docker and cron active and release `678c1f1` selected. Proxied HTTPS health recovered; subsequent login, secure-cookie, and original note/quiz persistence checks passed. |

Real AI calls were disabled during API acceptance (`AI=0`); saved-quiz verification used a valid fixture. The release-switch check used maintenance releases with the same application code and compatible schema. It does not demonstrate reversal of a database migration or recovery of a replacement instance from a snapshot.

## Database backups and restore verification

On the server:

```sh
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws cp317 backup
```

The command prints only the resulting custom-format dump path. To verify a dump created by this deployment, copy that path into the following command:

```sh
backup_file=/var/backups/cp317/COPY-THE-BACKUP-FILENAME.dump
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws cp317 restore-check "$backup_file"
```

`restore-check` restores into a distinct `cp317_restorecheck_...` database, compares every public table's restored content and sequence values against the dump's own snapshot, then removes the scratch database. It never replaces the production database. The Sprint 2 implementation fingerprints row content independently of row order, so equal row counts cannot conceal changed values. Both production dumps listed in the Sprint 2 checkpoint passed this full comparison. Local tests cover added tables, multiline notes, concurrent source changes after backup, file permissions, failed restores, and scratch cleanup. The older count-only result with `3` users, `1` note and `1` quiz remains historical evidence only.

Daily host dumps are installed at **03:15 UTC** through `/etc/cron.d/cp317-backup`. `/usr/local/sbin/cp317-backup` uses the active-release wrapper, logs to `/var/log/cp317-backup.log`, and prunes only completed deployment dumps older than 14 days after a successful backup. Log rotation keeps eight weekly rotations with private file permissions. Both a manual invocation and the November 2, 2026 `03:15 UTC` cron run succeeded; check the log for subsequent unattended runs.

The tracked files are [`infra/cp317`](../infra/cp317), [`infra/cp317-backup`](../infra/cp317-backup), [`infra/cp317-backup.cron`](../infra/cp317-backup.cron), and [`infra/cp317-backup.logrotate`](../infra/cp317-backup.logrotate). On a replacement server, first provision its environment, release, and active symlink, then install these files from a reviewed release:

```sh
sudo install -o root -g root -m 0755 infra/cp317 /usr/local/bin/cp317
sudo install -o root -g root -m 0755 infra/cp317-backup /usr/local/sbin/cp317-backup
sudo install -o root -g root -m 0644 infra/cp317-backup.cron /etc/cron.d/cp317-backup
sudo install -o root -g root -m 0644 infra/cp317-backup.logrotate /etc/logrotate.d/cp317-backup
sudo /usr/local/sbin/cp317-backup
```

The cron schedule assumes the server uses UTC. Verify that timezone and the cron service on a replacement host. Host-only dumps share the server's failure risk. Lightsail automatic snapshots are enabled at **07:00 UTC** as another recovery layer; they incur storage charges and retain the latest seven daily snapshots. Deleting the source instance also deletes its automatic snapshots. See [Lightsail automatic snapshot behavior](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-configuring-automatic-snapshots.html). Preserve an independent recovery copy and test recovery to a replacement instance; enabled snapshots alone do not demonstrate recoverability.

The release procedure must preserve database and certificate volumes. Do not use commands that erase production volumes or databases as part of an update. The script intentionally has no production-database restore command.

## Application rollback

No compatible Sprint 2 rollback has been exercised. Do not select `a074eff` as a known-good rollback target: it predates the regional S3 download fix and failed the hosted download check. A rollback candidate must include a verified fix for that behavior as well as compatible migrations, key delivery and workload identity. A successful scratch restore does not demonstrate production schema rollback.

Before deployment, record the previous release directory, image tag, and database backup. Confirm the new schema is still compatible with the previous application and its key-delivery method. For a reviewed previous release that includes the guarded `restart-backend` command, rebuild and check that candidate before replacing only the backend:

```sh
previous_release=REVIEWED_PREVIOUS_SHORT_SHA
cd "/srv/cp317/releases/$previous_release"
sudo env CP317_RELEASE="$previous_release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws \
  ./scripts/production.sh restart-backend
```

The database must already be running. This command checks configuration and stored-key decryption before recreation; it does not migrate or restore the database. The rollback candidate must support the current schema, key delivery and certificate credential overlay. If it predates those capabilities, stop for a reviewed recovery plan instead of dropping an overlay or bypassing checks with raw Compose. Check health and sign-in before moving `/srv/cp317/current` back. Coordinate the frontend rollback to a compatible successful build or reviewed revert. The initial `678c1f1` → `d2f01a1` → `678c1f1` server switch was tested with persisted note/quiz verification; both releases used the same application code and compatible schema.

Changing an image does not reverse a database migration. If compatibility is uncertain, stop and prepare a recovery plan using the backup and migration history; do not improvise a production restore or erase the volume. A restoration may discard writes made after its backup. Automatic rollback is not implemented.

## Enable Gemini when the teammate supplies it

Live AI acceptance is deferred until the teammate supplies a usable provider key; hosted core sign-in, notes and saved-quiz HTTP checks have passed separately. Configure the model and stable encryption key as described in the [AWS handoff](aws-handoff.md#private-backend-configuration-and-preflight). Students can save their personal provider key in the signed-in **API keys** page. To explicitly enable a shared server fallback for users with no saved key, configure:

```dotenv
GEMINI_API_KEY=<private backend key>
GEMINI_MODEL=<model ID available to that key>
```

Choose a model available to the key in [Google's model list](https://ai.google.dev/gemini-api/docs/models) or AI Studio. A key alone is insufficient. Keep both settings server-side; never put the key in `VITE_*`, frontend source, Amplify build variables, commits, or issue comments. Follow [Google's API-key guidance](https://ai.google.dev/gemini-api/docs/api-key) and set provider quotas appropriate to the project.

For production, store any deliberately enabled server fallback in the managed application secret, inject it privately into `/etc/cp317/production.env`, configure the model, retain mode `0600`, and use the current release's guarded backend restart. Keep the database running and use the same stable key and workload identity sources:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_AWS_IDENTITY_DIR=/etc/cp317/aws \
  ./scripts/production.sh restart-backend --require-ai
```

The command builds the candidate image, checks configuration (including the model), and verifies stored-key decryption before recreating only the backend with both Compose overlays. Failed checks leave the existing backend running. It does not prove provider access or automatically roll back a later startup failure. Use `restart-backend` without `--require-ai` for configuration changes when AI remains intentionally disabled. Do not use raw `docker compose up` for production backend recreation.

No frontend rebuild is needed for these backend-only values. For local development, edit the ignored repository-root `.env` beside `compose.yaml`, stop the running development command with `Ctrl+C`, then restart `npm run dev` so the local Docker/project checks still run.

Verify with a short, non-sensitive note: sign in, request an explanation and follow-up, generate a quiz, save it, then sign out/in and reopen the note and quiz. Check correctness manually and confirm second-user isolation. Measure actual response times through Amplify. The application bounds provider work with `GEMINI_TIMEOUT_SECONDS` (120 seconds by default, configurable to a shorter positive duration), disables automatic provider retries, and permits two concurrent AI operations per process. Gunicorn has four threads and a 180-second worker timeout. Measure the Amplify/proxy request limit separately; local tests do not establish it. Record real-provider evidence separately from mocked tests and from the core-app deployment.


## Sprint 2 release gates

Review the local application and [code/test evidence](sprint-2-readiness.md) before publishing this change. Use the [AWS release handoff](aws-handoff.md) for the private S3 template, one-command local checks, offline preflight and packaged release. Keep the existing live branch mapping unchanged until a coordinated release; renaming a local branch does not update hosting. The shared production API used by `develop` is not safe staging for migration experiments.

1. Confirm the selected Region in **AWS Settings → View all projects → Overview → Additional Info → Region**. Profile `cp317` uses `us-east-2`; live project checks confirmed a paid, active plan. Recheck access and current spend/limits in **AWS Settings → Billing** for future releases.
2. Preserve the provisioned production bucket in the inventory above. Verify Block Public Access, bucket-owner-enforced ownership, encryption, versioning and [incomplete-multipart cleanup](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html). Complete the [certificate workload identity](workload-identity.md) and verify temporary credential issuance with only `resources/*` object permissions. The managed application secret exists; verify private operator delivery separately. Never use public ACLs, browser credentials or a human administrator session as the backend identity.
3. Set `RESOURCE_STORAGE_BACKEND=s3`, the stack's `S3_BUCKET_NAME`, `AWS_REGION=us-east-2` and the documented IoT credential settings in the private server environment. Retain `CP317_AWS_IDENTITY_DIR` on production commands. A missing bucket causes safe upload errors, not a silent fallback to ephemeral production disk. Test upload/download for both Markdown and PDF, outsider denial, and denied/missing-object responses against the actual bucket. Unit S3 tests use mocked SDK responses; stack creation does not replace live application checks.
4. Back up the existing database before migrations. Migration `core/0002` fails explicitly if existing usernames collide case-insensitively; `forums/0005` fails if legacy reports have invalid targets. Review and resolve any conflicts with the team instead of discarding data. These migrations preserve valid existing content and group memberships.
5. Deploy the reviewed backend and compatible frontend commits together using the release procedure above. Require CI, secure-cookie/CSRF checks through Amplify, two-user isolation, private-group/file checks, moderator removal, and persistence after restart. Capture commit IDs and timestamped evidence. Production middleware tests use synthetic forwarded HTTPS and do not replace real browser/TLS acceptance.
6. Configure Gemini privately and verify a real explanation, failed request, generated quiz, save/reopen, response times, and content quality. Automated timeout/output tests are deterministic simulations; they do not prove provider availability or quality.
7. Verify a database restore and object recovery together. Database dumps contain file metadata, not S3 bytes. A previously issued [signed download](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html) remains usable for up to five minutes even after membership/removal changes. Moderate by hiding the metadata immediately; retain bytes for a deliberate recovery/retention policy. There is no automated object purge or malware scanner in this increment.

Local preflight commands (no cloud changes):

```sh
bash scripts/check-production-config.sh
bash scripts/test-backup.sh
# Requires explicit disposable PostgreSQL settings, never a production database:
CP317_DISPOSABLE_TESTS=1 python scripts/test_production.py
```

The latter script creates temporary databases and removes only its own databases. Use the same backend dependencies and database environment as the regular tests. Keep any successfully created cloud resources only after choosing their retention/cost policy with the project owner.
