# AWS release handoff

Studyspace runs Django, PostgreSQL and Caddy on Lightsail. Caddy serves the Lightsail frontend directly. The Amplify frontend also reaches Django through its same-origin API rewrite. Record which frontend the team uses and verify the running backend image, Compose release directory and database before changing the active-release pointer.

The Bedrock release uses a certificate-backed role for note chat, summarization and quiz generation in `us-east-2`. The production S3 client continues using its existing bucket and environment credentials. Follow the [Lightsail release procedure](deployment.md#release-an-update) and [Bedrock acceptance steps](deployment.md#enable-amazon-bedrock-for-note-chat-and-quizzes).

## Files and commands ready locally

| Item | Purpose |
| --- | --- |
| [`infra/study-resources.yaml`](../infra/study-resources.yaml) | Private, encrypted, versioned bucket; TLS policy; scoped backend managed policy. |
| [`infra/study-resources.guard`](../infra/study-resources.guard) | Retained security checks for region, privacy, encryption, retention and permission scope. |
| [`scripts/check-infrastructure.sh`](../scripts/check-infrastructure.sh) | Offline schema/security validation and deliberate unsafe-mutation checks. |
| [`infra/production.env.example`](../infra/production.env.example) | Required backend configuration names; contains no usable credentials. |
| [`compose.secrets.yaml`](../compose.secrets.yaml) | Optional backend-only runtime key-file mount, selected by `CP317_KEK_FILE`. |
| [`compose.bedrock.yaml`](../compose.bedrock.yaml) | Mounts the backend certificate and SDK configuration for Bedrock. Select with `CP317_BEDROCK_IDENTITY_DIR`. |
| [`infra/backend-identity.yaml`](../infra/backend-identity.yaml) | Defines the certificate workload role and scoped Nova invocation permission. |
| `bash scripts/production.sh restart-backend [--require-ai]` | Checks candidate configuration and stored-key compatibility before recreating only the backend with the selected key source. Requires the existing database to be running. |
| `python manage.py check_release` | Checks production settings and the application encryption key offline. `--require-ai` also checks the configured regional Bedrock model. A signed request tests runtime access. |
| `bash scripts/check-release.sh` | Local checks using disposable databases and services. |
| `python3 scripts/package-release.py` | Packages clean committed source, frontend build and checksum manifest under `output/release`; does not deploy. |
| [`scripts/smoke-deployment.py`](../scripts/smoke-deployment.py) | Explicit HTTP acceptance against a chosen hosted origin after release. |

Use Python 3.12 for the pinned infrastructure tools, Node 24 or newer, and a running Docker engine with Compose. Set `CP317_CHECKS_PYTHON=/path/to/python3.12` if the default `python3` is a different version. The pinned Guard binding crashed under the tested macOS Python 3.14 runtime; checks reject unsupported runtimes before starting. Packaging and the HTTP smoke client support Python 3.12 or newer. Run the full local release check from the repository root:

```sh
bash scripts/check-release.sh
python3 scripts/package-release.py
```

The release checker installs missing infrastructure tools into a disposable virtual environment. It also checks the frontend, smoke client, package builder, production Compose/Caddy, backups, and the built backend image against isolated PostgreSQL. It creates no cloud resources. Initial dependency/image downloads need internet access.

Infrastructure dependencies are pinned to `cfn-lint 1.60.0` and `guardpycfn 0.1.0`; they are not backend runtime dependencies. For the infrastructure check alone, install `infra/requirements-checks.txt` in a development virtual environment and run `bash scripts/check-infrastructure.sh`. Set `CP317_CHECKS_PYTHON` to that environment's Python path if it differs from `python3`. Validation uses packaged schemas and local Guard rules, with no AWS calls. The schema check and security rules passed locally; deliberate public-policy, wildcard-resource and wrong-Region mutations are rejected. CloudFormation service validation and real workload permissions still require the authorized project.

Package only after committing the reviewed changes. Record the full commit and checksums from the manifest; an archive does not include ignored secrets or uncommitted fixes. Do not substitute the old reviewed commit for the final migration-fixed release.

## Operator inputs

1. **Project and selected Region.** Confirm **317 Education Platform** and `us-east-2` in **AWS Settings → View all projects → Overview → Additional Info → Region**. Use the existing `cp317` CLI profile. The November 13, 2026 team handoff recorded a paid plan. On November 27 (Toronto time), the Free Tier API returned no plan record for this project. The project owner can confirm the current plan and spend limit in **AWS Settings → Billing**. Do not create regional resources in another Region.
2. **Service credential mechanism.** Bedrock uses the existing IoT role alias `cp317-production`. Its role needs `bedrock:InvokeModel` for the configured model and default Bedrock project. An individual team member’s console permissions are managed separately through AWS Settings.
3. **Release configuration.** Preserve the existing private Django/database settings, encryption key, S3 credentials and bucket, direct Caddy frontend mount, HTTPS origins and CloudFront origin ranges. The verified Lightsail setup uses the Compose `db` service. Read the Git branch and deployed commit from the Amplify job.
4. **Acceptance identities.** Prepare two distinct ordinary application accounts and a current-user-owned private smoke configuration file. These are application logins, not AWS credentials.

## Storage stack

The existing Lightsail backend uses `cp317-study-resources-studyresourcesbucket-n32oksemxyzb` from the `cp317-study-resources` stack. A separate stack named `cp317-study-resources-production` owns a different bucket. Leave the running app’s bucket, storage credentials and existing resources in place for a Bedrock rollout. The instructions below apply when provisioning or updating a storage environment.

The template checks the **actual `AWS::Region`** in a CloudFormation rule and rejects Regions other than `us-east-2`. It uses a generated bucket name, so staging and production stacks can remain distinct. `EnvironmentName=staging` tags a separate bucket only; it does not provision isolated staging hosting or a database.

Security settings:

- All four S3 Block Public Access settings are enabled; bucket-owner-enforced ownership disables ACLs.
- Default encryption is SSE-S3 (`AES256`), matching the backend upload adapter.
- Versioning is enabled. Bucket and bucket-policy deletion/replacement policies retain the existing data and TLS restriction.
- The bucket policy denies non-TLS requests for ordinary principals; the standard AWS-service exception avoids breaking service-to-service authorization contexts. It grants no public access.
- The workload policy allows only `GetObject`, `PutObject`, `DeleteObject`, and `AbortMultipartUpload` on this bucket's `resources/*`, with `aws:RequestedRegion=us-east-2`. `PutObject` covers multipart initiation, parts and completion. No ACL changes, bucket listing, version deletion, IAM administration or other buckets are allowed.
- Incomplete multipart uploads under `resources/` are aborted after one day. Completed objects and noncurrent versions have no automatic expiration.

The application lists resource metadata from PostgreSQL; it does not need S3 bucket-list permissions. Operator diagnostics and recovery need a separate authorized operator identity. Do not broaden the backend policy just to use the S3 console's object browser. See [AWS multipart permission mapping](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html#mpuAndPermissions) and [S3 security guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).

For an authorized storage deployment, first review an unexecuted change set.

```sh
aws --profile cp317 --region us-east-2 cloudformation deploy \
  --template-file infra/study-resources.yaml \
  --stack-name cp317-study-resources-production \
  --parameter-overrides EnvironmentName=production \
  --capabilities CAPABILITY_IAM \
  --no-execute-changeset
```

Review the generated change set in CloudFormation. It should contain the bucket, bucket policy and unattached managed policy only. Check project permissions and any service pre-deployment findings. Execute the reviewed change set through the console or its exact ARN only after approval, then wait for completion:

```sh
aws --profile cp317 --region us-east-2 cloudformation execute-change-set \
  --change-set-name REVIEWED_CHANGE_SET_ARN
aws --profile cp317 --region us-east-2 cloudformation wait stack-create-complete \
  --stack-name cp317-study-resources-production
aws --profile cp317 --region us-east-2 cloudformation describe-stacks \
  --stack-name cp317-study-resources-production \
  --query 'Stacks[0].Outputs' --output table
```

The waiter above is for initial creation; use `stack-update-complete` for a later reviewed update. Stop and inspect stack events if execution or the waiter fails. Copy `ResourceBucketName` to `S3_BUCKET_NAME`. Attach `BackendResourcesPolicyArn` only to the approved workload identity. These commands are operator instructions and were not run during local preparation. See the [AWS CLI change-set workflow](https://docs.aws.amazon.com/cli/latest/reference/cloudformation/deploy.html).

## Private backend configuration and preflight

Keep the stable application encryption key and database/Django secrets in the project’s approved secret store with access restricted to deployment and recovery operators. The host can receive the encryption key through `LOCAL_KEK_B64` or a read-only file selected by `LOCAL_KEK_B64_FILE`. Preserve its value across releases. Rotating it requires rewrapping the existing encrypted user records. [AWS Secrets Manager guidance](https://docs.aws.amazon.com/secretsmanager/latest/userguide/best-practices.html)

Use `sudoedit /etc/cp317/production.env` on the server and retain root ownership and mode `0600`. Keep the file outside source control and release archives. Do not print it, shell-source it, or pass secret values as command arguments.

```dotenv
RESOURCE_STORAGE_BACKEND=s3
S3_BUCKET_NAME=cp317-study-resources-studyresourcesbucket-n32oksemxyzb
AWS_CREDENTIAL_MODE=bedrock-iot
AWS_IOT_ROLE_ALIAS=cp317-production
AWS_IOT_CREDENTIAL_ENDPOINT=<existing project IoT credential endpoint>
BEDROCK_MODEL_ID=amazon.nova-lite-v1:0
BEDROCK_TIMEOUT_SECONDS=120
```

`LOCAL_KEK_B64` is the application's key-encryption key: URL-safe base64 encoding of **32 cryptographically random bytes**. It protects legacy encrypted Gemini keys stored for users. It is a local application secret; no AWS KMS resource is created or implied. Generate it once per environment and preserve it across releases and restores. Never use a test fixture, shared example, or another environment's key in production.

Before creating any production key, determine whether the database already contains encrypted user keys. If it does, recover the matching encryption key. Use the original key when restoring an existing database.

For a new environment with no encrypted records only, this command writes a new raw key to a private file without printing it and refuses to overwrite an existing file. Replace `/private/path` with an existing protected directory; do not run this as routine release setup:

```sh
python3 - <<'PY'
import base64
import os
import secrets

path = '/private/path/local_kek'
descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(descriptor, 'w') as output:
    value = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode('ascii')
    output.write(value + '\n')
PY
```

Use that raw file for runtime-file delivery, or transfer its value into the private backend environment using a trusted editor. Do not print it, paste it into chat/issues, or record it in terminal output. Keep a protected backup separately from the database dump and release archive, with access restricted to recovery operators. Database ciphertext needs its matching encryption key after restore. Losing or replacing the key makes existing stored Gemini keys unreadable; a newly generated key does not repair them. There is no automated key-rewrap/rotation procedure in this release, so do not rotate the value without a reviewed rewrap and recovery plan.

For local development, `npm run dev` generates secrets only when creating a new `.env`. If that file is missing but the standard local `cp317` database volume already exists, startup/setup stops before generating secrets; recover the previous environment instead. A failed Docker inventory also stops the operation.

Run `npm run setup:keys` for an existing local `.env` with no encryption-key assignment. The file must be regular, owned by the invoking user and private (`chmod 600 .env`). The helper uses a local Docker socket, starts only the development database, builds the backend check image, and performs a read-only database check without migrations or an application server. Production settings, database errors or existing encrypted records stop the append. It never replaces existing inline/file assignments, including empty or placeholder values, and respects inherited shell key settings; those need deliberate manual review.

The database remains running after the check. Run `npm run dev` afterward to start/recreate the application with the key. A leftover `.env.key-setup.lock` must be removed only after confirming no setup process is running. Keep local secrets private; sharing a repository does not require sharing encryption keys or database volumes.

### Production key delivery

Choose one method for the same stable key. The recommended file method keeps its value out of the container environment:

1. Store the **existing matching raw key** at `/etc/cp317/secrets/local_kek`, outside Git and release archives. The file contains only base64 text and an optional newline, not `LOCAL_KEK_B64=...`.
2. On the Linux server, keep the parent directory root-owned with mode `0700`. Give the key file to the backend's pinned UID `1000` with mode `0400` or `0600`. The Docker daemon mounts the protected source file; the backend process must be able to read the mounted file.
3. Pass the non-secret absolute host path as `CP317_KEK_FILE` on every release-directory command. The script automatically adds `compose.secrets.yaml`, mounts the secret only into the backend at `/run/secrets/local_kek`, sets `LOCAL_KEK_B64_FILE` and clears the inline `LOCAL_KEK_B64` value.

Run the [candidate preflight](#ai-configuration-and-release-preflight) with both the encryption key and workload certificate mounted.

Preflight rejects relative, missing, symlinked or permissive source files before building or touching the database. Pass both host paths for release-directory commands, including backups. Install the reviewed `infra/cp317` wrapper when switching to the verified release. The wrapper finds the standard key file and selects the certificate overlay for restarts and cron backups from `AWS_CREDENTIAL_MODE` in the private environment file. The source file must remain available for later container recreation. After an intentional change in delivery method, preserve the exact key value and use `restart-backend` as shown below. Raw Compose recreation without the overlay drops the key-file mount.

Compose file secrets are runtime bind mounts, not a managed secret vault. Host file ownership/mode determine access; `uid`, `gid` and `mode` entries in Compose do not repair permissions for a file-backed secret. See [Docker secret delivery](https://docs.docker.com/compose/how-tos/use-secrets/) and [file-backed permission limits](https://docs.docker.com/reference/compose-file/services/#secrets). Do not put this key in a Dockerfile, build argument, image layer or frontend build.

For environment-only key delivery, omit `CP317_KEK_FILE` from direct release scripts or set `CP317_KEK_FILE=''` to disable wrapper discovery. Retain the matching `LOCAL_KEK_B64` in the private `production.env`, and leave `LOCAL_KEK_B64_FILE` blank. Direct configuration of both a nonblank value and a file is rejected. The runtime overlay handles that choice explicitly by clearing the inline value.

### GitHub Actions secrets

GitHub secrets are inputs for authorized Actions workflows. They are not tracked files, are not downloaded by `git clone`, and do not automatically populate a developer's `.env`, Docker containers or Amplify settings. The current CI uses disposable test data and needs no production secret. There is no deployment workflow that retrieves/injects the production encryption key in this repository. See [GitHub's workflow-secret documentation](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions).

If the team later adds an approved deployment workflow, first configure the `staging` or `production` GitHub environment manually and review its protection rules and secret access. Only after confirming the existing database's matching key, an authorized operator can use the helper with that **existing raw file**:

```sh
npm run secrets:github -- --environment production --key-file /private/path/existing-local-kek
```

The helper uses the existing authenticated `gh` session, requires the environment to exist, validates the private raw 32-byte base64 key, and checks secret names before uploading. It refuses an already-listed `LOCAL_KEK_B64` and sends the value through standard input without printing it or putting it in command arguments. Run **one operator at a time**: the metadata check and GitHub's upsert are separate operations, not an atomic create-only guarantee. Key replacement/rotation requires a separate reviewed process.

No real key upload was run during this preparation. The helper does not create environments, configure protection rules, deploy, or make a workflow consume the secret. An approved deployment workflow must still explicitly retrieve/inject the runtime file. Never make production secrets available to untrusted pull-request code or upload a newly generated key just to fill an empty GitHub field.

### AI configuration and release preflight

When an authenticated student asks for a summary or a quiz, Django sends the saved note to Amazon Nova Lite using the Bedrock Runtime `Converse` API in `us-east-2`. The Bedrock client explicitly selects `cp317-production` and requires the certificate credential process. Students can generate from a note after signing in. Older encrypted user-key records remain available for legacy account management and recovery.

Set `AWS_CREDENTIAL_MODE=bedrock-iot` in the private production environment and pass `CP317_BEDROCK_IDENTITY_DIR=/etc/cp317/aws` to the candidate release script. The overlay mounts the SDK profile, certificate and private key read-only in the backend. The S3 client uses the same environment credentials it used before the upgrade. Keep the host’s existing S3 settings, including `AWS_REGION` for signing requests in its bucket’s region. Bedrock always targets `us-east-2`. `compose.aws.yaml` with `CP317_AWS_IDENTITY_DIR` is for deployments whose certificate role already serves both S3 and Bedrock.

From the new reviewed release directory, run preflight before deployment:

```sh
sudo env CP317_RELEASE=REVIEWED_SHORT_SHA CP317_ENV_FILE=/etc/cp317/production.env \
  CP317_KEK_FILE=/etc/cp317/secrets/local_kek CP317_BEDROCK_IDENTITY_DIR=/etc/cp317/aws \
  ./scripts/production.sh preflight --require-ai
```

Omit `CP317_KEK_FILE` only when deliberately retaining environment-only key delivery. `deploy` repeats preflight before database changes. The offline check always requires a valid encryption key from the selected source, even if AI is not yet enabled. `preflight --require-ai` additionally requires the regional `BEDROCK_MODEL_ID` and checks the configured certificate mounts and endpoint offline. It catches missing/placeholder configuration and selected-Region/storage mistakes, but does not query the database or prove cloud credentials, a bucket connection or a live provider call. Migration preconditions independently check existing usernames and report targets. Back up before migrations, preserve database/certificate volumes, and use the [release procedure](deployment.md#release-an-update). A frontend push can trigger Amplify automatically, so release a compatible backend first and verify exact frontend/backend commits.

**Existing-key compatibility gate:** after starting the database, `production.sh deploy` runs `python manage.py check_key_storage` with the candidate runtime configuration, before the backup/schema check, migrations or application service update. It reads every existing `UserAPI` record and verifies decryption with that key. A wrong key, corrupt envelope or database error stops deployment; an older schema without the key table is allowed. The command writes no records and prints no keys or decrypted values. Passing offline preflight alone is insufficient: a correctly formatted replacement key can still be incompatible with stored ciphertext. This gate does not rotate or rewrap keys.

After cutover, confirm that the active-release pointer matches the running image and Compose directory. Use the installed wrapper for later model settings, certificate changes or key-delivery changes with the database already running.

```sh
sudo cp317 restart-backend --require-ai
```

Omit `--require-ai` when AI remains intentionally disabled. The command builds and runs offline preflight plus the same read-only stored-key compatibility gate before recreating only the backend. A failed check leaves the existing backend running; it does not migrate the database or automatically undo a later startup failure. Do not replace this command with raw Compose recreation, and never generate a replacement encryption key just to pass preflight.

The corrected `forums/0004_group_visibility_and_tags.py` migrates legacy groups to private. Editing this migration is appropriate only because this branch is unreleased. If any database already applied the earlier public-default `0004`, stop for a reviewed visibility-remediation plan; do not fake or rerun the migration. Record the existing migration state before release.

`forums/0007_merge_votes_and_resources.py` joins the teammate's voting migrations with the visibility/resource history. Keep both sets of original migrations and apply the normal migration graph; do not rename duplicate-numbered siblings or fake them. Existing votes, private groups and resources must survive the upgrade. Post/comment deletion now marks content removed, keeping its reports and file metadata for recovery; hosted checks must verify that removed posts and their downloads are inaccessible.

The backend defaults to a 120-second deadline, allows two in-flight generations per process and sends one attempt per request. To investigate a failed request, record the AWS request ID, UTC time, Region, model ID and error category without copying the note or chat. The [Bedrock runbook](deployment.md#enable-amazon-bedrock-for-note-chat-and-quizzes) describes escalation for `Operation not allowed`.

## Hosted smoke check

Create a private file such as `/private/path/cp317-smoke.env` with mode `0600`, owned by the invoking user. Use one literal, **unquoted** `KEY=VALUE` per line; do not use `export`, shell substitutions or escapes. Only the documented smoke keys are accepted. File values override matching environment variables.

```dotenv
CP317_SMOKE_BASE_URL=https://YOUR_FRONTEND_ORIGIN
CP317_SMOKE_USERNAME=FIRST_EXISTING_APPLICATION_USER
CP317_SMOKE_PASSWORD=PRIVATE_PASSWORD
CP317_SMOKE_SECOND_USERNAME=SECOND_EXISTING_APPLICATION_USER
CP317_SMOKE_SECOND_PASSWORD=PRIVATE_PASSWORD
CP317_SMOKE_DOWNLOAD_HOST=EXACT_TRUSTED_S3_DOWNLOAD_HOST
```

Use the frontend origin without `/api`. Set the exact S3 redirect hostname generated by this adapter for this bucket, not a wildcard. Verify the hostname from a controlled application download; do not record its complete signed URL. The script refuses untrusted redirect hosts, remote HTTP and symlink/permissive credential files. It never shell-sources the file or prints credentials.

```sh
# Validates inputs only; no HTTP requests.
python3 scripts/smoke-deployment.py --env-file /private/path/cp317-smoke.env --check-config

# After authorized deployment: writes labeled acceptance fixtures to the chosen app.
python3 scripts/smoke-deployment.py --env-file /private/path/cp317-smoke.env

# Optional. Invokes Amazon Bedrock and saves a generated quiz. Model usage is billable.
python3 scripts/smoke-deployment.py --env-file /private/path/cp317-smoke.env --ai
```

The default run checks sessions/CSRF, note and fixture-quiz persistence, groups/join/leave/privacy, replies, MD/PDF upload/download bytes, reports and moderation. It also creates one fake personal API key to check authenticated save, metadata-only listing, CSRF and ownership, then deletes only that fake key in cleanup before any optional AI calls. Cleanup is attempted even after a failed assertion; a failed deletion stops the run and may leave the fake record. Use dedicated acceptance accounts. Existing saved keys are untouched. The other timestamp/UUID-labelled `CP317 smoke` fixtures remain; the script does not delete existing user data or silently clean those fixtures. `--single-account` is explicitly partial, not equivalent evidence. Use isolated staging first; the current develop frontend shares production API/data. Local loopback HTTP requires the explicit development override and must not be enabled for hosted acceptance.

Before `--ai`, verify the running backend image, enabled model and workload certificate overlay. Use a dedicated test account and a non-sensitive note. Check the summary against the note, generate a quiz, save it and reopen it. Also download an existing private study resource to confirm that the same host still reaches its original S3 bucket.

Record timestamp, result, fixture label and both deployed commits. The HTTP script does not replace browser acceptance, accessibility review, restart persistence, backup recovery or human AI-quality review. Check those through the existing runbook. S3 tests in the ordinary unit suite use mocks; only an authorized real upload/download establishes the cloud connection.

## Recovery, retention and cost decisions

Database dumps contain resource metadata, not S3 bytes. Test a database restore and object-version recovery together using approved fixtures. The backend cannot delete historical versions. Normal deletion on a versioned bucket adds a delete marker, so recovery requires an authorized operator; [S3 versioning behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) explains the distinction.

Databases upgraded from the Gemini release can contain legacy encrypted user keys. Restore testing must supply the matching, separately protected `LOCAL_KEK_B64` and confirm decryption using an approved fixture without exposing the plaintext. A successful database restore alone does not prove that stored provider keys remain usable.

Moderation hides a resource from new API access. A previously issued download URL can remain usable for up to five minutes, subject to credential expiry; soft removal does not purge its bytes. Failed upload cleanup is best-effort and can leave an orphan if storage cleanup also fails. PDF signature checks do not scan malware or establish full structural validity.

The template intentionally adds no access-log destination or monitoring service. Before wider use, decide whether existing project audit/logging can cover object access. S3 server access logs need a separate destination in the same project and Region, with a scoped logging-service policy; do not log the bucket into itself. Log storage/access and any additional monitoring incur costs. See [S3 logging setup](https://docs.aws.amazon.com/AmazonS3/latest/userguide/enable-server-access-logging.html).

Versioning retains full object copies, and retained buckets remain billable after stack deletion. Incomplete-upload cleanup reduces abandoned-part storage only; it is not a completed-object retention policy. Review [S3 pricing](https://aws.amazon.com/s3/pricing/) for storage, requests and transfer. Agree with the project owner whether successful resources should be kept after the course or removed under an explicit data-retention decision. Do not delete a stack or purge versions as routine deployment cleanup.

For each release, record the deployed backend and frontend versions, current project and spend status, signed-in summary and quiz results, an existing S3 download, and restart and recovery checks. Track isolated staging, branch controls and instructor evidence separately.
