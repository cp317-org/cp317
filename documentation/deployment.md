# Production deployment and Gemini runbook

Sprint 2 runbook updated November 13, 2026. No Sprint 2 cloud deployment was performed during this review. The following deployment inventory and live evidence were recorded November 1, 2026 in Toronto (November 2 UTC), and must be rechecked before release. The earlier core application was live: signed-in note/quiz storage and authentication checks passed through Amplify, including after a full server reboot. Backup restoration and a compatible application release switch also passed. Gemini activation is explicitly deferred until the teammate supplies its key and model.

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
| Server releases | `/srv/cp317/releases/<shortsha>`; never edit an existing release directory |
| Active release pointer | Resolve `/srv/cp317/current` with `readlink -f /srv/cp317/current`; the target directory name is the active image tag |
| Server command wrapper | `/usr/local/bin/cp317`; resolves the active release and sets its image tag |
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

Use `sudoedit /etc/cp317/production.env` on the server when changing secrets. Do not print the complete file, source it into shell command history, commit it, or copy local-development credentials into production. SSH access belongs to authorized team members; keep their private SSH keys on their own computers.

The production commands below use the [runtime key-file setup](aws-handoff.md#production-key-delivery). Pass `CP317_KEK_FILE=/etc/cp317/secrets/local_kek` every time so the script retains the secret overlay when it recreates the backend. The installed wrapper does not remember this path. For a deliberately environment-only deployment, omit that variable (and the `compose.secrets.yaml` flag in raw diagnostic commands), retain the matching `LOCAL_KEK_B64` in the private environment file, and leave `LOCAL_KEK_B64_FILE` blank. Keep the exact existing key; changing its delivery method is not key rotation.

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
       CP317_KEK_FILE=/etc/cp317/secrets/local_kek ./scripts/production.sh deploy
   )
   ```

   Stop if any command fails. The script builds `cp317-backend:<release>` and checks production configuration, waits for PostgreSQL, verifies that the selected key decrypts all stored user keys, backs up an existing schema, applies migrations, creates the shared cache table, checks production settings, and starts the services with health checks. Invalid configuration or an incompatible key stops before replacing the running backend. It aborts on errors and does not automatically roll back migrations.

4. Verify `https://77-112-174-47.sslip.io/api/health/` returns `{"status":"ok","database":"ok"}`. Update the active pointer only after the backend checks succeed:

   ```sh
   sudo ln -sfnT "/srv/cp317/releases/$release" /srv/cp317/current
   ```

5. Publish the same reviewed commit to the production Git branch through the team's reviewed release process, without force-pushing. Wait for its Amplify job to succeed, check the deployed commit, and complete the signed-in checks below. Do not treat a successful static build as a working full application.

The installed `/usr/local/bin/cp317` wrapper, tracked as [`infra/cp317`](../infra/cp317), resolves `/srv/cp317/current`, sets `CP317_RELEASE` to its directory name, and runs that release's script. For routine server commands:

```sh
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek cp317 status
```

Use the release-directory command in step 3 for a **new** deployment; the wrapper still points to the previous release until step 4. For backend logs:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek \
  docker compose --env-file /etc/cp317/production.env -f compose.production.yaml -f compose.secrets.yaml \
  logs --tail 100 backend
```

Do not publish logs containing private notes or credentials.

## Accounts and acceptance checks

Startup does not create a default admin. An authorized operator can create one interactively on the server:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek \
  docker compose --env-file /etc/cp317/production.env -f compose.production.yaml -f compose.secrets.yaml \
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

### Deployment evidence

Initial acceptance passed on `d2f01a1`, followed by the initial maintenance release `678c1f1`. The deployment operator confirmed:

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
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek cp317 backup
```

The command prints only the resulting custom-format dump path. To verify a dump created by this deployment, copy that path into the following command:

```sh
backup_file=/var/backups/cp317/COPY-THE-BACKUP-FILENAME.dump
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek cp317 restore-check "$backup_file"
```

`restore-check` restores into a distinct `cp317_restorecheck_...` database, compares every public table's restored content and sequence values against the dump's own snapshot, then removes the scratch database. It never replaces the production database. The Sprint 2 implementation fingerprints row content independently of row order, so equal row counts cannot conceal changed values. Local tests cover added tables, multiline notes, concurrent source changes after backup, file permissions, failed restores, and scratch cleanup. The older live server count-only restore-check passed with `3` users, `1` note, and `1` quiz, and removed its scratch database.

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

The release procedure must preserve database and certificate volumes. Do not use commands that erase production volumes or databases as part of an update. The script intentionally has no command that overwrites a database: `import-backup` (below) only loads a dump into an empty database and refuses one that already has tables.

## Amazon RDS for PostgreSQL

The backend can use Amazon RDS for PostgreSQL instead of the private Compose database. Setting `POSTGRES_HOST` in the private environment file points the backend and every `production.sh` database command at that server: deployment pre-checks and backups, `backup`, `restore-check`, and therefore the daily dump. When it is unset, everything uses the Compose `db` service as before. The Compose database keeps running after a switch and holds the pre-switch data as a fallback; removing it is a separate change.

Provision the instance in `us-east-2`, in the default VPC:

- PostgreSQL 17 (the version the current dumps come from), single-AZ `db.t4g.micro` or larger, gp3 storage, **not** publicly accessible, initial database name `cp317`, master username `cp317`.
- A self-managed master password of at least 20 letters and digits. The release check requires 20 characters, and the environment file is interpolated, so avoid `$`, `#` and quotes. Do not let Secrets Manager manage or rotate it, because the server holds a static copy.
- Automated backups and deletion protection enabled.
- Lightsail **Account → Advanced → VPC peering** enabled for `us-east-2`, and an RDS security-group rule allowing TCP 5432 only from the Lightsail instance's private IPv4 address.

Switch during a short API outage; Caddy keeps serving the frontend:

```sh
sudo docker stop cp317-production-backend-1
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek cp317 backup
sudo cp -p /etc/cp317/production.env /etc/cp317/production.env.before-rds
sudoedit /etc/cp317/production.env
sudo cp317 import-backup /var/backups/cp317/COPY-THE-BACKUP-FILENAME.dump
sudo env CP317_KEK_FILE=/etc/cp317/secrets/local_kek cp317 restart-backend
```

In the environment file, set `POSTGRES_HOST` to the RDS endpoint, `POSTGRES_PASSWORD` to the RDS master password and `PGSSLMODE=require`. `import-backup` refuses a non-empty database, restores in a single transaction and compares every public table and sequence with the dump. `restart-backend` then checks the configuration and decrypts every stored user key with the unchanged encryption key before it replaces the backend. Verify `/api/health/`, sign in and confirm existing notes before reopening to users.

To roll back, restore `production.env.before-rds` and run `restart-backend` again. Data written to RDS after the switch is not copied back. RDS automated backups add point-in-time recovery; the daily host dump continues from RDS. Database dumps still contain file metadata only, not S3 objects.

## Application rollback

Before deployment, record the previous release directory, image tag, and database backup. Confirm the new schema is still compatible with the previous application and its key-delivery method. For a reviewed previous release that includes the guarded `restart-backend` command, rebuild and check that candidate before replacing only the backend:

```sh
previous_release=REVIEWED_PREVIOUS_SHORT_SHA
cd "/srv/cp317/releases/$previous_release"
sudo env CP317_RELEASE="$previous_release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek ./scripts/production.sh restart-backend
```

The database must already be running. This command checks configuration and stored-key decryption before recreation; it does not migrate or restore the database. If the previous release predates this command or cannot read the current key source/schema, stop for a reviewed recovery plan instead of bypassing the checks with raw Compose. Check health and sign-in before moving `/srv/cp317/current` back. Coordinate the frontend rollback to a compatible successful build or reviewed revert. The initial `678c1f1` → `d2f01a1` → `678c1f1` server switch was tested with persisted note/quiz verification; both releases used the same application code and compatible schema.

Changing an image does not reverse a database migration. If compatibility is uncertain, stop and prepare a recovery plan using the backup and migration history; do not improvise a production restore or erase the volume. A restoration may discard writes made after its backup. Automatic rollback is not implemented.

## Enable Gemini when the teammate supplies it

Live AI acceptance remains pending; core sign-in, notes, and saved-quiz storage can be verified separately. Configure the model and stable encryption key as described in the [AWS handoff](aws-handoff.md#private-backend-configuration-and-preflight). Students can save their personal provider key in the signed-in **API keys** page. To explicitly enable a shared server fallback for users with no saved key, configure:

```dotenv
GEMINI_API_KEY=<private backend key>
GEMINI_MODEL=<model ID available to that key>
```

Choose a model available to the key in [Google's model list](https://ai.google.dev/gemini-api/docs/models) or AI Studio. A key alone is insufficient. Keep both settings server-side; never put the key in `VITE_*`, frontend source, Amplify build variables, commits, or issue comments. Follow [Google's API-key guidance](https://ai.google.dev/gemini-api/docs/api-key) and set provider quotas appropriate to the project.

For production, edit `/etc/cp317/production.env` privately, retain mode `0600`, and use the current release's guarded backend restart. Keep the database running and use the same stable key source:

```sh
cd /srv/cp317/current
release=$(basename "$(pwd -P)")
sudo env CP317_RELEASE="$release" CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek ./scripts/production.sh restart-backend --require-ai
```

The command builds the candidate image, checks configuration (including the model), and verifies stored-key decryption before recreating only the backend with the same Compose overlay. Failed checks leave the existing backend running. It does not prove provider access or automatically roll back a later startup failure. Use `restart-backend` without `--require-ai` for configuration changes when AI remains intentionally disabled. Do not use raw `docker compose up` for production backend recreation.

No frontend rebuild is needed for these backend-only values. For local development, edit the ignored repository-root `.env` beside `compose.yaml`, stop the running development command with `Ctrl+C`, then restart `npm run dev` so the local Docker/project checks still run.

Verify with a short, non-sensitive note: sign in, request an explanation and follow-up, generate a quiz, save it, then sign out/in and reopen the note and quiz. Check correctness manually and confirm second-user isolation. Measure actual response times through Amplify. The application bounds provider work with `GEMINI_TIMEOUT_SECONDS` (60 seconds by default, at most 120), disables automatic provider retries, and permits two concurrent AI operations per process. Gunicorn has four threads and a 180-second worker timeout. Measure the Amplify/proxy request limit separately; local tests do not establish it. Record real-provider evidence separately from mocked tests and from the core-app deployment.

## Amazon Bedrock for chosen users

Operators can let specific users run chat and quizzes on Amazon Bedrock, billed to the AWS account, instead of Gemini. Users in the Django group `bedrock` use Bedrock even if they saved a Gemini key. Everyone else keeps the Gemini behaviour above. The existing AI throttles apply to both (10 requests per minute and 60 per hour, per user).

1. In the Bedrock console, in `us-east-1`, open a chat playground with the chosen model and send one test message. Complete any use-case form AWS shows; Anthropic models need it once per account. Copy the model's **inference profile ID**, for example one starting `us.`, from the cross-Region inference page.
2. Give the IAM user whose keys are in the server environment `bedrock:InvokeModel` on that model's inference profile and foundation-model ARNs. For Anthropic models:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Sid": "CP317BedrockInvoke",
       "Effect": "Allow",
       "Action": "bedrock:InvokeModel",
       "Resource": [
         "arn:aws:bedrock:*:*:inference-profile/*anthropic.*",
         "arn:aws:bedrock:*::foundation-model/anthropic.*"
       ]
     }]
   }
   ```

3. Set `BEDROCK_MODEL_ID` and `BEDROCK_REGION` in `/etc/cp317/production.env`, then deploy or run `restart-backend`. `check_release` validates their format but cannot prove model access.
4. Manage access in the running backend container. Usernames are case-insensitive, and nothing changes if any name is unknown:

   ```sh
   sudo docker exec cp317-production-backend-1 python manage.py bedrock_access grant USERNAME
   sudo docker exec cp317-production-backend-1 python manage.py bedrock_access revoke USERNAME
   sudo docker exec cp317-production-backend-1 python manage.py bedrock_access list
   ```

Bedrock requests use `BEDROCK_TIMEOUT_SECONDS` (60 by default, at most 120) and no automatic retries. Logs record only the operation (`bedrock_chat` or `bedrock_quiz`), its outcome, and AWS error codes. Set an AWS Budgets alert, because each granted user's requests are billed to the account.


## Sprint 2 release gates

Review the local application and [code/test evidence](sprint-2-readiness.md) before publishing this change. Use the [AWS release handoff](aws-handoff.md) for the private S3 template, one-command local checks, offline preflight and packaged release. Keep the existing live branch mapping unchanged until a coordinated release; renaming a local branch does not update hosting. The shared production API used by `develop` is not safe staging for migration experiments.

1. Confirm the selected Region in **AWS Settings → View all projects → Overview → Additional Info → Region**. Local profile `cp317` is configured for `us-east-2`. Refresh the expired CLI session, check the paid/free plan with `aws freetier get-account-plan-state`, and check spend status in **AWS Settings → Billing**. No AWS resource was created in this review.
2. Provision or identify a private S3 bucket in `us-east-2`: enable Block Public Access, bucket-owner-enforced ownership, default encryption, versioning, and an [incomplete-multipart cleanup lifecycle](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpu-abort-incomplete-mpu-lifecycle-config.html). Give only the backend service scoped access to `resources/*` for object put/get/delete and multipart cleanup. Keep credentials server-side through the SDK credential chain; never use public ACLs or browser credentials. Choose the service credential mechanism with the operator before deployment.
3. Set `RESOURCE_STORAGE_BACKEND=s3`, `S3_BUCKET_NAME`, and `AWS_REGION` in the private server environment. `AWS_REGION` must be the bucket's own Region: `us-east-2` for the stack, or `us-east-1` for a bucket created there. The server can be in a different Region, but S3 rejects download links signed for the wrong one. A missing bucket causes safe upload errors, not a silent fallback to ephemeral production disk. Test upload/download for both Markdown and PDF, outsider denial, and denied/missing-object responses against the actual bucket. The current S3 tests use mocked SDK responses.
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
