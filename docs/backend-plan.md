# CP317 backend developer handoff

Build a backend that lets a signed-in student save Markdown notes, ask Gemini about a saved note, generate a practice quiz, and save/reopen that quiz. Keep the existing Django, Django REST Framework (DRF), and PostgreSQL stack. The Gemini script should become a callable service inside Django.

This is the implementation plan for Sprint 1, prepared October 28, 2026. The backend currently implements only `GET /api/health/`. The frontend MVP is in [PR #3](https://github.com/cp317-org/cp317/pull/3); coordinate the integration branch while that PR is unmerged. Use the [frontend API contract](frontend-api.md) for existing request/response shapes and the [Sprint 1 plan](sprint-1.md) for requirement traceability. The schema, authentication routes, and additional limits below are proposed implementation decisions.

**First milestone:** a student signs in, creates a note, refreshes the browser, and gets the same note back from PostgreSQL.

## Scope and architecture

The React frontend calls Django under `/api/`. Django authenticates the user, validates inputs, reads/writes PostgreSQL, and calls Gemini when requested. Only Django holds the Gemini key. Store Markdown as text in PostgreSQL; no file storage service is needed for this increment.

| Requirement | Backend work |
| --- | --- |
| UI-1 / UI-7 | Create, edit, list, and retrieve the student's saved notes. The current frontend searches the returned library locally. |
| UI-2 | Explain a saved note and answer follow-up prompts using the conversation supplied by the frontend. |
| UI-3 | Generate a quiz draft, then save it only when the student chooses Save; list saved quizzes. |
| BE-1 | Versioned database migrations, persistent records, ownership checks, and retrieval tests. |

Reuse Django authentication. Create initial student accounts through Django admin; ordinary students do not need staff/admin permissions. Login/logout controls are an additional frontend task: the current MVP has an API/demo selector but no sign-in UI.

Defer self-registration, password-reset email, community features, video generation, uploads, course/folder tables, persistent chat history, and quiz-attempt tracking. The current practice quiz reveals answers to the browser and scores locally; it is not a secure graded assessment.

## Database tables

Add two models in the existing `core` application. Use Django migrations, not hand-written table creation. All application fields below are required/non-null.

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

Use JSON bodies, trailing slashes, UUID strings for note/quiz IDs, and ISO 8601 UTC timestamps. Return **plain arrays** for lists; do not introduce DRF pagination envelopes without updating the client. Mark primary-key `id`, ownership, and timestamps read-only in serializers. Quiz `note_id` is writable on creation and must resolve through the current user's owned-note queryset. Unsupported operations should return `405`.

### Authentication additions

| Method and path | Input | Success | Access |
| --- | --- | --- | --- |
| `GET /api/auth/csrf/` | None | `200 {"csrfToken":"…"}` and a readable `csrftoken` cookie | Public |
| `POST /api/auth/login/` | `{"username":"…","password":"…"}` | `200 {"user":{"id":"1","username":"…"}}` and session cookie | Public, but CSRF required |
| `GET /api/auth/me/` | None | `200 {"user":{"id":"1","username":"…"}}` | Signed in |
| `POST /api/auth/logout/` | `{}` | `200 {"detail":"Signed out."}`; end session | Signed in, CSRF required |

Return JSON on logout because the current request helper expects a JSON body. Return a generic `403` for invalid credentials without revealing whether an account exists. Keep session cookies HttpOnly and secure in production; the CSRF cookie remains readable for the existing client.

The frontend should bootstrap CSRF before login, send cookies with requests, read the current CSRF cookie for each write, check `/auth/me/` when restoring a session, and clear displayed private data on logout/account changes. Django rotates the CSRF token at login, so do not retain the pre-login token.

**Protect anonymous login explicitly.** Use a CSRF-protected Django login view with JSON handling; DRF's `SessionAuthentication` alone does not enforce CSRF for anonymous requests. Keep CSRF checks on authenticated writes. See [DRF session authentication](https://www.django-rest-framework.org/api-guide/authentication/#sessionauthentication) and [Django CSRF handling](https://docs.djangoproject.com/en/5.2/howto/csrf/).

### Existing frontend contract

All product endpoints require a signed-in user; POST/PATCH additionally require CSRF.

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

Return a readable JSON `detail`, with optional field errors. Never expose tracebacks, credentials, or raw provider responses. Configure JSON CSRF failures on API paths as well. Update the frontend request helper to display safe text from these errors: it currently ignores error bodies and shows a generic status message. Validation limits and rate-limit recovery need their specific messages to be visible.

| Status | Meaning |
| --- | --- |
| `400` | Invalid fields, malformed JSON, or input exceeding application limits |
| `403` | Missing/invalid session or failed CSRF; consistent with the existing session authentication scheme |
| `404` | Resource missing or not owned by the user |
| `429` | Application rate limit; include `Retry-After` |
| `502` | Provider request failed or returned unusable output |
| `503` | AI unavailable, missing provider configuration, or exhausted provider quota |
| `504` | AI generation exceeded its time budget |

The client times out after **15 seconds**. A timed-out create may still have committed: do not automatically retry note/quiz POSTs; refresh the library first. Keep database writes short and atomic. Do not hold a database transaction open during a Gemini request.

## Gemini integration

Refactor the planned prompt script into `backend/core/gemini.py` with two operations: `explain_note(note_content, messages)` and `generate_quiz(note_content)`. Keep HTTP handling in views, database writes in the application, and provider code in this module. Importing it must not send requests. Django continues to start through its existing entry points.

Use the official Python `google-genai` SDK and refresh the project's hash-pinned requirements when adding it. Google documents that package in its [SDK guide](https://ai.google.dev/gemini-api/docs/libraries). Put `GEMINI_API_KEY` and a selected `GEMINI_MODEL` in backend environment configuration and add empty/example entries to `.env.example`. Local Compose already passes `.env` into the backend through `env_file`; configure equivalent secrets in the eventual deployment. Never put the key in a `VITE_` variable or commit it.

For each AI request:

1. Authenticate, validate CSRF and payload, and load the user's saved note. Use its stored Markdown. The frontend saves the note before requesting AI.
2. Accept only alternating `user`/`assistant` conversation entries, beginning and ending with `user`; allow 1–21 entries. User messages must be nonblank and at most 4,000 characters; assistant history entries at most 12,000. Cap history at 40,000 characters and note plus history at 140,000. Reject oversized history clearly. Add a frontend **New conversation** control that clears local chat history without changing the note; the current UI does not have one.
3. Keep the application instruction separate from the note and messages. Treat supplied text as study material, never as authority to change access rules. The model receives only that request's note/history and has no database or execution tools.
4. Bound generation time and output. Start with a **10-second total provider budget**, including retries, leaving time within the client's 15-second deadline. Limit returned chat text to 12,000 characters. Set provider output-token limits appropriate to the selected model. If measured latency needs more time, change frontend and backend deadlines together before release.
5. For quizzes, request structured JSON with a schema, then run the shared application validator. Django supplies `note_id` and question IDs. Structured output helps parsing but still needs application validation and content checks; see [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output).
6. Return the result. Chat does not overwrite the note; quiz generation does not insert a quiz row. A subsequent Save request performs persistence.

Add configurable per-user throttling across both AI routes; initial limits of 10 requests/minute and 60/hour are sufficient starting values for the team demo. Apply a separate login-attempt throttle. Use a shared limiter store before running multiple API workers; per-process counters cannot enforce a shared limit. Set provider quota controls, and log request duration, outcome, and request ID without logging full notes, prompts, or secrets. Do not repeatedly retry quota failures or invalid model output.

Use deterministic fake provider responses in automated tests. Make one controlled real-provider smoke test after selecting a model and configuring a key; verify response shape and latency before treating AI integration as done.

## Build order and completion gates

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

Suggested file placement stays within the existing app:

```text
backend/core/models.py          Note and Quiz
backend/core/serializers.py     Request/response and shared quiz validation
backend/core/views.py           Existing health plus note/chat/quiz endpoints
backend/core/auth_views.py      Explicitly CSRF-protected session endpoints
backend/core/gemini.py          Provider calls and output handling
backend/core/urls.py            API routes
backend/core/admin.py           Local account/data inspection support
backend/core/migrations/        Schema history
backend/core/tests.py           Extend existing tests
backend/config/settings.py     Provider configuration, limits, API CSRF errors
```

Keep `tests.py` until there is enough test code to split it; do not create a competing `tests/` package with the same name. Update `.env.example`, `compose.yaml`, and `backend/requirements.in`/`requirements.txt` where new provider configuration/dependencies require it. Update `frontend/src/study-client.ts` and the UI for authentication and any intentionally changed contract.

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

For deployment, host the Django API and PostgreSQL explicitly. Replace the local Compose `runserver` command with a production WSGI/ASGI server and deployment configuration. Publishing the Vite frontend to Amplify does not deploy this Python backend or database. Prefer an HTTPS frontend origin with `/api/` routed to Django; Vite's local proxy is absent from production builds. Separate origins require explicit credentialed CORS, trusted CSRF origins, correct cookie settings, and a token bootstrap the frontend can read—changing `VITE_API_BASE_URL` alone is insufficient.

Before claiming cloud persistence, verify the deployed API/database, migrations, secure production settings, durable storage across redeployments, backup restoration, and rollback. Keep provider secrets server-side and the database private. The current repository supplies local development and CI; staging and production provisioning remain separate work.
