# Contributing

Use the course product-backlog workbook to record stories, original sprint assignments, estimates, acceptance criteria, and story status. Use GitHub issues and pull requests to coordinate implementation and retain review/test evidence. Link them using the same story and task IDs; keep status changes consistent in both places.

## Scrum responsibilities

Ethan is the Product Owner and owns backlog ordering and product clarification. Developers estimate and plan the work together. Gurshan works on DevOps/full stack, Anthony on DevOps/QA, Gavin on frontend, and Dylan on backend. These specialties do not make testing or quality someone else's responsibility. The team must explicitly assign the Scrum Master responsibility; the current workbook does not name one.

For each sprint:

1. **Plan together.** Agree on dates, a Sprint Goal, available capacity, selected stories, acceptance criteria, and task owners. Keep story points separate from task ideal hours. Include testing and infrastructure effort in the plan.
2. **Inspect progress daily.** Hold a Daily Scrum of no more than 15 minutes to inspect progress toward the Sprint Goal and adapt the day's plan. Update task status, blockers, and remaining work. Record actual participation and time in the course blog.
3. **Refine upcoming work.** Clarify scope, dependencies, risks, and testable acceptance criteria before selecting future work. If new work affects this sprint, discuss the trade-off with the Product Owner and update the plan without undermining the Sprint Goal. Preserve the workbook's original sprint assignment.
4. **Review the increment.** Demonstrate working behavior against acceptance criteria, collect feedback, and update the backlog. Show actual results and known limitations. A review is not a substitute for testing.
5. **Retrospect.** Record what helped, what slowed the team down, and one concrete improvement with an owner for the next sprint.

Use the blog for actual activities and outcomes, not estimated or reconstructed hours. Do not mark a story Done just because its implementation task or pull request is complete.

## Branch and pull-request workflow

`develop` integrates the team's current work. `main` records reviewed release candidates. No separate long-lived branch is needed per developer or sprint.

```sh
git switch develop
git pull --ff-only
git switch -c feature/UI-1-notetaking
```

Use `feature/<story-id>-<description>`, `fix/<issue-id>-<description>`, or `chore/<issue-id>-<description>`. Link the issue and original workbook story/task in the pull request. Commit only files related to the task.

Open feature pull requests against `develop`. Obtain at least one teammate's review and passing CI checks before merging. Resolve review comments and test the final changes. Keep pull requests small enough to review and integrate regularly. Do not push directly to `main` or `develop`, force-push a shared branch, or commit secrets.

Both `main` and `develop` are protected: the `frontend`, `backend`, and `compose` checks must pass, the branch must be up to date, at least one teammate must approve the final changes, and review conversations must be resolved. These requirements also apply to administrators. Do not bypass or weaken them to merge a change.

Promote `develop` to `main` with a reviewed pull request containing the included stories, validation results, and release risks. Use a regular merge for this promotion to preserve the shared branch history. If a fix is made from `main`, bring it back into `develop` promptly. A merge to `main` does not currently deploy a server.

## Testing and Definition of Done

A story is Done when all applicable conditions hold:

- Its agreed acceptance criteria are met and demonstrated with evidence linked from the issue or PR.
- Relevant automated tests cover the behavior and important failures; the `frontend`, `backend`, and `compose` CI checks pass, including strict type checking and a production build.
- Another team member reviewed the final changes and review comments are resolved.
- The integrated behavior works with the shared local Compose setup. When staging is available, the same acceptance checks pass there. Deployment-dependent work remains incomplete until tested in its target environment.
- Database changes include reviewed migrations. Persistence and access restrictions are tested where relevant.
- Setup or usage documentation is updated when behavior changes, with no secrets or private data committed.
- Workbook and GitHub statuses agree, and the blog records actual work and outcomes.

Until staging exists, record that limitation in validation evidence rather than claiming a staging test. Failing acceptance criteria or unfinished required work stays open and returns to backlog planning at sprint end; do not count partial stories as completed velocity.

## Application-specific checks

- **Notes:** verify create/edit/reload behavior and saved-data retrieval. Treat rendered Markdown as untrusted input; do not enable unsafe HTML rendering. Test an XSS payload before claiming safe rendering.
- **User data:** define authentication and per-user access rules before using real user data. Test that one user cannot retrieve or modify another user's private notes or quizzes, including direct API requests.
- **AI and quizzes:** keep provider keys on the backend. Use fake responses for repeatable local/CI tests, and separately record controlled provider integration checks. Cover loading, empty input, provider errors, and retries without exposing credentials.
- **Database:** commit migrations and validate them against a clean test database. Never use production credentials or production data in development or CI.

Before introducing a new dependency or service, explain the need in the issue/PR and confirm how it affects local setup, tests, cost, and deployment.
