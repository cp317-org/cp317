# Sprint 2 acceptance record

This record separates implemented behavior, retained test evidence and hosted acceptance. A merged pull request or successful deployment does not by itself satisfy the [Definition of Done](../CONTRIBUTING.md#testing-and-definition-of-done).

## Evidence baseline

- **Merged implementation:** [PR #13](https://github.com/cp317-org/cp317/pull/13), commit [`4795c45f90216799b1b635c9c7e2193956c6377c`](https://github.com/cp317-org/cp317/commit/4795c45f90216799b1b635c9c7e2193956c6377c), on `develop`.
- **Merged CI:** [run 43544490910](https://github.com/cp317-org/cp317/actions/runs/43544490910), successful `frontend`, `backend` and `compose` jobs for that commit.
- **Retained local release validation, November 13, 2026 (Toronto):** 400 tests passed: 205 Django/PostgreSQL, 134 frontend, 42 Node script, 14 smoke-client safety, three packaging and two production middleware/upgrade tests. The [readiness review](sprint-2-readiness.md#retained-validation) records additional configuration, migration, backup and local acceptance checks and their limits.
- **Accessibility follow-up, November 13, 2026 (Toronto):** 140 frontend tests, strict TypeScript and the production frontend build passed. This includes six new focus, modal, progress-announcement and contrast regressions. Nine local Chrome checks also passed as detailed below.
- **Full deployment-preparation validation, November 13, 2026 (Toronto):** the subsequent complete release checker passed **428 tests**: 225 Django/PostgreSQL, 140 frontend, 44 Node script, 14 smoke-client safety, three packaging and two production middleware/upgrade tests. Storage and workload-identity schema/security checks, deliberate unsafe-mutation checks, production Compose/Caddy checks, real disposable PostgreSQL backup restoration, migration checks and read-only key/identity mounts also passed. The local log is `/tmp/cp317-aws-release-check.log` (completed at approximately 10:23 p.m. Toronto). This validates the follow-up working tree locally; GitHub CI for the final follow-up commit is still pending.
- **Infrastructure checkpoint:** AWS CLI access is connected, the project is paid/active, and both production storage and workload-identity stacks reached `CREATE_COMPLETE` in `us-east-2`. The managed application secret has been created. These results do not establish runtime credential issuance, application storage access, secret recovery or hosted acceptance.
- **Application checkpoint:** the application was still on the earlier `e4776b7` release before the Sprint 2 deployment. Hosted results remain pending below until a dated run identifies the new frontend and backend commits. A usable Gemini provider key has not been supplied; the shared `LOCAL_KEK_B64` example is an encryption-key example, not a Gemini credential, and is unsuitable as a production secret.

The BE-1/BE-2/BE-3 labels below follow the reported database/storage/hosting acceptance gaps. The earlier review inspected pages 2–5 of the then-seven-page Word document. The current document displays eight pages and 1,569 words; this follow-up inspected pages 1–3 and 5–6, including the browser checks and Product Owner acceptance text. The full current checklist and exact UX4 criteria still need reconciliation. Do not infer missing story criteria or mark the whole sprint Done from this matrix alone.

## Course document checkpoints

These are the statuses recorded in the inspected Word document, not claims that the current source code is missing the corresponding implementation. Reconcile the workbook after the deployment and confirming checks.

| Course document evidence | Recorded status and scope |
| --- | --- |
| Page 3, BE2.1.3, debugging connections | In Progress |
| Page 3, BE2.1.4, moving large files/assets to cloud storage | Not Started |
| Page 5, BE-1 browser check: the app can save/retrieve through the backend | Passed in the local environment; hosted confirmation still required |
| Page 5, BE-2 browser check: "Upload a test PDF, refresh the page, and download it." | Result blank; complete and record the actual hosted browser check |
| Page 6, Product Owner acceptance | UI-4, UI-6, UX-2, UI-5, REP-1 and BE-1 accepted based on checks in a local test environment; automated backend regressions for UI-1, UI-2 and UI-3 also recorded as passing |

The recorded Product Owner acceptance is local review evidence. It does not establish an independent review of the final pull request, isolated staging acceptance, successful live AI calls or acceptance of the newly deployed release.

## Acceptance matrix

| Area and required behavior | Retained automated/local evidence | Hosted acceptance still required | Result |
| --- | --- | --- | --- |
| **BE-1: database and persistence** — notes, quizzes and community data retain their owners and survive reloads/upgrades. | [`StudyApiTests.test_note_create_update_and_reload_preserve_markdown_and_owner`](../backend/core/test_study.py), `test_quiz_save_retrieve_and_note_edits_preserve_questions`; [`MigrationUpgradeTests.test_sprint_one_database_upgrades_without_losing_notes_or_quizzes`](../scripts/test_production.py); [forum upgrade tests](../backend/forums/test_migrations.py). Local two-user/restart checks and the course's local Product Owner acceptance are recorded. | Create/edit/save/reopen using two hosted users; verify denied cross-user requests and persistence after backend restart. Record migration state and preservation of existing data. | Local acceptance recorded; hosted pending |
| **BE-2: private study resources** — Markdown/PDF bytes persist and only authorized users can retrieve them. | [`ResourceTests.test_upload_list_download_and_reload_preserve_bytes_and_owner`](../backend/resources/tests.py), `test_pdf_upload_download_preserves_bytes_and_attachment_type`, `test_private_and_removed_content_cannot_be_downloaded_or_reported`. Local file checks passed; S3 unit tests use mocked responses. The production storage and identity stacks are created. | Complete the course's PDF upload → page refresh → download browser check. Verify real S3 byte comparison, outsider denial, removed-content denial and missing/denied-object behavior; confirm bucket privacy and backend permission scope. | Infrastructure created; hosted pending |
| **BE-3: hosting and release** — the compatible frontend/backend operate over HTTPS with a healthy database. | [CI](../.github/workflows/ci.yml), [production configuration checks](../scripts/check-production-config.sh), [`ProductionJourneyTests.test_production_session_storage_and_community_journey`](../scripts/test_production.py). Production middleware tests simulate forwarded HTTPS. | Record both deployed commits, health results through frontend and backend origins, HTTPS routing, private/no-store API responses and successful restart. Verify release/rollback compatibility. | Pending |
| **Registration and sign-in** — sessions, logout and CSRF protection work through the hosted frontend. | [`SessionTests.test_login_token_rotation_authenticated_writes_and_logout`](../backend/core/test_study.py); [`RegistrationTests.test_registration_hashes_password_rotates_csrf_and_starts_session`](../backend/core/test_registration.py); [frontend session regressions](../frontend/src/app/ApiSession.test.tsx). | Browser registration/login/logout, rejected unauthenticated requests, rejected writes without CSRF and two-user isolation through the real Amplify route. | Pending |
| **Notes and invalid input** — Markdown is preserved; empty/invalid input cannot corrupt existing data. | [`StudyApiTests.test_invalid_notes_and_unsupported_methods`](../backend/core/test_study.py), `test_invalid_quiz_drafts_never_persist`; [Markdown rendering tests](../frontend/src/shared/components/Markdown.test.tsx). | Confirm visible validation and retained drafts/data in the hosted browser; verify safe rendering using a non-sensitive XSS fixture. | Pending |
| **AI explanations and quizzes** — valid output works; timeouts/errors and malformed output fail safely. | [`AIDeadlineTests.test_hanging_provider_is_cancelled_and_client_is_closed`](../backend/core/test_ai_failures.py); `AIFailureApiTests.test_failures_have_safe_statuses_and_preserve_existing_data`; [`StudyApiTests.test_invalid_provider_output_is_502_not_a_saved_quiz`](../backend/core/test_study.py). Provider calls are simulated in these tests. | Supply a usable Gemini provider key privately and configure the model. Record explanation/follow-up, quiz generation/save/reopen, measured latency, controlled failure handling and human content-quality review using the dedicated user's key or explicit server fallback. | Blocked: provider key unavailable |
| **Communities, voting and moderation** — membership controls visibility and actions, including after removal. | [group/privacy tests](../backend/forums/test_groups.py), [moderation tests](../backend/forums/test_moderation.py), [concurrent/access voting tests](../backend/forums/test_voting.py), [collaboration UI regressions](../frontend/src/app/CollaborationRoutes.test.tsx). | Two-user private/public group journeys, join/leave, replies, votes, reporting and authorized moderation; confirm inaccessible content disappears after membership/removal changes. | Pending |
| **Keys and recovery** — provider keys remain private and recoverable with their matching encryption key. | [key API tests](../backend/core/test_api_keys.py), [stored-key compatibility tests](../backend/core/test_key_storage.py), [historical key upgrade test](../backend/core/test_key_migrations.py), [backup restore harness](../scripts/test-backup.sh), and [process-credential tests](../backend/config/test_aws_credentials.py). The managed application secret and identity stack are created; local mount/SDK checks passed. | Verify managed secret delivery and workload credential issuance/renewal; restore a database with its matching key and verify a dedicated fixture without logging plaintext. Recover a resource object/version as well as its metadata. | Infrastructure created; runtime/recovery pending |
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
| Environment and public origin | Pending |
| Selected Region | `us-east-2`; production storage and identity stacks created there |
| Infrastructure checkpoint | Storage and identity stacks `CREATE_COMPLETE`; managed application secret created; application release acceptance still pending |
| Frontend commit and build/job | Pending |
| Backend commit and image | Pending |
| Run timestamp and operator | Pending |
| Fixture label and redacted log/artifact | Pending |
| Real provider model and credential path used (no secret) | Blocked: Gemini provider key unavailable; no real provider call performed |
| Passed checks, failures and follow-up issue links | Pending |
| Independent reviewer and review link | Pending |

For each rerun, retain the earlier result and add the new timestamp/commits. Mark a row passed only when its required hosted/browser evidence is linked. A failure stays open until the fix and confirming rerun are recorded.

## Limits and scope decisions

The existing `develop` frontend shares the production API/database; it is not isolated staging. Record that limitation or provision isolated staging before using that label. The Definition of Done permits documenting unavailable staging, but deployment-dependent acceptance still requires its real target environment.

Pagination/load testing, upload quotas, malware scanning, automated object retention and enforced branch controls remain explicit work or scope decisions. The available course evidence does not establish that each is a Sprint 2 requirement. Public lists need bounded APIs before broader use, and PDF signature validation does not establish that a file is safe. Keep these limitations visible when handing off the application.
