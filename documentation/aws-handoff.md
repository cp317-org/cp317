# AWS release handoff

The repository prepares the existing **Lightsail backend and PostgreSQL, Caddy HTTPS, and Amplify frontend** for release. The storage template adds one private S3 bucket and its access policies in `us-east-2`. It creates no hosting, database, credentials, human identities, or new application architecture. Nothing in this handoff has been deployed.

Start with local review and the checks below. The remaining operator work is to verify project access, create the reviewed storage stack, supply private backend configuration, deploy the reviewed commit, and record hosted acceptance. Follow the existing [deployment runbook](deployment.md) for the server and Amplify release sequence.

## Files and commands ready locally

| Item | Purpose |
| --- | --- |
| [`infra/study-resources.yaml`](../infra/study-resources.yaml) | Private, encrypted, versioned bucket; TLS policy; scoped backend managed policy. |
| [`infra/study-resources.guard`](../infra/study-resources.guard) | Retained security checks for region, privacy, encryption, retention and permission scope. |
| [`scripts/check-infrastructure.sh`](../scripts/check-infrastructure.sh) | Offline schema/security validation and deliberate unsafe-mutation checks. |
| [`infra/production.env.example`](../infra/production.env.example) | Required backend configuration names; contains no usable credentials. |
| `python manage.py check_release` | Offline production configuration check; `--require-ai` also requires Gemini settings. It does not contact S3/Gemini or establish credential validity. |
| `bash scripts/check-release.sh` | Local checks using disposable databases and services. |
| `python3 scripts/package-release.py` | Packages clean committed source, frontend build and checksum manifest under `output/release`; does not deploy. |
| [`scripts/smoke-deployment.py`](../scripts/smoke-deployment.py) | Explicit HTTP acceptance against a chosen hosted origin after release. |

Use Python 3.12 or newer, Node 24 or newer, and a running Docker engine with Compose. Run the full local release check from the repository root:

```sh
bash scripts/check-release.sh
python3 scripts/package-release.py
```

The release checker installs missing infrastructure tools into a disposable virtual environment. It also checks the frontend, smoke client, package builder, production Compose/Caddy, backups, and the built backend image against isolated PostgreSQL. It creates no cloud resources. Initial dependency/image downloads need internet access.

Infrastructure dependencies are pinned to `cfn-lint 1.60.0` and `guardpycfn 0.1.0`; they are not backend runtime dependencies. For the infrastructure check alone, install `infra/requirements-checks.txt` in a development virtual environment and run `bash scripts/check-infrastructure.sh`. Set `CP317_CHECKS_PYTHON` to that environment's Python path if it differs from `python3`. Validation uses packaged schemas and local Guard rules, with no AWS calls. The schema check and security rules passed locally; deliberate public-policy, wildcard-resource and wrong-Region mutations are rejected. CloudFormation service validation and real workload permissions still require the authorized project.

Package only after committing the reviewed changes. Record the full commit and checksums from the manifest; an archive does not include ignored secrets or uncommitted fixes. Do not substitute the old reviewed commit for the final migration-fixed release.

## Operator inputs

1. **Project and selected Region.** Confirm **317 Education Platform** and `us-east-2` in **AWS Settings → View all projects → Overview → Additional Info → Region**. Use the existing `cp317` CLI profile. The latest plan check could not complete because the session expired, so paid/free plan and spend status remain unverified. Refresh authorized access before deployment, run `aws --profile cp317 freetier get-account-plan-state`, and review **AWS Settings → Billing**. Do not create regional resources in another Region.
2. **Service credential mechanism.** Select the approved backend workload identity and a renewable SDK credential source. The template produces an unattached policy, not a login, role, team member or access key. Keep human access managed through the project's existing team process.
3. **Release configuration.** Supply the private Django/database secrets, exact backend/Amplify HTTPS origins, CloudFront origin ranges, stack bucket output, and optional Gemini key/model. Confirm the current Amplify branch mapping; the display name alone is not its Git branch.
4. **Acceptance identities.** Prepare two distinct ordinary application accounts and a current-user-owned private smoke configuration file. These are application logins, not AWS credentials.

## Storage stack

The template checks the **actual `AWS::Region`** in a CloudFormation rule and rejects Regions other than `us-east-2`. It uses a generated bucket name, so staging and production stacks can remain distinct. `EnvironmentName=staging` tags a separate bucket only; it does not provision isolated staging hosting or a database.

Security settings:

- All four S3 Block Public Access settings are enabled; bucket-owner-enforced ownership disables ACLs.
- Default encryption is SSE-S3 (`AES256`), matching the backend upload adapter.
- Versioning is enabled. Bucket and bucket-policy deletion/replacement policies retain the existing data and TLS restriction.
- The bucket policy denies non-TLS requests for ordinary principals; the standard AWS-service exception avoids breaking service-to-service authorization contexts. It grants no public access.
- The workload policy allows only `GetObject`, `PutObject`, `DeleteObject`, and `AbortMultipartUpload` on this bucket's `resources/*`, with `aws:RequestedRegion=us-east-2`. `PutObject` covers multipart initiation, parts and completion. No ACL changes, bucket listing, version deletion, IAM administration or other buckets are allowed.
- Incomplete multipart uploads under `resources/` are aborted after one day. Completed objects and noncurrent versions have no automatic expiration.

The application lists resource metadata from PostgreSQL; it does not need S3 bucket-list permissions. Operator diagnostics and recovery need a separate authorized operator identity. Do not broaden the backend policy just to use the S3 console's object browser. See [AWS multipart permission mapping](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html#mpuAndPermissions) and [S3 security guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).

After the owner authorizes cloud work, create a change set without executing it:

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

Use `sudoedit /etc/cp317/production.env` on the server and retain root ownership and mode `0600`. Keep the file outside source control and release archives. Do not print it, shell-source it, or pass secret values as command arguments.

```dotenv
RESOURCE_STORAGE_BACKEND=s3
S3_BUCKET_NAME=STACK_RESOURCE_BUCKET_NAME
AWS_REGION=us-east-2
GEMINI_API_KEY=
GEMINI_MODEL=
GEMINI_TIMEOUT_SECONDS=60
```

The backend container reads this file using Compose `env_file`. Its SDK uses the standard [credential chain](https://docs.aws.amazon.com/boto3/latest/guide/credentials.html). A host CLI login/profile does not automatically appear inside the container, and this Compose configuration does not mount host credential files. If an approved temporary-credential process supplies `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN`, store them only in the private backend environment and renew/recreate the container before they expire. Environment credentials do not renew themselves. Do not use team members' broad administrator credentials as the runtime identity or put credentials in `VITE_*`/Amplify frontend settings.

From the new reviewed release directory, run preflight before deployment:

```sh
sudo env CP317_RELEASE=REVIEWED_SHORT_SHA CP317_ENV_FILE=/etc/cp317/production.env \
  ./scripts/production.sh preflight
```

`deploy` repeats preflight before database changes. The offline check catches missing/placeholder configuration and selected-Region/storage mistakes; it does not query the database or prove cloud credentials, a bucket connection or a live provider call. Migration preconditions independently check existing usernames and report targets. Back up before migrations, preserve database/certificate volumes, and use the [release procedure](deployment.md#release-an-update). A frontend push can trigger Amplify automatically, so release a compatible backend first and verify exact frontend/backend commits.

The corrected `forums/0004_group_visibility_and_tags.py` migrates legacy groups to private. Editing this migration is appropriate only because this branch is unreleased. If any database already applied the earlier public-default `0004`, stop for a reviewed visibility-remediation plan; do not fake or rerun the migration. Record the existing migration state before release.

The 60-second Gemini deadline is **provisional**, not a measured provider promise. A prior timeout reportedly cut off valid slow responses. Measure the chosen model and the full Amplify/Caddy path before tuning this value; check the proxy request budget too. Cancellation does not guarantee that the provider stops generation or charges. The application does not automatically retry AI calls. If ordinary requests routinely need longer than the hosted request budget, use a designed asynchronous job flow in a later increment instead of removing the bound or repeatedly increasing it. Keep Gemini settings private; `--require-ai` validates configuration only.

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

# Optional, explicitly exercises billable real Gemini calls and saves a generated quiz.
python3 scripts/smoke-deployment.py --env-file /private/path/cp317-smoke.env --ai
```

The default run checks sessions/CSRF, note and fixture-quiz persistence, groups/join/leave/privacy, replies, MD/PDF upload/download bytes, reports and moderation. It retains timestamp/UUID-labelled `CP317 smoke` fixtures; it does not delete existing user data or silently clean the fixtures. `--single-account` is explicitly partial, not equivalent evidence. Use isolated staging first; the current develop frontend shares production API/data. Local loopback HTTP requires the explicit development override and must not be enabled for hosted acceptance.

Record timestamp, result, fixture label and both deployed commits. The HTTP script does not replace browser acceptance, accessibility review, restart persistence, backup recovery or human AI-quality review. Check those through the existing runbook. S3 tests in the ordinary unit suite use mocks; only an authorized real upload/download establishes the cloud connection.

## Recovery, retention and cost decisions

Database dumps contain resource metadata, not S3 bytes. Test a database restore and object-version recovery together using approved fixtures. The backend cannot delete historical versions. Normal deletion on a versioned bucket adds a delete marker, so recovery requires an authorized operator; [S3 versioning behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) explains the distinction.

Moderation hides a resource from new API access. A previously issued download URL can remain usable for up to five minutes, subject to credential expiry; soft removal does not purge its bytes. Failed upload cleanup is best-effort and can leave an orphan if storage cleanup also fails. PDF signature checks do not scan malware or establish full structural validity.

The template intentionally adds no access-log destination or monitoring service. Before wider use, decide whether existing project audit/logging can cover object access. S3 server access logs need a separate destination in the same project and Region, with a scoped logging-service policy; do not log the bucket into itself. Log storage/access and any additional monitoring incur costs. See [S3 logging setup](https://docs.aws.amazon.com/AmazonS3/latest/userguide/enable-server-access-logging.html).

Versioning retains full object copies, and retained buckets remain billable after stack deletion. Incomplete-upload cleanup reduces abandoned-part storage only; it is not a completed-object retention policy. Review [S3 pricing](https://aws.amazon.com/s3/pricing/) for storage, requests and transfer. Agree with the project owner whether successful resources should be kept after the course or removed under an explicit data-retention decision. Do not delete a stack or purge versions as routine deployment cleanup.

Remaining cloud gates are project/plan/spend verification, workload credentials and renewal, real S3/Gemini acceptance, coordinated HTTPS release, isolated staging, branch controls, restart/recovery evidence and the final instructor evidence matrix. No cloud permission or success is inferred from local validation.
