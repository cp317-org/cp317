# Sprint 2 acceptance record

This record separates implemented behavior, retained test evidence and hosted acceptance. A merged pull request or successful deployment does not by itself satisfy the [Definition of Done](../CONTRIBUTING.md#testing-and-definition-of-done).

## Evidence baseline

- **Merged implementation:** [PR #13](https://github.com/cp317-org/cp317/pull/13), commit [`4795c45f90216799b1b635c9c7e2193956c6377c`](https://github.com/cp317-org/cp317/commit/4795c45f90216799b1b635c9c7e2193956c6377c), on `develop`.
- **Merged CI:** [run 43544490910](https://github.com/cp317-org/cp317/actions/runs/43544490910), successful `frontend`, `backend` and `compose` jobs for that commit.
- **Retained local release validation, November 13, 2026 (Toronto):** 400 tests passed: 205 Django/PostgreSQL, 134 frontend, 42 Node script, 14 smoke-client safety, three packaging and two production middleware/upgrade tests. The [readiness review](sprint-2-readiness.md#retained-validation) records additional configuration, migration, backup and local acceptance checks and their limits.
- **Accessibility follow-up, November 13, 2026 (Toronto):** 140 frontend tests, strict TypeScript and the production frontend build passed. This includes six new focus, modal, progress-announcement and contrast regressions. Nine local Chrome checks also passed as detailed below.
- **Full deployment-preparation validation, November 13, 2026 (Toronto):** the subsequent complete release checker passed **428 tests**: 225 Django/PostgreSQL, 140 frontend, 44 Node script, 14 smoke-client safety, three packaging and two production middleware/upgrade tests. Storage and workload-identity schema/security checks, deliberate unsafe-mutation checks, production Compose/Caddy checks, real disposable PostgreSQL backup restoration, migration checks and read-only key/identity mounts also passed. The local log is `/tmp/cp317-aws-release-check.log` (completed at approximately 10:23 p.m. Toronto). This remains the pre-deployment local run; later fixes have separate CI evidence.
- **Deployed-backend CI:** [run 43553051415](https://github.com/cp317-org/cp317/actions/runs/43553051415) succeeded for [`f5d886cb55ccafcfe4eeda02246e283b47904a84`](https://github.com/cp317-org/cp317/commit/f5d886cb55ccafcfe4eeda02246e283b47904a84), with **430 tests**: 227 Django/PostgreSQL, 140 frontend, 44 Node script, 14 smoke-client safety, three packaging and two production middleware/upgrade tests. These counts replace neither the earlier 400-test baseline nor its retained history.
- **Infrastructure checkpoint:** both production storage and workload-identity stacks are `CREATE_COMPLETE` in `us-east-2`. Actual SDK process-credential issuance, scoped S3 operations, managed-secret delivery, full-table database restoration, matching-key fixture recovery and original S3 object-version recovery passed. SDK renewal is unit-tested; a real renewal across credential expiry has not been observed.
- **Application checkpoint:** backend `f5d886c` is deployed and healthy; matching Amplify frontend job `6` succeeded on November 13, 2026 at 10:49:29 p.m. Toronto. Prior frontend job `5` for `a074eff` also succeeded. Two-user HTTP acceptance passed against the production route after the regional S3 fix. A controlled backend restart preserved the original session, acceptance records and both resource downloads. Chromium UI Markdown/PDF uploads, page refresh, matching-byte downloads and logout/sign-in persistence also passed. Full accessibility/course reconciliation and independent final review remain open. The earlier `e4776b7` release is retained as pre-upgrade history.
- **Live AI:** deferred until the teammate supplies a usable Gemini provider key. The shared `LOCAL_KEK_B64` example was an encryption-key example, not a Gemini credential, and was not used as the production secret. No successful real-provider call is claimed.

The BE-1/BE-2/BE-3 labels below follow the reported database/storage/hosting acceptance gaps. The earlier review inspected pages 2–5 of the then-seven-page Word document. The current document displays eight pages and 1,569 words; this follow-up inspected pages 1–3 and 5–6, including the browser checks and Product Owner acceptance text. The full current checklist and exact UX4 criteria still need reconciliation. Do not infer missing story criteria or mark the whole sprint Done from this matrix alone.

## Course document checkpoints

These are the statuses recorded in the inspected Word document, not claims that the current source code is missing the corresponding implementation. Reconcile the workbook after the deployment and confirming checks.

| Course document evidence | Recorded status and scope |
| --- | --- |
| Page 3, BE2.1.3, debugging connections | In Progress |
| Page 3, BE2.1.4, moving large files/assets to cloud storage | Not Started |
| Page 5, BE-1 browser check: the app can save/retrieve through the backend | Word records a local pass; hosted save/retrieve and restart confirmation have now passed as recorded below. Workbook reconciliation remains. |
| Page 5, BE-2 browser check: "Upload a test PDF, refresh the page, and download it." | Result was blank in Word; the actual hosted journey now passed in Chromium with exact downloaded-byte verification. Workbook reconciliation remains. |
| Page 6, Product Owner acceptance | UI-4, UI-6, UX-2, UI-5, REP-1 and BE-1 accepted based on checks in a local test environment; automated backend regressions for UI-1, UI-2 and UI-3 also recorded as passing |

The recorded Product Owner acceptance is local review evidence. It does not establish an independent review of the final pull request, isolated staging acceptance, successful live AI calls or acceptance of the newly deployed release.

## Acceptance matrix

| Area and required behavior | Retained automated/local evidence | Hosted evidence and remaining checks | Result |
| --- | --- | --- | --- |
| **BE-1: database and persistence** — notes, quizzes and community data retain their owners and survive reloads/upgrades. | [`StudyApiTests.test_note_create_update_and_reload_preserve_markdown_and_owner`](../backend/core/test_study.py), `test_quiz_save_retrieve_and_note_edits_preserve_questions`; [`MigrationUpgradeTests.test_sprint_one_database_upgrades_without_losing_notes_or_quizzes`](../scripts/test_production.py); [forum upgrade tests](../backend/forums/test_migrations.py). Local two-user/restart checks and the course's local Product Owner acceptance are recorded. | Hosted note/quiz ownership and sign-out/sign-in persistence passed. Browser note save/reload/preview passed. Production dumps before migration and after fixtures passed full-table restore verification. Controlled backend recreation preserved the existing session, all checked records and both file downloads. | Hosted persistence and recovery checks passed |
| **BE-2: private study resources** — Markdown/PDF bytes persist and only authorized users can retrieve them. | [`ResourceTests.test_upload_list_download_and_reload_preserve_bytes_and_owner`](../backend/resources/tests.py), `test_pdf_upload_download_preserves_bytes_and_attachment_type`, `test_private_and_removed_content_cannot_be_downloaded_or_reported`; `ResourcePresigningTests.test_download_redirect_uses_the_regional_host_and_sigv4_scope_without_network` uses the real SDK offline. | Hosted HTTP bytes/privacy/moderation checks, scoped AES256 S3 operations and original-version recovery passed. Chromium completed PDF and Markdown UI upload → full page refresh → download with exact bytes/SHA-256, including later logout/sign-in persistence. Safari refresh and both PDF/Markdown downloads passed separately with matching bytes; its upload picker could not be completed through the available controls. | Hosted HTTP/S3/recovery and Chromium browser journey passed |
| **BE-3: hosting and release** — the compatible frontend/backend operate over HTTPS with a healthy database. | [CI](../.github/workflows/ci.yml), [production configuration checks](../scripts/check-production-config.sh), [`ProductionJourneyTests.test_production_session_storage_and_community_journey`](../scripts/test_production.py). Production middleware tests simulate forwarded HTTPS. | Backend `f5d886c` is healthy, matching frontend job `6` succeeded, and hosted HTTP plus controlled backend-restart checks passed. No compatible Sprint 2 application/schema rollback has been exercised; prior `a074eff` has the known S3 URL defect. | Deployment/HTTP/restart passed; rollback unverified |
| **Registration and sign-in** — sessions, logout and CSRF protection work through the hosted frontend. | [`SessionTests.test_login_token_rotation_authenticated_writes_and_logout`](../backend/core/test_study.py); [`RegistrationTests.test_registration_hashes_password_rotates_csrf_and_starts_session`](../backend/core/test_registration.py); [frontend session regressions](../frontend/src/app/ApiSession.test.tsx). | Hosted HTTP login/logout, CSRF, cookie and two-user isolation passed. Safari login and Chromium UI logout/sign-in passed on the live release. A fresh-account browser registration journey has not been recorded. | HTTP and browser login/logout passed; browser registration unrecorded |
| **Notes and invalid input** — Markdown is preserved; empty/invalid input cannot corrupt existing data. | [`StudyApiTests.test_invalid_notes_and_unsupported_methods`](../backend/core/test_study.py), `test_invalid_quiz_drafts_never_persist`; [Markdown rendering tests](../frontend/src/shared/components/Markdown.test.tsx). | Safari empty-note validation, valid save/reload and preview passed; an unconfigured-AI `503` was observed. A hosted non-sensitive XSS fixture produced no image/script elements, event-handler attributes or JavaScript URLs; bold formatting and the original title remained intact. | Recorded input and rendering browser checks passed |
| **AI explanations and quizzes** — valid output works; timeouts/errors and malformed output fail safely. | [`AIDeadlineTests.test_hanging_provider_is_cancelled_and_client_is_closed`](../backend/core/test_ai_failures.py); `AIFailureApiTests.test_failures_have_safe_statuses_and_preserve_existing_data`; [`StudyApiTests.test_invalid_provider_output_is_502_not_a_saved_quiz`](../backend/core/test_study.py). Provider calls are simulated in these tests. | Expected unconfigured-AI `503` observed. The teammate will supply a usable Gemini key later. Then configure the model and record explanation/follow-up, quiz generation/save/reopen, latency, controlled failure handling and human quality review. | Live provider acceptance deferred: key unavailable |
| **Communities, voting and moderation** — membership controls visibility and actions, including after removal. | [group/privacy tests](../backend/forums/test_groups.py), [moderation tests](../backend/forums/test_moderation.py), [concurrent/access voting tests](../backend/forums/test_voting.py), [collaboration UI regressions](../frontend/src/app/CollaborationRoutes.test.tsx). | Hosted HTTP group audience/membership and group-owner resource moderation passed. Chromium reopened a private community/post after full reload; files, a reply and an upvote persisted after UI logout/sign-in. Visible membership-revocation/removal transitions have not been separately recorded in the hosted browser. | Recorded HTTP and browser persistence checks passed |
| **Keys and recovery** — provider keys remain private and recoverable with their matching encryption key. | [key API tests](../backend/core/test_api_keys.py), [stored-key compatibility tests](../backend/core/test_key_storage.py), [historical key upgrade test](../backend/core/test_key_migrations.py), [backup restore harness](../scripts/test-backup.sh), and [process-credential tests](../backend/config/test_aws_credentials.py). | Managed-secret retrieval matched delivery; real process credentials issued. Both hosted dumps restored with matching fingerprints; restored synthetic-key decryption and original S3 version recovery passed. Scratch databases and the synthetic live key were removed. SDK refresh passed unit tests; real renewal across expiry was not observed. | Hosted delivery/issuance/recovery passed; live renewal unobserved |
| **UX4 accessibility** — meet the course's complete accessibility acceptance criteria. | 140 frontend tests passed, including six new focus, modal, progress and contrast regressions; nine local Chrome keyboard, dialog, reflow and reduced-motion checks passed. See the local check record below. | Reconcile the exact course criteria; confirm the hosted flows and remaining labels/errors, zoom, rendered contrast and assistive-technology checks as applicable. Local fixture checks are not full accessibility acceptance. | Local checks passed; full acceptance pending |
| **Review and course evidence** — final changes and migrations reviewed; workbook, GitHub and blog reflect actual outcomes. | Implementation/regression evidence is linked in the [readiness review](sprint-2-readiness.md). The course document records Product Owner acceptance of the listed stories in a local environment. | Record an independent teammate's final PR review, resolve comments, reconcile the full course checklist, and update the workbook/GitHub/blog with actual results and dates. | Local Product Owner acceptance recorded; final review/evidence pending |

## Local accessibility follow-up

Checked at **November 13, 2026, 9:58:52 p.m. Toronto** (`2026-11-14T02:58:52.824Z`) in Chrome `157.0.8103.52` at `http://127.0.0.1:5174`. These checks used browser-demo data and intercepted API fixtures. They do not establish hosted behavior, real backend integration or screen-reader conformance. The local evidence artifact is `output/review/sprint-2-accessibility-browser-checks.json`.

| Check | Result |
| --- | --- |
| Workspace reflows without horizontal page overflow at 1440, 768, 390 and 320 CSS pixels. | Passed |
| Keyboard library disclosure moves focus into the library; Tab reaches its controls. | Passed |
| Choosing a note returns focus to the editor. | Passed |
| Native quiz radio options support arrow-key selection and scoring. | Passed |
| Keyboard section navigation moves focus to visible main content. | Passed |
| Dialog opens with focus inside and contains keyboard focus. | Passed |
| Escape dismisses the dialog and restores its trigger. | Passed |
| Community, discussion and API-key pages reflow at 320 CSS pixels. | Passed |
| Reduced-motion preference removes transitions. | Passed |

The new focus regressions are `moves focus to the active page after section navigation` in [App.navigation.test.tsx](../frontend/src/App.navigation.test.tsx), `moves focus to the page after opening and leaving a discussion` in [CollaborationRoutes.test.tsx](../frontend/src/app/CollaborationRoutes.test.tsx), and `releases the modal and restores its trigger after repeated effect setup` in [Modal.test.tsx](../frontend/src/shared/components/Modal.test.tsx). Two deferred-provider tests in [StudyPanel.test.tsx](../frontend/src/features/workspace/StudyPanel.test.tsx) verify chat/quiz progress and announced failures; [theme.test.ts](../frontend/src/shared/styles/theme.test.ts) checks control-boundary contrast across neutral surfaces. The 140-test frontend run, TypeScript check and build passed locally; retain a separate CI result for the final commit.

Input borders were darkened to `#878792`, measuring 3.55:1 against white and at least 3.13:1 against the other neutral surfaces. Static text-token pairs measured at least 5.30:1. Chat progress was moved outside the busy log, and chat/quiz progress uses persistent polite live regions. These static measurements and DOM tests do not replace rendered-page contrast and screen-reader acceptance. The measurement record is `output/review/sprint-2-contrast-check.json`.

## Hosted run record

Use dedicated application accounts and non-sensitive fixtures. Do not record passwords, provider keys, encryption keys, private note content or complete signed download URLs. Follow the [AWS handoff](aws-handoff.md#hosted-smoke-check) and [production runbook](deployment.md#accounts-and-acceptance-checks); a smoke-script pass does not replace browser, accessibility, restart, recovery or AI-quality checks.

| Field | Recorded value |
| --- | --- |
| Environment and public origin | Production, `https://production.d3j5now5dnu5kv.amplifyapp.com`; this is not isolated staging |
| Selected Region | `us-east-2`; production storage and identity stacks created there |
| Infrastructure checkpoint | Storage and identity stacks `CREATE_COMPLETE`; managed-secret delivery, actual credential issuance, scoped S3 probe and recovery checks passed |
| Frontend commit and build/job | `f5d886cb55ccafcfe4eeda02246e283b47904a84`, Amplify job `6`, `SUCCEED`; ended `2026-11-13T22:49:29.994-05:00` |
| Backend commit | `f5d886cb55ccafcfe4eeda02246e283b47904a84`; deployed and healthy |
| Successful HTTP run time | November 13, 2026, approximately 10:47–10:48 p.m. Toronto; the matching frontend publication completed afterward |
| Fixture label and operator log | `CP317 smoke 20261114T034750Z-ea24ae32`; `/tmp/cp317-hosted-smoke-regional.log` |
| Real provider model and credential path used (no secret) | Deferred: Gemini provider key unavailable; no successful real provider call performed |
| Passed HTTP checks | Health; authentication/CSRF/cookies; note/quiz isolation; personal-key CRUD/ownership; group audiences/membership; private Markdown/PDF downloads; group-owner moderation; sign-out/sign-in persistence |
| Browser evidence | Safari login, note validation/save/reload/preview, expected unconfigured-AI `503`, resource refresh and matching PDF/Markdown downloads; full-page reload retained the session and four saved notes. Chromium UI PDF/Markdown upload-refresh-download, logout/sign-in with files/reply/upvote preserved, and safe rendering of the non-sensitive XSS fixture also passed. |
| Independent reviewer and review link | Pending |

For each rerun, retain the earlier result and add the new timestamp/commits. Mark a row passed only when its required hosted/browser evidence is linked. A failure stays open until the fix and confirming rerun are recorded.

### Hosted browser evidence

Checks ran on the actual production frontend/backend `f5d886c` with private-community fixtures; these were not intercepted API responses. The operator artifact is `output/review/aws-hosted-browser-checks.json`.

| Check | Recorded outcome |
| --- | --- |
| Chromium PDF journey | UI upload of a 594-byte PDF, full-page reload, private community/post reopening and download click passed. Downloaded SHA-256: `65a0715fff1bf194401909ed195fe53a202daeac64d765e5f372509c5e4b0212`, identical to the uploaded bytes. |
| Chromium Markdown journey | UI upload of a 135-byte Markdown file, full-page reload and download click passed. Downloaded SHA-256: `ae4df1bc10687ea41e19e33cf2ae65c43114c93794407369f69fb6617a90bfae`, identical to the uploaded bytes. |
| UI logout/sign-in persistence | Both resources, a reply and an upvote remained after logout and sign-in. |
| Hosted rendering fixture | Non-sensitive XSS fixture rendered without image/script elements, event-handler attributes or JavaScript URLs. Normal bold formatting and the unchanged title were verified. This establishes the tested rendering behavior, not a general security certification. |
| Safari scope | Login and note checks passed. Resource refresh and both downloads passed; the local 594-byte PDF and 135-byte Markdown file matched their uploaded bytes at November 13, 11:03:17 and 11:03:56 p.m. Toronto respectively. Full-page reload restored the session and four saved notes; the final view was the Sprint 2 deployment review note's Preview. Safari file-picker automation left upload disabled, so no Safari upload pass is claimed. The complete course PDF journey passed in Chromium. |

Fresh-account browser registration, visible membership-revocation/removal transitions and complete assistive-technology/course accessibility acceptance are not established by these recorded journeys.

### Recovery and identity evidence

| Check | Recorded outcome |
| --- | --- |
| Workload storage probe | `/tmp/cp317-live-storage-probe.log`: SDK `custom-process` credentials issued; real upload/download with AES256 encryption passed; bucket listing and reads/writes outside `resources/` denied; deleted-object access denied |
| Managed-secret delivery | Authorized retrieval matched the existing Django/database values and the newly initialized, unique encryption key delivered privately to the backend |
| Pre-migration database backup | `/var/backups/cp317/cp317-20261114T033739Z-753457.dump`; full public-table content and sequence fingerprints passed; operator log `/tmp/cp317-hosted-restore-before.log` |
| Post-fixture database backup | `/var/backups/cp317/cp317-20261114T034126Z-756042.dump`; full public-table content and sequence fingerprints passed; operator log `/tmp/cp317-hosted-restore-after.log` |
| Final post-browser backup | `/var/backups/cp317/cp317-20261114T040553Z-765831.dump` created after browser checks; not separately restored. The two preceding dumps passed restoration, and all production containers were healthy at the final check. |
| Encrypted-key recovery | Restored post-fixture database passed `check_key_storage` with the matching encryption key; `/tmp/cp317-hosted-key-recovery.log`. Scratch databases were verified gone, and the synthetic key was removed from the live database. |
| S3 version recovery | Original object version restored by an authorized operator and downloaded with matching bytes |
| Backend-restart persistence | `sudo cp317 restart-backend` passed on `f5d886c`; backend container identity changed and health returned database-ready. The original authenticated session remained usable. Record fingerprints matched for the acceptance user's three notes, two quizzes, three groups, three forums and two resources. Both downloads matched their pre-restart SHA-256 hashes: 47-byte Markdown and 594-byte PDF. Started `2026-11-14T03:58:47.119942Z`, finished `2026-11-14T03:59:10.995697Z` (November 13, 10:58–10:59 p.m. Toronto); evidence `output/review/aws-restart-persistence.json`. No fixture was created or deleted by this check. |
| Credential renewal | SDK refresh unit test passed; actual first issuance passed; no hour-long live observation across credential expiry |
| Rollback | No compatible Sprint 2 application or migration rollback exercised. Restore checks use scratch databases and do not roll back production. `a074eff` is not a suitable known-good target because it has the S3 URL defect. |

### Failed attempts and confirming fixes

| Attempt or issue | Fix and confirming evidence |
| --- | --- |
| An inherited `AWS_DEFAULT_PROFILE` could take precedence over the selected workload profile. | [`c6f6d4f`](https://github.com/cp317-org/cp317/commit/c6f6d4fe0729683c75d042122bce0be1ba501084) sets both SDK profile variables in the overlay and rejects conflicting configuration. Unit and real-container profile checks passed; live issuance subsequently used `custom-process`. |
| The first CI attempt could not clean container-owned test fixture files. | [`a074eff`](https://github.com/cp317-org/cp317/commit/a074eff5a3f5d50f66a131e358889ae479fc2b8c) corrected fixture cleanup. Subsequent CI passed. Amplify job `5` succeeded for this commit, but that does not make its backend suitable for rollback. |
| First hosted smoke fixture `CP317 smoke 20261114T033943Z-5f788772` failed on file download because the global S3 signed URL returned `307`; retained log `/tmp/cp317-hosted-smoke.log`. | [`f5d886c`](https://github.com/cp317-org/cp317/commit/f5d886cb55ccafcfe4eeda02246e283b47904a84) uses regional virtual-hosted S3 URLs and adds a real-SDK offline presigning regression. The full two-user HTTP rerun with fixture `CP317 smoke 20261114T034750Z-ea24ae32` passed; CI run `43553051415` passed. |

Retain these earlier outcomes rather than relabeling failed runs as passes. Preserve only redacted logs with the course evidence; local `/tmp` paths are operator artifacts, not committed attachments.

## Limits and scope decisions

The existing `develop` frontend shares the production API/database; it is not isolated staging. Record that limitation or provision isolated staging before using that label. The Definition of Done permits documenting unavailable staging, but deployment-dependent acceptance still requires its real target environment.

Pagination/load testing, upload quotas, malware scanning, automated object retention and enforced branch controls remain explicit work or scope decisions. The available course evidence does not establish that each is a Sprint 2 requirement. Public lists need bounded APIs before broader use, and PDF signature validation does not establish that a file is safe. Keep these limitations visible when handing off the application.
