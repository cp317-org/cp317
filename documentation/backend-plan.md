# CP317 backend structure and implementation

**Historical scope — November 13, 2026:** the implementation snapshot and checklist statuses below precede the later AWS deployment of `f5d886c`. Historical findings and counts are preserved. Use the [current Sprint 2 acceptance record](sprint-2-acceptance.md) for deployed behavior, hosted evidence and remaining acceptance work.

The Django, Django REST Framework (DRF), and PostgreSQL backend supports owned Markdown notes, Gemini study tools, saved practice quizzes, groups, discussions, shared resources, and moderation. This document describes the current implementation and preserves the dated Sprint 1 evidence below.

The core notes/AI/quiz implementation was recorded on October 29, 2026 with the frontend in [PR #3](https://github.com/cp317-org/cp317/pull/3). The Sprint 2 changes below are local implementation work as of November 13, 2026. Use the [frontend API contract](frontend-api.md) for exact payloads and the [Sprint 1 plan](sprint-1.md) for historical traceability. Code and automated tests do not change the workbook status or establish team acceptance, live storage readiness, or real Gemini quality.

**First milestone:** a student signs in, creates a note, refreshes the browser, and gets the same note back from PostgreSQL.

## Scope and architecture

The React frontend calls Django under `/api/`. Django authenticates the user, validates inputs, reads/writes PostgreSQL, and calls Gemini when requested. Only Django holds the Gemini key. Store personal Markdown notes as text in PostgreSQL. Shared Markdown/PDF resources have database metadata and private file bytes, using local storage for development or a configured S3 backend; this does not assert that a cloud bucket has been provisioned or verified.

| Requirement | Backend work |
| --- | --- |
| UI-1 / UI-7 | Create, edit, list, and retrieve the student's saved notes. The current frontend searches the returned library locally. |
| UI-2 | Explain a saved note and answer follow-up prompts using the conversation supplied by the frontend. |
| UI-3 | Generate a quiz draft, then save it only when the student chooses Save; list saved quizzes. |
| BE-1 | Versioned database migrations, persistent records, ownership checks, and retrieval tests. |

Reuse Django authentication. Students can register through the CSRF-protected registration endpoint; Django admin remains available for staff management. Ordinary students do not need staff permissions. The frontend restores the current session or shows sign-in/registration, and clears private workspace state when the session ends.

Password-reset email, video generation, course/folder tables, persistent chat history, following, and quiz-attempt tracking remain outside this increment. The current practice quiz reveals answers to the browser and scores locally; it is not a secure graded assessment.

## Sprint 2 changes — November 13, 2026

| Area | Implemented behavior | Boundary and verification |
| --- | --- | --- |
| Groups and membership (UI-5) | Create groups with name, description, tags, and public/private visibility. Public groups support joining/leaving; owners add existing users to private groups and assign member, moderator, or co-owner roles. | Group creation and owner membership are atomic. Owners cannot remove/demote their own membership. Owner edits and member-management writes recheck authority under a group row lock; joining is serialized with visibility changes. Private groups and their content are hidden from nonmembers except staff. |
| Discussions/questions/replies (UI-4/UI-6/UX-1/UX-2) | Shared standalone or group posts, course-tagged study questions, visible feeds, comments, and nested replies. The frontend searches loaded results. | Group posting/replying requires membership or staff access. Parents must belong to the same discussion and cannot be removed. The existing parent checks now have regression tests; they were already present before this sprint-completion work. |
| Shared resources | Upload nonempty UTF-8 Markdown or PDF-signature files up to 10 MiB, list them within a discussion, and download as attachments. | Resource access inherits the discussion's visibility. Server-generated storage keys are not exposed. Removed resources cannot be downloaded. Storage failures produce safe errors; unsuccessful metadata creation triggers byte cleanup. Local and mocked-storage checks do not prove cloud availability. |
| Reporting/moderation (REP-1/REP-2) | Report one visible post, comment, or shared file with a reason. Staff have a global queue; group owners/co-owners/moderators have queues for their groups. Remove hides content; dismiss preserves it. | Target visibility is checked before creating a report. A database constraint enforces one target. Resolution records moderator, time, and action; soft removal retains content for review. Report locking prevents conflicting resolutions. |
| Registration | Normalize and validate usernames before saving; check passwords against the candidate username; start a session after successful registration. | A database unique index enforces case-insensitive usernames under competing requests. The migration stops with an explanation if existing duplicates need correction. CSRF, password hashing, duplicate/invalid input, and throttling have tests. |
| Personal AI keys | Preserve Dylan’s encrypted per-user key storage. The latest saved key is used; only users without a saved key can use an explicitly configured server fallback. | Keys use authenticated envelope encryption and are bound to user/record IDs. List/create return metadata only; deletion is owner-scoped. Missing/corrupt encryption configuration fails safely. See the [API contract](frontend-api.md#personal-api-keys). |
| AI service | The SDK and the whole provider call share a 120-second deadline by default. Shorter positive deadlines are supported. Each call gets one attempt. At most two provider operations run per process. | Over-capacity/unconfigured requests return 503; timeout returns 504; invalid provider output returns 502. Operation logs include request ID, duration, and final validation outcome, without note text or secrets. Tests use fake providers, including a cancelled hanging request. |

`forums.permissions` is the common visibility/role policy used by both forums and resources. Public means readable by signed-in users, not anonymously accessible. Group responses distinguish actual membership (`joined`, `role`) from capabilities (`can_post`, `can_view_members`), so staff access does not masquerade as membership.

Migration `forums.0004` converts legacy comma-separated tags to JSON arrays, keeps existing groups private, and backfills owner memberships. `resources.0001` depends on that migration; `forums.0005` then adds resource report targets and resolution data. Existing malformed report targets must be corrected before the constraint is installed; the migration does not silently discard reports. The upgrade regression preserves legacy groups, escaped tags, and reports.

The forums suite currently has 40 passing PostgreSQL tests, including the legacy upgrade check. The consolidated final verification record belongs in the readiness/release documentation, rather than replacing the dated Sprint 1 counts below. Local preview, team acceptance, a real Gemini round trip, cloud storage verification, and deployment remain separate checks. Array feeds are intentionally retained for current clients; pagination and invitation/ownership-transfer workflows are not implemented.

## Database tables

The personal-study models and encrypted API-key records live in `core`. `forums` adds groups, memberships, posts, comments, and reports; `resources` stores file metadata. Use Django migrations for schema changes. The core application fields listed below are required/non-null; optional community relationships are described in the Sprint 2 section and API contract.

### Existing Django tables

| Table | Purpose | Implementation |
| --- | --- | --- |
| `auth_user` | Student identity and password hashes | Reuse the configured Django user model through `settings.AUTH_USER_MODEL`. Do not create a second users/password table. |
| `django_session` | Logged-in browser sessions | Reuse Django session handling and migrations. |

Django also maintains its normal permission, admin, and migration tables; leave them framework-managed.

### `core_note`

| Column | PostgreSQL type / Django field | Rules |
| --- | --- | --- |
| `id` | UUID / `UUIDField(primary_key=True)` | Server-generated `uuid.uuid4`; serialize as a string. |
| `owner_id` | Foreign key / `ForeignKey(settings.AUTH_USER_MODEL)` | Set from `request.user`; type matches the user primary key. Never client-editable. |
| `title` | `varchar(200)` / `CharField` | Nonblank, at most 200 characters. |
| `content` | `text` / `TextField` | Markdown; nonblank, at most 100,000 characters through validation. Preserve formatting. |
| `created_at` | Timestamp with time zone / `DateTimeField` | Server-set on creation. |
| `updated_at` | Timestamp with time zone / `DateTimeField` | Server-updated on every successful edit. |

Order the library by `updated_at DESC, id DESC`. Add an index on `(owner_id, updated_at)` for the owner-filtered list. Use `CASCADE` for account deletion. The public `Note` response exposes only `id`, `title`, `content`, and `updated_at`.

### `core_quiz`

| Column | PostgreSQL type / Django field | Rules |
| --- | --- | --- |
| `id` | UUID / `UUIDField(primary_key=True)` | Server-generated UUID; serialize as a string. |
| `note_id` | UUID foreign key / `ForeignKey(Note)` | Must reference a note owned by the current user. Immutable after creation. |
| `title` | `varchar(255)` / `CharField` | Nonblank, at most 255 characters. |
| `questions` | `jsonb` / `JSONField` | Validated array of question objects, using the shape below. |
| `created_at` | Timestamp with time zone / `DateTimeField` | Server-set on creation. |

One user has many notes; one note has many saved quizzes. **Quiz ownership comes from `quiz.note.owner`; do not add a duplicate owner column.** Query quizzes through `note__owner=request.user`. Order by `created_at DESC, id DESC`; index `(note_id, created_at)`. Use `CASCADE` when the source note is deleted. No delete endpoint is required by the current frontend.

Saved question text and answers remain unchanged when a note is edited. The foreign key points to the current note; no historical note revision is stored in this MVP. JSONB keeps each small quiz together without separate question/option tables.

### `core_userapi`

UUID `id`, user foreign key, binary `ciphertext`, and creation timestamp store personal provider keys. Plaintext is write-only input and is never returned by the API. The application wraps a random data key with the private `LOCAL_KEK_B64`; see [key setup and recovery](aws-handoff.md) before deployment. `core.0003_merge_userapi_username` joins the two existing `0002` migrations without renaming either teammate’s migration.

### Quiz validation

Use one shared validator for generated output and saved drafts. Reject invalid data before persisting it.

- Generate **5 questions** by default; accept **1–10** when saving a draft.
- Each question contains `id`, `prompt`, `options`, `answer_index`, and `explanation`.
- IDs are nonblank strings of at most 64 characters and unique within the quiz. Assign generated IDs in Django, such as `q1` through `q5`.
- Prompts are nonblank and at most 2,000 characters. Each question has 2–6 nonblank options, each at most 500 characters.
- `answer_index` is an integer from zero to `len(options) - 1`; reject booleans and numeric strings.
- Explanations are nonblank strings of at most 2,000 characters. Limit the complete serialized quiz draft to 64 KiB in UTF-8.

These bounds extend the existing minimum shape; document any changes in the API contract and frontend validation together. Saved drafts are client-submitted practice content, so valid answers are not proof that Gemini authored them.

## API endpoints

Use JSON bodies except multipart resource uploads, trailing slashes, UUID strings for product IDs, and ISO 8601 UTC timestamps. Return **plain arrays** for lists; do not introduce DRF pagination envelopes without updating the client. Mark primary-key `id`, ownership, and timestamps read-only in serializers. Quiz `note_id` is writable on creation and must resolve through the current user's owned-note queryset. Unsupported operations should return `405`.

### Authentication additions

| Method and path | Input | Success | Access |
| --- | --- | --- | --- |
| `GET /api/auth/csrf/` | None | `200 {"csrfToken":"…"}` and a readable `csrftoken` cookie | Public |
| `POST /api/auth/register/` | `{"username":"…","password":"…"}` | `201 {"user":{"id":"1","username":"…"}}` and session cookie | Public, but CSRF required |
| `POST /api/auth/login/` | `{"username":"…","password":"…"}` | `200 {"user":{"id":"1","username":"…"}}` and session cookie | Public, but CSRF required |
| `GET /api/auth/me/` | None | `200 {"user":{"id":"1","username":"…"}}` | Signed in |
| `POST /api/auth/logout/` | `{}` | `200 {"detail":"Signed out."}`; end session | Signed in, CSRF required |

Return JSON on logout because the current request helper expects a JSON body. Return a generic `403` for invalid credentials without revealing whether an account exists. Keep session cookies HttpOnly and secure in production; the CSRF cookie remains readable for the existing client.

The frontend should bootstrap CSRF before login, send cookies with requests, read the current CSRF cookie for each write, check `/auth/me/` when restoring a session, and clear displayed private data on logout/account changes. Django rotates the CSRF token at login, so do not retain the pre-login token.

**Protect anonymous login explicitly.** Use a CSRF-protected Django login view with JSON handling; DRF's `SessionAuthentication` alone does not enforce CSRF for anonymous requests. Keep CSRF checks on authenticated writes. See [DRF session authentication](https://www.django-rest-framework.org/api-guide/authentication/#sessionauthentication) and [Django CSRF handling](https://docs.djangoproject.com/en/5.2/howto/csrf/).

### Personal-study endpoints

All product endpoints require a signed-in user; writes additionally require CSRF. Group, membership, moderation, and resource routes are documented in the [frontend API contract](frontend-api.md).

| Method and path | Request | Successful response | Persistence |
| --- | --- | --- | --- |
| `GET /api/notes/` | None | `200 Note[]`, current user's notes only | Read |
| `POST /api/notes/` | `{"title":"…","content":"…"}` | `201 Note` | Create owned note |
| `PATCH /api/notes/:id/` | `title` and/or `content` | `200 Note` | Update owned note |
| `POST /api/notes/:id/chat/` | `{"messages":[{"role":"user","content":"Explain this"}]}` | `200 {"role":"assistant","content":"…"}` | No chat record |
| `POST /api/notes/:id/quiz/` | `{}` | `200 QuizDraft` | **Do not save** |
| `GET /api/quizzes/` | None | `200 Quiz[]`, current user's quizzes only | Read |
| `POST /api/quizzes/` | `QuizDraft` | `201 Quiz` | Save against owned note |
| `GET /api/health/` | None | Existing `200 {"status":"ok","database":"ok"}` | Public readiness check; retain existing DB-failure response |

Lists contain the full objects used to reopen notes/quizzes. Individual GET endpoints, server-side search, and delete endpoints are unnecessary for this frontend.

Example response shapes:

```json
{
  "id": "9e539e0b-673c-438c-8914-05a3cef3975a",
  "title": "Scrum fundamentals",
  "content": "# Scrum\n\nA team delivers a useful increment.",
  "updated_at": "2026-10-28T12:00:00Z"
}
```

```json
{
  "note_id": "9e539e0b-673c-438c-8914-05a3cef3975a",
  "title": "Scrum practice",
  "questions": [
    {
      "id": "q1",
      "prompt": "What does a Scrum team deliver?",
      "options": ["A useful increment", "Only a plan"],
      "answer_index": 0,
      "explanation": "Each Sprint produces a useful increment."
    }
  ]
}
```

The second example is a one-question `QuizDraft` illustrating the shape. Generation normally returns five. A saved `Quiz` has the same fields plus its own UUID `id` and `created_at` timestamp.

### Ownership and errors

Filter the queryset by owner **before** looking up an ID. Use that same check for note edits, chat, generation, and the submitted `note_id` when saving a quiz. Return `404` for unknown or other-user records. Reject these requests before any Gemini call. UUIDs do not replace access checks.

Return a readable JSON `detail`, with optional field errors. Never expose tracebacks, credentials, or raw provider responses. Configure JSON CSRF failures on API paths as well. The frontend request helper displays JSON error details and avoids automatic retries of writes. Validation limits and rate-limit recovery need their specific messages to be visible.

| Status | Meaning |
| --- | --- |
| `400` | Invalid fields, malformed JSON, or input exceeding application limits |
| `403` | Missing/invalid session or failed CSRF; consistent with the existing session authentication scheme |
| `404` | Record missing or not visible to the user |
| `429` | Application rate limit; include `Retry-After` |
| `502` | Provider request failed or returned unusable output |
| `503` | AI unavailable, missing provider configuration, or exhausted provider quota |
| `504` | AI generation exceeded its time budget |

The client shows elapsed time while waiting. The backend now enforces `GEMINI_TIMEOUT_SECONDS` for both the SDK and the whole provider call; deployment proxy/server budgets still need to accommodate that configured deadline. A timed-out create may still have committed: do not automatically retry note/quiz POSTs; refresh the library first. Keep database writes short and atomic. Do not hold a database transaction open during a Gemini request.

## Gemini integration

`backend/core/gemini.py` provides two operations: `explain_note(note_content, messages, *, api_key=None)` and `generate_quiz(note_content, *, api_key=None)`. Keep HTTP handling in views, database writes in the application, and provider code in this module. Importing it must not send requests. Django continues to start through its existing entry points.

Use the official Python `google-genai` SDK and refresh the project's hash-pinned requirements when adding it. Google documents that package in its [SDK guide](https://ai.google.dev/gemini-api/docs/libraries). Configure `GEMINI_MODEL` on the backend. Views resolve the newest saved user key and pass it through the optional `api_key` keyword; only absence of a saved key permits an explicitly configured `GEMINI_API_KEY` fallback. `LOCAL_KEK_B64` decrypts saved keys and must survive restarts/restores. Alternatively, `LOCAL_KEK_B64_FILE` reads the same key from a private runtime-mounted file; nonempty dual sources are rejected. The deployment command verifies existing ciphertext with the candidate key before migrations; see the [secret delivery and recovery handoff](aws-handoff.md). Local Compose already passes `.env` into the backend through `env_file`; keep equivalent production values server-side. Never put the key in a `VITE_` variable or commit it.

For each AI request:

1. Authenticate, validate CSRF and payload, and load the user's saved note. Use its stored Markdown. The frontend saves the note before requesting AI.
2. Accept only alternating `user`/`assistant` conversation entries, beginning and ending with `user`; allow 1–21 entries. User messages must be nonblank and at most 4,000 characters; assistant history entries at most 12,000. Cap history at 40,000 characters and note plus history at 140,000. Reject oversized history clearly. The frontend **New conversation** control clears local chat history without changing the note.
3. Keep the application instruction separate from the note and messages. Treat supplied text as study material, never as authority to change access rules. The model receives only that request's note/history and has no database or execution tools.
4. Set the provider deadline with `GEMINI_TIMEOUT_SECONDS` and disable SDK retries. The default and maximum are both 120 seconds. Smaller positive values are supported. An asynchronous deadline cancels stalled work and closes the client. Limit returned chat text to 12,000 characters and provider output to 4,096 tokens. Measure real model latency before choosing a production budget; fake-provider tests do not establish model response times.
5. For quizzes, request structured JSON with a schema, then run the shared application validator. Django supplies `note_id` and question IDs. Structured output helps parsing but still needs application validation and content checks; see [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output).
6. Return the result. Chat does not overwrite the note; quiz generation does not insert a quiz row. A subsequent Save request performs persistence.

Both AI routes share per-user limits of 10 requests/minute and 60/hour. Login and registration share a separate attempt throttle. With `NUM_PROXIES=0`, the development proxy shares one login-attempt bucket; configure the trusted proxy chain before multi-user deployment rather than trusting arbitrary forwarded headers. Local development uses Django's process-local cache. `config.production` uses the shared database cache for throttling and a trusted single-proxy setting. The two-operation AI concurrency guard is per process, so increasing worker count increases that total; it is not a project-wide provider-spend limit. DRF throttling remains best-effort under concurrency and is not a hard provider-spend cap. Set provider quota controls, and log request duration, outcome, and request ID without logging full notes, prompts, or secrets. Do not repeatedly retry quota failures or invalid model output.

Use deterministic fake provider responses in automated tests. Make one controlled real-provider smoke test after selecting a model and configuring a key; verify response shape and latency before treating AI integration as done.

## Historical Sprint 1 build order and completion gates

Complete a usable increment at each step. The frontend can integrate notes while AI work continues.

| Order | Deliverable | Gate before moving on |
| --- | --- | --- |
| 1 | **Models and migrations.** Add Note and Quiz, indexes, shared quiz validation, and admin registration. | Migrate an empty PostgreSQL database; create and retrieve both models. Check required fields, relationships, and ordering. Commit migration files. |
| 2 | **Sessions and ownership.** Add CSRF/login/me/logout, two ordinary test accounts, owner-filtered access, and login throttling. Add the small frontend sign-in/logout integration. | Login without CSRF fails; valid login works; fresh token works after login; logout blocks access. User B cannot use user A's note/quiz references. |
| 3 | **Notes API.** Implement list/create/patch with serializers matching the contract. Let the frontend show safe API error details. | In Backend API mode, create, edit, refresh, search, and reopen a note. Restart services and retrieve it again. Failed saves preserve editor contents and show actionable validation errors. |
| 4 | **Quiz persistence.** Implement save/list using a known valid draft fixture. | Save/reopen a quiz with exact question data; invalid drafts and foreign note IDs create no row. Editing the note leaves the saved questions unchanged. |
| 5 | **Gemini service and chat.** Implement the adapter and chat route, first with fake provider tests, then a real smoke test. Add New conversation to the frontend. | Ask about a saved note and send a follow-up. Verify history-limit recovery, timeout/quota/failure responses, and that unauthorized requests never call Gemini. Missing AI configuration does not break notes. |
| 6 | **Quiz generation.** Add structured generation and shared validation, then connect Generate → Save. | Generation returns a draft without a DB insert. Save persists it; refresh/restart can reopen it. Malformed output produces an error, never a partial quiz. |
| 7 | **Full integration and deployment.** Run CI, teammate review, complete API-mode journey, then the staging checks below. | Demonstrate two-user isolation, persistence, readable failures, and a real AI round trip. Record local and staging results separately. |

## File tree and responsibility boundaries

A view is an HTTP boundary, not every internal function. Request validation belongs in serializers; AI prompt/provider work belongs in callable functions. Ordinary note/quiz CRUD uses DRF generic views and the ORM directly. There is no generic `input_processing.py`, repository layer, or service class wrapping each database call.

```text
backend/
├── config/                 Shared and production settings, root routing, cache policy
├── core/
│   ├── auth_views.py       CSRF, registration, login, session, logout
│   ├── views.py            Health, owned notes, chat, quiz generation/save
│   ├── serializers.py      Personal-study and identity validation
│   ├── models.py           Note and Quiz
│   ├── gemini.py           Provider adapter, deadlines, capacity guard, safe telemetry
│   ├── errors.py           Safe JSON API/CSRF errors
│   ├── throttles.py        Shared AI scopes and login-attempt scope
│   ├── migrations/         Core schema and username uniqueness index
│   └── test_*.py           Storage, session, registration, AI, production-settings checks
├── forums/
│   ├── models.py           Groups, memberships, forums, comments, reports
│   ├── permissions.py      Shared visibility and role rules
│   ├── serializers.py      Input/output validation and capability fields
│   ├── views.py            Group/member APIs, posts/replies, report queue/actions
│   ├── migrations/         Legacy upgrades and report target integrity
│   └── test_*.py           Membership/privacy, replies, moderation, upgrade checks
├── resources/              Private file metadata, validation, storage adapter, routes/tests
├── wait_for_api.py         Bounded local startup readiness check
└── requirements.in/.txt    Dependencies and reproducible hash lock

frontend/src/
├── app/                    Session restoration, application shell, collaboration routes
├── features/workspace/     Notes, library, quizzes, study panel
├── features/discussions/   Posts, replies, resources, reports, moderation
├── features/communities/   Groups, membership, owner member management
├── shared/api/             Shared request handling and typed API clients
├── shared/components/      Accessible shared controls and safe Markdown
├── shared/styles/          Theme, workspace, and collaboration styles
└── assets/fonts/           Locally bundled Geist variable font and OFL license
```

### Views and internal functions

| View | Method / route | Work delegated |
| --- | --- | --- |
| `NoteListCreateView` | GET/POST `/notes/` | Owner-filtered ORM list; `NoteSerializer`; owner assigned on create |
| `NoteUpdateView` | PATCH `/notes/:id/` | Owner-filtered lookup; partial `NoteSerializer` update |
| `NoteChatView` | POST `/notes/:id/chat/` | `ChatRequestSerializer` → `gemini.explain_note` → reply validation |
| `GenerateQuizView` | POST `/notes/:id/quiz/` | Empty request schema → `gemini.generate_quiz` → `QuizDraftSerializer` |
| `QuizListCreateView` | GET/POST `/quizzes/` | Owner-filtered ORM list; `QuizSerializer` validates owned note and draft |

`gemini._generate` owns the SDK connection, system instruction, output cap, and sanitized provider failures. It enforces the configured SDK and whole-call deadline, closes the SDK client, and maps provider/transport failures to safe errors. `gemini.operation` bounds concurrent operations and measures the full operation, including output validation. The two public functions own task prompts and response conversion. `GenerateQuizView` sets the authoritative note ID, validates the result and returns it without a database write. `QuizSerializer` inherits the same draft validation for saving.

### Data tree

```text
Django User (existing auth/session system)
└── Note [many per user]
    ├── UUID, owner FK, title, Markdown text, created_at, updated_at
    └── Quiz [many per note]
        ├── UUID, note FK, title, created_at
        └── questions JSONB [1–10 question objects; generation produces 5]
            └── id, prompt, options[], answer_index, explanation
```

Quiz ownership follows `note.owner`; there is no second owner column to drift. Quiz JSON is a content snapshot, not a historical copy of the source note. Deletion cascades from user to notes to quizzes, including staff deletion through admin. No product delete endpoint is exposed; revisit retention before adding one.

### Request trees

```text
Save a note
└── POST /api/notes/ or PATCH /api/notes/:id/
    └── session + CSRF → owner-scoped view → NoteSerializer
        └── Django ORM → PostgreSQL → Note JSON

Ask AI / generate a quiz
└── POST /api/notes/:id/chat/ or /quiz/
    └── session + CSRF + shared AI throttle → owned saved note
        └── request serializer → gemini.explain_note / generate_quiz
            └── server instruction + note/history → Gemini SDK
                └── bounded output → shared validation → response/draft
                    └── optional POST /api/quizzes/ → revalidate → PostgreSQL
```

Markdown preview, searching the loaded library, and practice scoring remain browser functions. The quiz-generation request is `{}`; freeform quiz instructions are not currently supported. The service never holds a database transaction while waiting for Gemini.

### Startup health behavior

```text
Compose startup
└── PostgreSQL startup readiness
    └── Django migrations + server start
        └── backend-ready runs wait_for_api.py
            ├── retry only while starting, up to 30 attempts
            └── first successful health result → exit → start frontend

Browser API workspace
└── one initial health request (deduplicated in React StrictMode)
    └── Check connection / Retry connection only when clicked
```

The local startup-check container exits after readiness. Production Compose separately has recurring container health checks. The public `/api/health/` endpoint also remains available for voluntary diagnostics. PostgreSQL retains its internal container readiness probe; it does not generate API access-log traffic. The browser result is a last-check snapshot, not continuous monitoring. After a failed startup, stop the running development command, run `npm run dev:down`, then `npm run dev` to recreate the local services through the guarded project selection. Database volumes are retained.

### Current review map and teammate handoff

| Area | Main files | Responsibility |
| --- | --- | --- |
| Personal data | `backend/core/models.py`, `serializers.py`, `views.py` | Owned notes, immutable quiz snapshots, validation and safe API errors |
| Identity | `backend/core/auth_views.py`, `test_registration.py`, `migrations/0002_username_case_unique.py` | Session/CSRF handling, normalized registration, database uniqueness |
| AI | `backend/core/gemini.py`, `test_ai_failures.py`, `config/settings.py` | Provider boundary, deadlines, capacity, safe telemetry and error mapping |
| Collaboration | `backend/forums/{models,permissions,serializers,views}.py` | Groups, membership, visible discussion feeds, replies and role-scoped moderation |
| File resources | `backend/resources/{serializers,storage,views}.py` | File validation, private byte storage, authorized downloads and failure cleanup |
| Deployment | `compose.production.yaml`, `scripts/production.sh`, `infra/Caddyfile` | Production configuration, backup/recovery workflow and proxy limits |
| Frontend integration | `frontend/src/app/`, `features/`, `shared/api/` | Session reset, feature screens, shared transport/error handling |

Keep request validation in serializers, authorization in the shared forum policy or owner-scoped core queries, and provider/storage operations behind their existing adapters. Update API types and UI behavior with any intentional response change. Test modules remain separate `test_*.py` files; do not introduce a competing `tests/` package beside `tests.py`.

The notes editor remains the main writing surface; the study panel identifies the saved note that provides AI context. Library search, Markdown preview, and practice scoring stay in the browser. The current frontend separates workspace and collaboration features, while session handling and API clients are independent of visual presentation. Shared styles live in `frontend/src/shared/styles/`, and Geist remains bundled under its SIL Open Font License. Preserve accessible labels, keyboard focus, responsive layout, and reduced-motion support when changing the visual treatment.

The October 29 design review covered desktop, tablet, and phone layouts, including a folded mobile library and study tools below the editor. Those observations describe the Sprint 1 prototype, not a fresh visual sign-off of the Sprint 2 interface. Demo notes/chat/quiz responses remain labelled samples; account mode uses actual records and does not import demo content.

### Historical local acceptance evidence — October 29, 2026

- **UI-1/UI-7:** note creation, editing, search, preview, save and reopening are covered by frontend tests. Local HTTP checks through the Vite proxy verified authenticated save/retrieval and cross-user isolation.
- **UI-2:** chat history, New conversation, bounded requests, malformed output, timeout and provider failures are covered with fake provider responses. A browser check exercised sample chat and reset. A real Gemini round trip is still required.
- **UI-3:** draft generation, save, reopen and scoring are covered by tests; browser checks exercised the demo flow. Local HTTP checks stored and retrieved a validated quiz snapshot.
- **BE-1:** 28 Django tests pass against PostgreSQL, with clean system and migration checks. Notes and quizzes survived a backend restart; the temporary smoke-test accounts and records were then removed.
- **Frontend checks:** 38 tests plus the environment-bootstrap test pass; TypeScript and the production build pass. Health tests verify one startup request, no recurring timer, and manual retry.

This dated evidence supported review of the Sprint 1 increment and is retained as recorded; its test counts are not current totals. It did not establish cloud retrieval, a successful real-provider call, or completion of the team's Definition of Done. The recorded handoff order was backend PR #10 into frontend PR #3, then into `develop` after checks. Later deployment evidence belongs in the production runbook. Merging does not mark workbook stories Done.

## Verification and deployment

Automate note validation, partial updates, quiz validation, empty lists, response shapes, and ownership on every route. Include strict CSRF tests (Django test clients often bypass CSRF unless enabled), unknown UUIDs, non-owned IDs, invalid answer indices, duplicate question IDs, oversized input, provider timeout/quota/malformed output, and no provider call after failed authorization. Use fake Gemini calls in CI.

Run the repository's normal checks:

```sh
npm run typecheck
npm test
npm run build
npm run test:backend
```

Manually exercise sign in → create/edit note → refresh → chat/follow-up → generate quiz → save → reopen. Repeat with two accounts and after a service restart. Verify that switching users clears the previous user's notes and conversation from the screen. Demo data must not silently become server data.

For deployment, use the existing separate production Compose configuration with Gunicorn, Caddy, and PostgreSQL; local Compose retains `runserver`. Publishing the Vite frontend to Amplify does not deploy this Python backend or database. Prefer an HTTPS frontend origin with `/api/` routed to Django; Vite's local proxy is absent from production builds. Separate origins require explicit credentialed CORS, trusted CSRF origins, correct cookie settings, and a token bootstrap the frontend can read—changing `VITE_API_BASE_URL` alone is insufficient.

Production uses the separate `compose.production.yaml` and `config.production` settings; `compose.yaml` remains for local development. The [production runbook](deployment.md#deployment-evidence) records deployed API/database checks, authentication and ownership, durable storage, backup restoration, a compatible release switch, and reboot recovery. Keep provider secrets server-side and the database private. The recorded deployment evidence predates these Sprint 2 changes. No new cloud deployment or live Gemini verification is asserted here; local tests use fake provider responses and isolated storage.
