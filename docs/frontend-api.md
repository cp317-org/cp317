# Sprint 1 frontend and proposed API contract

The workspace implements the frontend interactions for UI-1, UI-7, UI-2, and UI-3 in [the Sprint 1 plan](sprint-1.md). **Only `GET /api/health/` exists in the backend today.** The endpoints below are a proposed integration contract for the backend developer, not completed backend features or agreed changes to the course workbook.

## Try the frontend

After `npm ci`, run `npm run dev --workspace frontend` to use the frontend alone at `http://localhost:5173`. The default **Demo** mode stores notes and saved quizzes in this browser under `cp317.study.demo.v1`. It seeds two example notes only when that storage entry is absent. Reloading preserves saved work. Demo chat and quiz generation use clearly labeled samples; they do not call an AI provider or save anything to the cloud.

Use **API** mode to exercise real requests. A missing endpoint, failed save, invalid response, or authentication failure remains an error; the frontend never falls back to demo data. The current scaffold will report missing note/quiz endpoints until they are implemented. `npm run dev` starts the existing Docker stack for integration work. The frontend can edit and save notes independently of the AI or quiz endpoints.

The client lives in `frontend/src/study-client.ts`. The default API base is `/api`; Vite proxies it to `http://127.0.0.1:8000` (or `API_PROXY_TARGET`). An optional `VITE_API_BASE_URL` build-time variable can point at a different public API base, including `/api`. It is public frontend configuration, never a place for an API key. Amplify/static hosting needs an API route/rewrite or an explicitly configured backend URL: Vite's development proxy does not exist in a production build.

## Requests and responses

All request/response bodies are JSON. IDs are nonempty **strings**, timestamps are ISO 8601 strings, list responses are plain arrays, and URLs retain the trailing slash expected by Django. If using DRF's default numeric IDs or pagination, adapt the serializer/list response or this one client module deliberately.

| Method | Path, relative to `/api` | Request body | Successful response |
| --- | --- | --- | --- |
| GET | `/notes/` | — | `Note[]` |
| POST | `/notes/` | `{ "title": "…", "content": "…" }` | `Note` (201) |
| PATCH | `/notes/:id/` | `{ "title": "…", "content": "…" }` | Updated `Note` (200) |
| POST | `/notes/:id/chat/` | `{ "messages": [{ "role": "user", "content": "Explain this" }] }` | `{ "role": "assistant", "content": "…" }` |
| POST | `/notes/:id/quiz/` | `{}` | `QuizDraft` (not yet saved) |
| GET | `/quizzes/` | — | `Quiz[]` |
| POST | `/quizzes/` | `QuizDraft` | Saved `Quiz` (201) |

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

A saved `Quiz` contains those fields plus `id` and `created_at`. Questions have unique IDs within a quiz, at least two options, and one zero-based `answer_index` within the options array. The minimum shape is proposed because the workbook does not specify question format or grading. Answers are checked in the browser for practice; this is not an assessment-grade or tamper-resistant scoring system. Quiz attempts/scores are not persisted.

Notes require a nonblank title (maximum 200 characters) and nonblank Markdown content (maximum 100,000 characters). A chat prompt is nonblank and at most 4,000 characters. Enforce matching validation on the server. The user must save the current note before AI/quiz requests, so the backend should load the note by ID and use that saved content. The chat request includes the current conversation in order, alternating user and assistant messages; the last entry is the new user prompt. Chat history remains in the current workspace session and is not a persistence requirement in this MVP.

## Backend integration

- Keep the existing authenticated DRF defaults. Implement session login/logout and a CSRF bootstrap before handling real private data; the MVP does not implement authentication. The client sends `credentials: include` and `X-CSRFToken` from the readable `csrftoken` cookie on writes. In local integration testing a staff developer can establish a session and CSRF cookie through the proxied `/admin/` login. Do not disable CSRF/authentication to make the interface work.
- Prefer a same-origin API. A separate backend origin needs explicit CORS credentials, trusted CSRF origins, suitable cookie settings, and a CSRF token/bootstrap arrangement; the frontend cannot read another origin's cookie. `API_PROXY_TARGET` configures local development only.
- Filter note and quiz lists by the authenticated owner. Check ownership on every note, chat, generation, and quiz-save request; never trust the submitted `note_id` or quiz answer fields as authorization. Validate and bound AI inputs/outputs on the backend, keep provider keys server-side, and enforce provider timeouts/rate limits.
- Return JSON errors with appropriate HTTP status codes: 400 validation, 401/403 authentication/access/CSRF, 404 missing resource, and 5xx service/provider failures. The frontend gives readable failure messages, preserves unsaved input, validates response shapes, and times out requests after 15 seconds. A timeout does not prove a write was not committed; refresh the library before repeating a create if the result is uncertain.
- Note/quiz persistence, migrations, ownership tests, real AI calls, deployment, and backups remain backend/infrastructure work. Local demo storage does not satisfy BE-1 cloud persistence.

## Handoff checks

1. In Demo mode create, edit, save, reload, search, and reopen a Markdown note; verify untrusted HTML does not execute in the preview.
2. Ask a question and a follow-up; generate a sample quiz, answer it, save it, and reopen it from the quiz library.
3. Implement the API contract, establish an authenticated session, then repeat those flows in API mode with both successful and failing requests.
4. Verify persistence after a service restart and ensure a second user cannot access the first user's note/quiz IDs.

The default Markdown renderer does not enable raw HTML. Browser storage errors remain visible, and corrupt demo data is retained rather than silently reset. To recover manually, back up the `cp317.study.demo.v1` entry in browser developer tools before removing it; removing it deletes that browser's demo notes and quizzes.
