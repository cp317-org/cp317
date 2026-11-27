# Frontend and API contract — Sprints 1 and 2

Updated November 13, 2026. The workspace retains UI-1, UI-7, UI-2, and UI-3 from [the Sprint 1 plan](sprint-1.md). Sprint 2 adds persisted discussions, community membership, role-based moderation, and Markdown/PDF sharing. The endpoints below are the implemented client/server contract. AI calls require backend-only Gemini configuration. This document does not mark workbook stories Done or establish cloud deployment; historical deployment evidence remains in the [production runbook](deployment.md#deployment-evidence).

## Try the frontend

After `npm ci`, run `npm run dev --workspace frontend` to use the frontend alone at `http://localhost:5173`. The development-only **Browser demo** mode stores notes and saved quizzes in this browser under `cp317.study.demo.v1`. It seeds two example notes only when that storage entry is absent. Reloading preserves saved work. Demo chat and quiz generation use clearly labeled samples; they do not call an AI provider or save anything to the cloud.

Use **Account workspace** mode to exercise real requests. A missing endpoint, failed save, invalid response, or authentication failure remains an error; the frontend never falls back to demo data. Account workspace restores a session or presents sign-in/sign-up forms. Students can create an account through **Create one**; successful signup starts their session. Django admin remains available for authorized account administration. Staff permissions are not required for normal student use. Production builds start at sign-in and omit browser-demo controls. `npm run dev` starts the existing Docker stack for integration work. The frontend can edit and save notes independently of the AI or quiz endpoints.

The clients live in `frontend/src/shared/api/`: `study-client.ts` handles notes/quizzes/session actions, `forum-client.ts` handles groups/discussions/reports, and `resources-client.ts` handles shared files. `request.ts` centralizes session credentials, CSRF, JSON/multipart handling, and readable validation errors. The default API base is `/api`; Vite proxies it to `http://127.0.0.1:8000` (or `API_PROXY_TARGET`). An optional `VITE_API_BASE_URL` build-time variable can point at a different public API base, including `/api`. It is public frontend configuration, never a place for an API key. Amplify/static hosting needs an API route/rewrite or an explicitly configured backend URL: Vite's development proxy does not exist in a production build.

## Requests and responses

Request/response bodies are JSON except file uploads (`multipart/form-data`), downloads (attachments or redirects), and successful deletions (`204`, no body). IDs are **strings**; notes, quizzes, groups, memberships, posts, comments, reports, and resources use UUIDs, while session user IDs are stringified database IDs. Timestamps are ISO 8601 strings, list responses are plain arrays, and URLs retain Django’s trailing slash. Pagination/detail loading is a coordinated future client/API change.

| Method | Path, relative to `/api` | Request body | Successful response |
| --- | --- | --- | --- |
| GET | `/auth/csrf/` | — | `{ "csrfToken": "…" }` plus CSRF cookie |
| GET | `/auth/me/` | — | `{ "user": { "id": "…", "username": "…" } }`, or 403 without a session |
| POST | `/auth/register/` | `{ "username": "…", "password": "…" }` | User/session object (201); signs in the new student |
| POST | `/auth/login/` | `{ "username": "…", "password": "…" }` | User/session object (200) |
| POST | `/auth/logout/` | `{}` | `{ "detail": "Signed out." }` |
| GET | `/notes/` | — | `Note[]` |
| POST | `/notes/` | `{ "title": "…", "content": "…" }` | `Note` (201) |
| PATCH | `/notes/:id/` | `{ "title": "…", "content": "…" }` | Updated `Note` (200) |
| POST | `/notes/:id/chat/` | `{ "messages": [{ "role": "user", "content": "Explain this" }] }` | `{ "role": "assistant", "content": "…" }` |
| POST | `/notes/:id/quiz/` | `{}` | `QuizDraft` (not yet saved) |
| GET | `/quizzes/` | — | `Quiz[]` |
| POST | `/quizzes/` | `QuizDraft` | Saved `Quiz` (201) |
| GET | `/quizzes/:id/attempts/` | — | The owner's attempts for this quiz, newest first |
| POST | `/quizzes/:id/attempts/` | `{ request_id, answers, source_attempt_id? }` | Scored attempt (201), or the original result for a matching repeated submission (200) |
| GET | `/forums/posts/` | — | `ForumPost[]`, visible standalone and group posts; optional `?group=<UUID>` filter |
| POST | `/forums/posts/` | `{ "title": "…", "content": "…", "category": "…", "course": "…", "tags": [], "group": "<UUID>" }` (`group` optional/null) | Created `ForumPost` (201) |
| GET | `/forums/posts/:id/comments/` | — | `Comment[]` |
| POST | `/forums/posts/:id/comments/` | `{ "content": "…", "parent": "<comment UUID>" }` (parent optional) | Created `Comment` (201) |
| POST | `/forums/posts/:id/vote/` | `{ "type": "upvote" }` or `{ "type": "downvote" }` | Updated `{ "upvotes": 1, "downvotes": 0 }` (200) |
| POST | `/forums/comments/:id/vote/` | Same vote body | Updated vote counts (200) |
| DELETE | `/forums/posts/:id/` | — | Owner removes post from visible content (204) |
| DELETE | `/forums/comments/:id/` | — | Owner removes comment from visible content (204) |
| GET | `/forums/reports/` | — | Unresolved reports the caller can moderate; `?resolved=true` or `?resolved=all` also supported |
| POST | `/forums/reports/` | One of `forum`, `comment`, or `resource` plus `reason` | `Report` (201) |
| PATCH | `/forums/reports/:id/` | `{ "action": "remove" }` or `{ "action": "dismiss" }` | Resolved `Report` (200) |

## Communities and discussion access

| Method | Path, relative to `/api` | Request body | Successful response |
| --- | --- | --- | --- |
| GET | `/forums/groups/` | — | Visible `Group[]` |
| POST | `/forums/groups/` | `{ "name": "…", "description": "…", "tags": [], "visibility": "public" }` | `Group` (201); creator becomes owner/member |
| GET | `/forums/groups/:id/` | — | Visible `Group` |
| PATCH | `/forums/groups/:id/` | Changed name/description/tags/visibility | Updated `Group`; owner only (API operation) |
| POST | `/forums/groups/:id/membership/` | `{}` | Joined `Group` (201 new membership, 200 existing) |
| DELETE | `/forums/groups/:id/membership/` | — | Left group (204); owner cannot leave |
| GET | `/forums/groups/:id/members/` | — | `{ "id": "<membership UUID>", "username": "…", "role": "member" }[]` |
| POST | `/forums/groups/:id/members/` | `{ "username": "…", "role": "member" }` (`role` optional) | Membership (201); owner adds an existing user |
| PATCH | `/forums/groups/:id/members/:membershipId/` | `{ "role": "moderator" }` | Updated membership (200); owner only |
| DELETE | `/forums/groups/:id/members/:membershipId/` | — | Removed membership (204); owner only |

`Group` includes `id`, `name`, `description`, `tags`, `visibility`, `owner_username`, `created_at`, `joined`, `member_count`, `role`, `can_post`, and `can_view_members`. Visibility is lowercase `public` or `private`. `role` is `owner`, `co-owner`, `moderator`, `member`, or `null`. Names are unique and limited to 100 characters; descriptions allow 5,000 characters; tags allow 10 strings of up to 50 characters. Names/description/tags/privacy are saved on the server and reloaded after navigation/restart. Membership and member counts also come from server responses.

Signed-in students can discover/read public groups and join them. Private groups and their content are visible only to members, their owner, and authorized staff; the owner adds private-group members by existing username. Nonmembers cannot self-join a private group. Owners can add members, assign member/moderator/co-owner roles, and remove other members; their own ownership membership cannot be removed or reassigned. Members can leave their groups. The frontend displays the member list only when `can_view_members` is true and exposes membership management only to the owner.

The server sets post/comment owners from the session. Every signed-in user can read nonremoved standalone posts. Group reads follow visibility rules; creating group posts, comments, and file uploads requires membership or staff permission. The frontend uses `can_post` and `can_view_members`, rather than treating staff as joined members. These flags control presentation; the backend independently enforces every permission.

Posts store a title (up to 200 characters), content (up to 20,000), category (`General Discussion`, `Study Question`, or `Resource Sharing`), optional course (up to 100), and up to 10 tags (50 characters each). Study Questions require a course or subject. A group post submits the real group UUID; a private-community composer never drops its group and falls back to the global feed. The composer displays its audience before publishing. Posts return `group`, `group_name`, `owner_username`, timestamps, `replies`, and `comment_count`. Search/filter runs over the authorized loaded feed.

Comments return `id`, `forum`, nullable `parent`, `content`, `owner_username`, `is_removed`, and timestamps; content is limited to 10,000 characters. Omit `parent` or send `null` for a top-level comment; send a nonremoved comment UUID from the same post for a nested reply. A missing, removed, or cross-post parent returns `400`. The comments endpoint returns a flat array with parent IDs. The frontend deduplicates confirmed replies and removes moderated records after refetch, while preserving a confirmed new reply that arrives during an older request.

Posts and comments include read-only `upvotes`, `downvotes`, `user_vote` (`1`, `-1`, or `null`), and `can_delete`. Vote responses include the caller's `user_vote`. A user's repeated vote in the same direction removes that vote; the opposite direction switches it. Votes persist in PostgreSQL and update their target's counters within one locked transaction. Private-group access, membership and removed-content checks apply to voting. Post and reply controls disable overlapping actions, use server-confirmed counts and selected votes, and display failures without pretending an action succeeded.

Deletion uses the same soft-removal flag as moderation. Removed posts/comments disappear from ordinary reads, and a removed post's files cannot be downloaded. Resource metadata and report history are retained for recovery and review rather than discarded. Authors can remove their own content; a post owner can remove its comments, and authorized group moderators or staff can remove content within their access scope. The server supplies `can_delete`; ordinary nonowners cannot delete someone else's post. The report workflow additionally records a report resolution. Post and reply controls confirm deletion and remove content only after server success. Replies beneath a removed parent remain visible in the thread; a refresh cannot restore the removed parent.

**Prototype history:** before the November 13 integration, community creation/membership was temporary React state, and community posts discarded their group assignment. The prototype also offered a category selector and an optional local image preview. Those two controls were removed because they had no persistent backend fields/storage; the existing shared visual styling and community cards remain. Follow-user controls are not implemented.

## Reports and moderation

Authenticated users report exactly one visible target: `forum` for a post, `comment` for a comment, or `resource` for a shared file. IDs are UUID strings; `reason` is nonblank and at most 4,000 characters. Unknown/invisible targets, blank reasons, and conflicting targets return `400`. Anonymous/CSRF-invalid writes return `403`.

`Report` returns `id`, `reporter`, `reporter_username`, nullable `forum`/`comment`/`resource`, `reason`, `is_resolved`, `created_at`, `resolved_at`, `resolved_by_username` when present, and `resolution`. Review metadata includes `target_kind` (`post`, `comment`, or `resource`), `target_title`, `target_content`, `target_author_username`, `target_is_removed`, `group`, and `group_name`. The server derives identity, target metadata, and resolution fields; clients do not supply them.

**Review reports** shows the caller’s unresolved queue. Group owners/co-owners/moderators can review reports for their groups. Staff can review all reports, including standalone discussions. Ordinary members receive an empty queue. **Remove content** soft-removes the target and resolves its report; **Dismiss report** resolves it without removing content. Both preserve the audit record. An unauthorized report operation returns `404`; an already-resolved report returns `400`. The client updates its queue/content only after the server accepts the action. The API supports resolved/history queries, while the current UI focuses on unresolved reports.

Post report buttons are hidden for the current author; comment/file reports use their authenticated API records. File reports include an authorized download link for review. Browser-demo mode blocks all shared discussion/community actions and prompts sign-in.

## Shared Markdown and PDF files

| Method | Path, relative to `/api` | Request body | Successful response |
| --- | --- | --- | --- |
| GET | `/resources/?forum=<UUID>` | — | Visible `Resource[]` for that post |
| POST | `/resources/` | Multipart fields `forum` and `file` | Created `Resource` (201) |
| GET | `/resources/:id/download/` | — | Attachment or redirect to a short-lived authorized download |

`Resource` contains `id`, `forum`, `owner_username`, `name`, byte `size`, `content_type`, `created_at`, and `download_url` (`/api/resources/<UUID>/download/`). Storage keys and service credentials are never exposed in API records. Metadata is stored in the database; file bytes use the configured backend storage. Downloads authorize access to the parent discussion and reject removed files/posts or invisible private-group content.

Uploads accept only `.md` and `.pdf`, up to 10 MiB per file and a 200-character filename. The backend verifies a PDF signature or nonempty UTF-8 Markdown without NUL characters. The browser supplies multipart boundaries; the shared request helper sends session credentials and CSRF without overriding multipart `Content-Type`. Public-group nonmembers can read/download but must join to upload; staff capabilities also apply. Rate limiting can return `429`; storage failures return `503` with a safe message.

A failed upload preserves the selected file for retry. Successful uploads appear only after server confirmation. Downloads open separately so access/storage errors cannot replace the app and discard drafts. Shared file bytes are downloaded as attachments, not injected into the discussion page. File reports use the same moderation queue and permissions as posts/comments.

## Personal API keys

Signed-in users can open **API keys** or `/keys`. The direct URL still passes through the normal session gate. All routes below are relative to `/api`, require authentication, and enforce CSRF on writes.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/keys/` | — | The caller's records, newest first |
| POST | `/keys/` | `{"api_key":"personal-provider-key"}` | Created metadata (201) |
| DELETE | `/keys/:id/` | — | Empty response (204); foreign/missing IDs return 404 |

Metadata contains only `id` and `created_at`. Plaintext keys and ciphertext never appear in responses. Input is a nonblank string of up to 512 printable ASCII characters, without spaces; invalid input returns 400. Creation is throttled; key-storage configuration/corruption failures return a sanitized 503. Saving stores the key; it does not prove that Gemini accepts it.

The newest saved personal key takes precedence. When none exists, an explicitly configured server key can provide AI access. A corrupt saved key fails safely instead of silently switching billing to the server key. `GEMINI_MODEL` is required in both modes. Deleting a key does not revoke it with Google, and deleting the newest key can expose the previous saved key as the active choice.

The panel clears the input after a successful save and when leaving the panel/session. Keys are never written to browser storage. Loading and pending writes disable conflicting actions; deletion requires confirmation. A failed save retains the draft in the mounted form for correction. See [deployment key management](aws-handoff.md) for the stable encryption key and recovery requirements.

## Notes and quizzes

`Note`:

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "title": "Scrum fundamentals",
  "content": "# Scrum\n\nA team delivers a useful increment.",
  "updated_at": "2026-10-28T12:00:00Z"
}
```

`QuizDraft`:

```json
{
  "note_id": "11111111-1111-4111-8111-111111111111",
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

A saved `Quiz` contains those fields plus `id` and `created_at`. Each question has a unique ID within the quiz and a zero-based `answer_index`. Students can try an unsaved draft for practice. Checking answers on a saved quiz adds an entry to its history.

For an account quiz, Django grades the submitted map of question IDs to option indices against the saved quiz. A full attempt covers every question. Passing a prior attempt's ID as `source_attempt_id` grades just the questions missed on that attempt. Each result contains `id`, `created_at`, `answers`, `correct_count`, `total_count`, `missed_question_ids`, and `source_attempt_id`. Reuse the same `request_id` UUID when retrying a submission after a lost response. Browser demo keeps equivalent history locally in keys beginning with `cp317.study.demo.attempt.`.

Notes require a nonblank title (maximum 200 characters) and nonblank Markdown content (maximum 100,000 characters). A chat prompt is nonblank and at most 4,000 characters. Enforce matching validation on the server. The user must save the current note before AI/quiz requests, and the backend loads that owned note by ID and uses its saved content. The chat request includes the current conversation in order, alternating user and assistant messages; the last entry is the new user prompt. Chat history remains in the current workspace session and is not a persistence requirement in this MVP.

## Backend integration

- Keep the authenticated DRF defaults. The frontend now restores sessions with GET `/auth/me/`, bootstraps GET `/auth/csrf/` before POST `/auth/login/` or `/auth/register/`, and ends sessions through POST `/auth/logout/`. Successful logout unmounts private note, quiz, and conversation state. If logout returns 401/403, the client checks `/auth/me/` and clears cached identity only when the session is confirmed ended; an active-session CSRF error or network failure remains visible in the application shell. The client sends `credentials: include` and `X-CSRFToken` from the readable `csrftoken` cookie on writes. In local integration testing a staff developer can establish a session and CSRF cookie through the proxied `/admin/` login. Do not disable CSRF/authentication to make the interface work.
- Prefer a same-origin API. A separate backend origin needs explicit CORS credentials, trusted CSRF origins, suitable cookie settings, and a CSRF token/bootstrap arrangement; the frontend cannot read another origin's cookie. `API_PROXY_TARGET` configures local development only.
- Filter note and quiz lists by the authenticated owner. Check ownership on every note, chat, generation, and quiz-save request; never trust the submitted `note_id` or quiz answer fields as authorization. Validate and bound AI inputs/outputs on the backend, keep provider keys server-side, and enforce provider timeouts/rate limits.
- Return JSON errors with appropriate HTTP status codes: 400 validation, 401/403 authentication/access/CSRF, 404 missing resource, and 5xx service/provider failures. The frontend displays safe backend error details, preserves unsaved input, and validates response shapes. The browser shows elapsed time while waiting. The backend applies `GEMINI_TIMEOUT_SECONDS` to both the SDK and the whole provider call. The default and maximum are both 120 seconds. Each call gets one attempt. Verify server/proxy request budgets separately for deployment. A timeout does not prove a write was not committed; refresh the library before repeating a create if the result is uncertain.
- Note/quiz persistence, migrations, ownership and fake-provider tests are implemented. The [production runbook](deployment.md#deployment-evidence) records deployed authentication, owned note/saved-quiz storage, restart persistence, and backup restoration. Current real-Gemini and deployment acceptance must be recorded separately from mocked tests and the earlier Sprint 1 evidence. Local demo storage is separate from cloud persistence.

## Handoff checks

1. In Browser demo mode create, edit, save, reload, search, and reopen a Markdown note; verify untrusted HTML does not execute in the preview.
2. Generate and save a sample quiz. Open the saved quiz, miss a question, check your answers, and retry the missed question. Reload and reopen the quiz to see both scores.
3. Create a student account, sign in through Account workspace, then repeat those flows with both successful and failing requests.
4. Verify persistence after a service restart and ensure a second user cannot access the first user's note/quiz IDs.
5. Create a public community, join/leave from a second student, then verify persisted membership and counts after reload. Create a private community, add a member by username, and confirm an outsider cannot discover/read/post/download its content.
6. Publish a group post, reply and nest a reply, upload a valid Markdown/PDF file, and reload. Confirm its audience remains the same group. Invalid uploads and failed submissions must retain input and show the specific error.
7. Report a post/comment/file, review it as an authorized group moderator or staff member, then remove/dismiss it. Confirm ordinary members cannot perform the same action and removed content disappears after refresh.
8. Verify staff can use server-authorized private-group access without a membership, and an expired session can return to sign-in without exposing old private workspace state.

The default Markdown renderer does not enable raw HTML. Browser storage errors remain visible, and corrupt demo data is retained rather than silently reset. To recover manually, back up the `cp317.study.demo.v1` entry in browser developer tools before removing it; removing it deletes that browser's demo notes and quizzes.

## Validation and health checks

Generated quizzes contain five questions. Saving accepts 1–10 questions, unique IDs (up to 64 characters), 2–6 options (up to 500 characters each), prompts/explanations up to 2,000 characters, and at most 64 KiB per draft. Answer indices must be JSON integers within the option range. Drafts are client-submitted practice content, not authenticated provider output.

Chat accepts 1–21 alternating user/assistant messages, beginning and ending with user. User text is limited to 4,000 characters, assistant history to 12,000, and total history to 40,000. Use **New conversation** to reset history.

The browser checks health once when the API workspace mounts; **Check connection** or **Retry connection** triggers any later check manually. There is no recurring API polling. Compose performs a bounded startup readiness check and exits that check after success. See the [backend structure and request trees](backend-plan.md#file-tree-and-responsibility-boundaries).
