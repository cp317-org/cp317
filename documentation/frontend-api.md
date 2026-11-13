# Sprint 1 frontend and API contract

The workspace implements the frontend interactions for UI-1, UI-7, UI-2, and UI-3 in [the Sprint 1 plan](sprint-1.md). The backend now implements the endpoints below, PostgreSQL models/migrations, and session endpoints. AI calls require backend-only Gemini configuration. This records the implementation contract; it does not mark workbook stories Done or establish cloud deployment.

## Try the frontend

After `npm ci`, run `npm run dev --workspace frontend` to use the frontend alone at `http://localhost:5173`. The default **Demo** mode stores notes and saved quizzes in this browser under `cp317.study.demo.v1`. It seeds two example notes only when that storage entry is absent. Reloading preserves saved work. Demo chat and quiz generation use clearly labeled samples; they do not call an AI provider or save anything to the cloud.

Use **API** mode to exercise real requests. A missing endpoint, failed save, invalid response, or authentication failure remains an error; the frontend never falls back to demo data. API mode restores a session or presents a sign-in form. Create ordinary student accounts through Django admin; staff permissions are not required to use the study API. `npm run dev` starts the existing Docker stack for integration work. The frontend can edit and save notes independently of the AI or quiz endpoints.

The client lives in `frontend/src/study-client.ts`. The default API base is `/api`; Vite proxies it to `http://127.0.0.1:8000` (or `API_PROXY_TARGET`). An optional `VITE_API_BASE_URL` build-time variable can point at a different public API base, including `/api`. It is public frontend configuration, never a place for an API key. Amplify/static hosting needs an API route/rewrite or an explicitly configured backend URL: Vite's development proxy does not exist in a production build.

## Requests and responses

All request/response bodies are JSON. IDs are nonempty **strings**, timestamps are ISO 8601 strings, list responses are plain arrays, and URLs retain the trailing slash expected by Django. The backend uses UUID strings and disables list pagination for compatibility. Pagination/detail loading is a coordinated future client/API change.

| Method | Path, relative to `/api` | Request body | Successful response |
| --- | --- | --- | --- |
| GET | `/notes/` | — | `Note[]` |
| POST | `/notes/` | `{ "title": "…", "content": "…" }` | `Note` (201) |
| PATCH | `/notes/:id/` | `{ "title": "…", "content": "…" }` | Updated `Note` (200) |
| POST | `/notes/:id/chat/` | `{ "messages": [{ "role": "user", "content": "Explain this" }] }` | `{ "role": "assistant", "content": "…" }` |
| POST | `/notes/:id/quiz/` | `{}` | `QuizDraft` (not yet saved) |
| GET | `/quizzes/` | — | `Quiz[]` |
| POST | `/quizzes/` | `QuizDraft` | Saved `Quiz` (201) |
| GET | `/forums/posts/` | — | `ForumPost[]`, visible standalone posts from all signed-in users |
| POST | `/forums/posts/` | `{ "title": "…", "content": "…", "category": "…", "course": "…", "tags": [] }` | Created `ForumPost` (201) |
| GET | `/forums/posts/:id/comments/` | — | `Comment[]` |
| POST | `/forums/posts/:id/comments/` | `{ "content": "…", "parent": "<comment UUID>" }` (parent optional) | Created `Comment` (201) |
| POST | `/forums/reports/` | `{ "forum": "…", "reason": "…" }` **or** `{ "comment": "…", "reason": "…" }` | `Report` (201) |

Forum post and comment routes require a signed-in session; writes also require CSRF. Every signed-in user can read all nonremoved standalone posts and their comments, regardless of author. The server sets post and comment owners from the session. Posts store a title (up to 200 characters), content (up to 20,000), one of `General Discussion`, `Study Question`, or `Resource Sharing`, an optional course (up to 100 characters), and up to 10 tags (up to 50 characters each). Study Questions require a course or subject. Responses include UUID `id`, `owner_username`, and ISO timestamps. Posts also include `replies` and `comment_count`; comments have `forum`, nullable `parent`, `content`, `owner_username`, and timestamps. Omit `parent` or send `null` to comment directly on a post; send a comment UUID to reply to a nonremoved comment on that same post. A missing, removed, or cross-post parent returns `400`. The comments endpoint returns a flat array with each comment's `parent` ID, allowing clients to render nested threads. Local group/community IDs are not accepted as post group assignments. Group-filtered feeds and durable likes/votes are not implemented.

Forum reporting is available to authenticated users through the Django session API. Submit exactly one target: `forum` for a post or `comment` for a comment. Both target IDs are UUID strings and must identify existing records. `reason` must be nonblank. The server sets `reporter`; `id`, `reporter`, `reporter_username`, `is_resolved`, and `created_at` are read-only. The response includes those fields plus nullable `forum` and `comment` IDs and the submitted `reason`. Missing or conflicting targets and unknown target IDs return `400`; anonymous or CSRF-invalid requests are rejected with `403`. Writes use the session cookie and `X-CSRFToken` as described below.

The discussion feed and its create/reply forms use the authenticated forum API, so posts and comments survive reloads and appear to other signed-in accounts. The community list remains empty unless populated locally; Group list/membership endpoints are not implemented. Post reporting requires a backend-backed UUID and a known signed-in username, and is hidden on the current user's own posts. Browser-demo mode blocks forum actions and prompts the user to switch to the account workspace.

`Note`:

```json
{
  "id": "note-1",
  "title": "Scrum fundamentals",
  "content": "# Scrum\n\nA team delivers a useful increment.",
  "updated_at": "2026-10-28T12:00:00Z"
}
```

`QuizDraft`:

```json
{
  "note_id": "note-1",
  "title": "Scrum practice",
  "questions": [
    {
      "id": "q1",
      "prompt": "What does a Scrum team deliver?",
      "options": ["A useful increment", "Only a plan", "Only a report"],
      "answer_index": 0,
      "explanation": "Each Sprint produces a useful increment."
    }
  ]
}
```

A saved `Quiz` contains those fields plus `id` and `created_at`. Questions have unique IDs within a quiz, at least two options, and one zero-based `answer_index` within the options array. The implemented shape fills in details the workbook does not specify: question format and practice grading. Answers are checked in the browser for practice; this is not an assessment-grade or tamper-resistant scoring system. Quiz attempts/scores are not persisted.

Notes require a nonblank title (maximum 200 characters) and nonblank Markdown content (maximum 100,000 characters). A chat prompt is nonblank and at most 4,000 characters. Enforce matching validation on the server. The user must save the current note before AI/quiz requests, so the backend should load the note by ID and use that saved content. The chat request includes the current conversation in order, alternating user and assistant messages; the last entry is the new user prompt. Chat history remains in the current workspace session and is not a persistence requirement in this MVP.

## Backend integration

- Keep the authenticated DRF defaults. The frontend now restores sessions with GET `/auth/me/`, bootstraps GET `/auth/csrf/` before POST `/auth/login/`, and ends sessions through POST `/auth/logout/`. Logout unmounts private note, quiz, and conversation state. The client sends `credentials: include` and `X-CSRFToken` from the readable `csrftoken` cookie on writes. In local integration testing a staff developer can establish a session and CSRF cookie through the proxied `/admin/` login. Do not disable CSRF/authentication to make the interface work.
- Prefer a same-origin API. A separate backend origin needs explicit CORS credentials, trusted CSRF origins, suitable cookie settings, and a CSRF token/bootstrap arrangement; the frontend cannot read another origin's cookie. `API_PROXY_TARGET` configures local development only.
- Filter note and quiz lists by the authenticated owner. Check ownership on every note, chat, generation, and quiz-save request; never trust the submitted `note_id` or quiz answer fields as authorization. Validate and bound AI inputs/outputs on the backend, keep provider keys server-side, and enforce provider timeouts/rate limits.
- Return JSON errors with appropriate HTTP status codes: 400 validation, 401/403 authentication/access/CSRF, 404 missing resource, and 5xx service/provider failures. The frontend displays safe backend error details, preserves unsaved input, and validates response shapes. The team removed the short browser and application-level Gemini deadlines; the UI shows elapsed time while waiting and SDK retries remain disabled. Set and verify provider/server/proxy request budgets for deployment. A timeout does not prove a write was not committed; refresh the library before repeating a create if the result is uncertain.
- Note/quiz persistence, migrations, ownership and fake-provider tests are implemented. The [production runbook](deployment.md#deployment-evidence) records deployed authentication, owned note/saved-quiz storage, restart persistence, and backup restoration. Controlled real-Gemini verification remains deferred until the teammate supplies the backend key and model. Local demo storage is separate from cloud persistence.

## Handoff checks

1. In Demo mode create, edit, save, reload, search, and reopen a Markdown note; verify untrusted HTML does not execute in the preview.
2. Ask a question and a follow-up; generate a sample quiz, answer it, save it, and reopen it from the quiz library.
3. Create a student account, sign in through API mode, then repeat those flows with both successful and failing requests.
4. Verify persistence after a service restart and ensure a second user cannot access the first user's note/quiz IDs.

The default Markdown renderer does not enable raw HTML. Browser storage errors remain visible, and corrupt demo data is retained rather than silently reset. To recover manually, back up the `cp317.study.demo.v1` entry in browser developer tools before removing it; removing it deletes that browser's demo notes and quizzes.

## Validation and health checks

Generated quizzes contain five questions. Saving accepts 1–10 questions, unique IDs (up to 64 characters), 2–6 options (up to 500 characters each), prompts/explanations up to 2,000 characters, and at most 64 KiB per draft. Answer indices must be JSON integers within the option range. Drafts are client-submitted practice content, not authenticated provider output.

Chat accepts 1–21 alternating user/assistant messages, beginning and ending with user. User text is limited to 4,000 characters, assistant history to 12,000, and total history to 40,000. Use **New conversation** to reset history.

The browser checks health once when the API workspace mounts; **Check connection** or **Retry connection** triggers any later check manually. There is no recurring API polling. Compose performs a bounded startup readiness check and exits that check after success. See the [backend structure and request trees](backend-plan.md#file-tree-and-responsibility-boundaries).
