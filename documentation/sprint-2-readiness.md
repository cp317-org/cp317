# Sprint 2 readiness review

Reviewed November 13, 2026. Base: `develop` at `d52608b4c799df7ec6138de6d93daa99f8501453`. Implementation branch: `feature/sprint-2-readiness`. These changes have not been pushed or deployed during this review. Follow-up preparation fixes the legacy-group privacy migration and adds the [AWS handoff](aws-handoff.md), offline production preflight, private S3 template, full local release checker and reproducible release packaging.

## Team work preserved

The original review started from `develop` at the baseline above, including Gavin Marshall’s modular frontend, reports and threaded replies, and the registration/forums work credited in Git to IronRebar. The original commits remain ancestors; no history was rewritten. Notes, quizzes, the account workspace, discussions, community layout, shared styles, and licensed fonts remain. Changes connect existing screens to persistent APIs and repair observed failures.

The original branch review inspected nine remote branches. `sprint-2-frontend` and the prior implementation branches were already incorporated into that `develop`; the two old scaffold branches lag behind it. The open dispatch/instruction PRs need team reconciliation rather than blind merging. Their exact branch/commit inventory is available in Git and the review document. The live hosting branch is unchanged.

The removed community category/image fields were nonpersistent prototype controls. Names, descriptions, tags and privacy remain. The deleted `frontend/src/styles.css` was unused; `frontend/src/shared/styles/` is the active stylesheet tree. Local project instructions remain on the developer machine but are excluded from source control.

## Follow-up integration: personal Gemini keys

Dylan's [key-storage change at `b284bb3`](https://github.com/cp317-org/cp317/commit/b284bb324627b4cd252f7204b5b49e8dbfd428cb) arrived after the original audit. Its encrypted per-user storage and create/list/delete feature are being integrated with the readiness work. These are follow-up changes, not defects attributed to the original `d52608b` baseline.

The original `/keys` entry rendered outside the signed-in application shell. The integrated [key panel](../frontend/src/shared/api/apiKeys.tsx) is reachable through signed-in navigation and protected `/keys` routing, and uses the shared CSRF/error transport. It distinguishes loading failures from an empty list, serializes saves/deletes, confirms deletion, preserves failed drafts, and clears secret input on confirmed expiry or navigation/sign-out. Responses expose only record ID and creation time. [Panel/client regressions](../frontend/src/shared/api/apiKeys.test.ts) and [shell integration tests](../frontend/src/app/ApiKeys.integration.test.tsx) cover the flow; frontend validation now passes 105 tests plus strict TypeScript and production build. These tests use mocked HTTP, not a live provider.

The release configuration now includes a stable `LOCAL_KEK_B64` encryption key. New local environments generate it once; existing environments are preserved. Production preflight requires a valid private key, and recovery needs the matching key separately from the database dump. AI prefers the user's saved key; the explicit server `GEMINI_API_KEY` fallback applies only when no user key exists. Corrupt stored keys fail safely instead of silently switching credentials. `GEMINI_MODEL` remains required. See the [configuration and secret-management handoff](aws-handoff.md#private-backend-configuration-and-preflight) for the managed-store recommendation, current private-environment delivery and unimplemented KMS/rotation limits.

The smoke client now checks personal-key authentication, CSRF, metadata-only listing and ownership using a fake key, then deletes only that synthetic record before optional real AI calls. Its 14 safety tests pass; live merged-application acceptance and the final backend rerun are recorded separately when complete. Existing user keys are not modified by this check.

## Findings, fixes and code evidence

Before links point to the immutable reviewed commit. After and test links point to the current repository files. The accompanying Git patch contains exact before/after lines.

| Priority | Observed problem | Before | Implemented fix / after | Regression evidence |
| --- | --- | --- | --- | --- |
| P1 | Upgrade could make legacy groups public | [Original default](../backend/forums/migrations/0004_group_visibility_and_tags.py) | Existing groups are now set private during the unreleased migration, while new groups retain their supported visibility choices. | [Historical upgrade/access regression](../backend/forums/test_migrations.py) |
| P1 | Private community posts could become global | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/app/CollaborationRoutes.tsx) | Posts now carry a group; every group, post, reply, report and resource applies visibility and membership checks. [Code](../backend/forums/permissions.py) | [Test/code](../backend/forums/test_groups.py) |
| P1 | Groups and memberships disappeared on reload | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/features/communities/useCommunities.ts) | Persistent groups and owner-protected membership APIs replace component-only state; legacy owners receive memberships. [Code](../backend/forums/views.py) | [Test/code](../frontend/src/features/communities/Communities.integration.test.tsx) |
| P1 | Cloud file sharing had no implementation | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/core/urls.py) | MD/PDF uploads store metadata in PostgreSQL and bytes outside it; local adapter works now, private S3 adapter awaits live configuration. [Code](../backend/resources/views.py) | [Test/code](../backend/resources/tests.py) |
| P1 | AI requests had no explicit application deadline | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/core/gemini.py) | An async deadline cancels stalled provider work; two concurrent operations reserve capacity for ordinary requests; retries are bounded. [Code](../backend/core/gemini.py) | [Test/code](../backend/core/test_ai_failures.py) |
| P1 | Registration normalized too late and could race | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/core/serializers.py) | Normalize before validating username length/characters; compare password with candidate user; enforce case-insensitive uniqueness in PostgreSQL. [Code](../backend/core/serializers.py) | [Test/code](../backend/core/test_registration.py) |
| P2 | Reports could target hidden or removed content | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/forums/serializers.py) | Validate target visibility and exactly one target, including resources. [Code](../backend/forums/serializers.py) | [Test/code](../backend/forums/test_moderation.py) |
| P2 | There was no in-app moderator workflow | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/forums/views.py) | Scoped queues support remove/dismiss; only staff or authorized group roles can resolve reports. [Code](../frontend/src/features/discussions/ModerationPanel.tsx) | [Test/code](../backend/forums/test_moderation.py) |
| P2 | Refresh could retain moderated posts or replies | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/features/discussions/useDiscussions.ts) | Replace authoritative list snapshots instead of merging removed records back into memory. [Code](../frontend/src/features/discussions/useDiscussions.ts) | [Test/code](../frontend/src/features/discussions/useDiscussions.test.ts) |
| P2 | Concurrent response refresh could duplicate a reply | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/features/discussions/useDiscussions.ts) | Upsert returned replies by ID, making overlapping list/create results stable. [Code](../frontend/src/features/discussions/useDiscussions.ts) | [Test/code](../frontend/src/features/discussions/useDiscussions.test.ts) |
| P2 | Submitting a form could erase newly typed text | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/features/discussions/PostComments.tsx) | Lock pending inputs and retain content on failure across post, reply, report and community forms. [Code](../frontend/src/features/discussions/PostComments.tsx) | [Test/code](../frontend/src/features/discussions/PostComments.test.tsx) |
| P2 | Field validation errors were obscured by generic text | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/shared/api/forum-client.ts) | Shared request handling reads wrapped field errors, sends CSRF, and handles JSON and multipart bodies. [Code](../frontend/src/shared/api/request.ts) | [Test/code](../frontend/src/shared/api/request.test.ts) |
| P2 | Expired logout could leave a stale signed-in shell | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/frontend/src/app/ApplicationShell.tsx) | Clear cached identity on session rejection and show auth errors across the shell. [Code](../frontend/src/features/workspace/useWorkspace.ts) | [Test/code](../frontend/src/app/ApiSession.test.tsx) |
| P2 | AI metrics could omit failures or log invalid quizzes as success | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/backend/core/gemini.py) | Log complete operations after validation at INFO with outcome/duration/request ID and no note or prompt text. [Code](../backend/core/views.py) | [Test/code](../backend/core/test_ai_failures.py) |
| P2 | Backup verification checked only three table counts | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/scripts/production.sh) | Verify all public table contents and sequences, tolerate row reordering, and always clean scratch databases. [Code](../scripts/production.sh) | [Test/code](../scripts/production.test.mjs) |
| P2 | Release branches lacked uniform CI and retained production checks | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/.github/workflows/ci.yml) | Run CI on all pushes, allow manual dispatch, and retain real PostgreSQL upgrade/production middleware/backup checks. [Code](../.github/workflows/ci.yml) | [Test/code](../scripts/test_production.py) |
| P3 | Documentation and duplicate assets drifted from the app | [Code](https://github.com/cp317-org/cp317/blob/d52608b4c799df7ec6138de6d93daa99f8501453/documentation/file-tree.txt) | Refresh API/runbook/file references, retain historical evidence with dates, remove the unused stylesheet and local-only instruction file from tracked source. [Code](../documentation/README.md) | [Test/code](../frontend/src/main.tsx) |

## What was already sound

The baseline was more developed than “frontend tested by hand only” suggests: its latest successful CI run included 52 Python tests, 60 frontend tests and two Node script tests, plus build/type checks and Compose startup. Existing code already tested invalid notes, authentication/CSRF, ownership and several AI output failures. See [baseline CI run 43347437467](https://github.com/cp317-org/cp317/actions/runs/43347437467). This does not prove those results were included in the submitted report, nor that cloud acceptance checks were complete.

The current architecture keeps provider secrets on the server, uses session authentication with CSRF, scopes notes and quizzes by owner, validates AI output before saving, freezes backend dependencies with hashes, and separates local and production settings. Those foundations were preserved.

## Retained validation

| Check | Result | Limits |
| --- | --- | --- |
| Django suite against PostgreSQL 17 | 102 passed before personal-key integration; merged rerun pending | Includes forums, registration, privacy, resources, invalid notes and AI failure simulations. |
| Frontend suite | 105 passed after personal-key integration | Component/client tests; not live-cloud evidence. |
| Node script suite | 9 passed | Seven backup/deploy safety cases plus local environment setup. |
| Hosted smoke-client safety tests | 14 passed | Includes local transport, private credential-file handling and synthetic-key cleanup; no real cloud requests. |
| Release packaging safety tests | 3 passed | Exact source archive, ignored-secret exclusion and frontend environment isolation. |
| Strict TypeScript and production build | Passed | Static frontend build, not a deployed application. |
| Production middleware and schema upgrade | Two tests passed | Real PostgreSQL; synthetic forwarded HTTPS, no public Caddy TLS handshake. |
| Backup/restore harness | Passed | Disposable PostgreSQL; content/sequence verification and scratch cleanup. |
| Production Compose and pinned Caddy configuration | Passed | Configuration validation without cloud changes. |
| Migration drift | None | Existing conflicting usernames/report targets intentionally stop migration for review. |
| Local browser | Signed in, viewed groups/member controls, resource link and moderation queue, submitted a reply; AI-unconfigured error retained the prompt | Uses sample data, local files and real PostgreSQL; no successful live AI or S3 call claimed. |

Run `npm test`, `npm run build`, `npm run test:backend`, `bash scripts/check-production-config.sh` and `bash scripts/test-backup.sh`. Run `scripts/test_production.py` only with explicit disposable PostgreSQL settings and `CP317_DISPOSABLE_TESTS=1`. CI retains these checks.

The edited `forums/0004` has not been deployed from this branch. A database that already applied its earlier public-default version needs separately reviewed visibility remediation; Django does not rerun an edited migration. Do not fake migration history or discard records.

## Remaining work before cloud acceptance

1. Review the local application and patch. Complete the instructor’s evidence matrix with exact test names, timestamps and commits rather than marking a feature Done from implementation alone. Only visible pages 2–5 of the live seven-page Sprint 2 Word document were inspected; the submitted Sprint 1 PDF was not available for direct comparison.
2. Refresh AWS access, confirm plan/spend status and `us-east-2`, configure the private S3 bucket and service credentials, and test real uploads, downloads, denial and recovery. Database dumps do not back up object bytes.
3. Coordinate backend and frontend releases. The existing Amplify develop frontend shares production API/data; create isolated staging before treating it as a test environment. Require reviewed CI checks; branch protection/rules availability needs owner review.
4. Verify sign-in/CSRF, privacy, persistence after restart, moderation, file access and backup recovery over the actual hosted path. Local production middleware checks are not equivalent to real TLS, Amplify routing or server restart evidence.
5. Supply the stable encryption key and Gemini model privately, then exercise a saved user key or an explicitly approved server fallback. Complete matching-key restore evidence and the managed secret-delivery gate. Measure actual latency and answer/quiz quality; deadline/capacity/error tests do not establish live provider availability.
6. Keep full UX4 accessibility acceptance, pagination/load testing, storage quotas, malware scanning and automated object retention as explicit remaining work. Current PDF validation checks the file signature; it does not establish that a document is safe or structurally valid. Public lists are unpaginated and need bounded APIs before broader use.

See the [release gates and operator procedure](deployment.md#sprint-2-release-gates). No cloud resources were created, changed or removed during this implementation.
