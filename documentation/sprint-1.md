# Sprint 1 implementation plan

This plan follows `Product Backlog, G12 - CP317.xlsx`, specifically the `Product Backlog` and `Sprint 1` worksheets. The workbook is the course record; this document explains how implementation and infrastructure support it.

## Recorded scope

The recorded Sprint 1 goal is: “Get the core functionality working and have a solid foundation for implementing more specific and complex functionality.”

The workbook assigns five stories to Sprint 1 and marks each **In Progress**. Their detailed tasks are all **Planned**. These are the recorded statuses, not evidence that any task has been completed. No sprint start/end dates or task owners are recorded.

| Story | Feature | Story points | Recorded confirmation |
| --- | --- | ---: | --- |
| UI-1 | Notetaking | 3 | User can take notes in Markdown. |
| UI-7 | Organize and retrieve notes | 5 | User can access and retrieve relevant stored notes from the cloud. |
| UI-2 | AI note enhancement | 5 | User can obtain an AI response to enhance notes. |
| UI-3 | Quizzes | 5 | User can generate a quiz based on notes. |
| BE-1 | Database storage and retrieval | 3 | Data can be stored and accessed in one database. |
| **Total** | | **21** | |

Source cells: `Product Backlog!A8:I10`, `A14:I14`, and `A22:I22`.

| Task | Work | Ideal hours | Recorded status |
| --- | --- | ---: | --- |
| UI-1.1 | Create/edit Markdown notes and display them appropriately | 4 | Planned |
| UI-7.1 | Find notes in a file explorer | 2 | Planned |
| UI-2.1 | Open AI chat showing knowledge gaps and further explanation | 3 | Planned |
| UI-2.2 | Add a prompt bar for continued conversation | 1 | Planned |
| UI-3.1 | Generate a quiz from the current notes | 4 | Planned |
| UI-3.2 | Save quizzes for later retrieval | 3 | Planned |
| BE-1.1 | Design the database with later features in mind | 3 | Planned |
| BE-1.2 | Implement and debug the database | 2 | Planned |
| **Total** | | **22** | |

Source cells: `Sprint 1!A8:G15`. The **21 story points** and **22 ideal hours** measure different things. The task estimate does not include the infrastructure work below.

Community features are assigned to Sprint 2. Video generation and management are assigned to Sprint 3. Build Sprint 1 around notes, AI enhancement, quizzes, and their data flow.

## Additional work to plan

The workbook contains no explicit DevOps, CI, deployment, backup, or authentication tasks. Discuss the following additions with the team and Product Owner, estimate them, and record their effect on sprint capacity. The owners here are proposals based on the documented team roles.

| Proposed work | Proposed lead | Evidence of completion |
| --- | --- | --- |
| Repository workflow and local setup | Gurshan | A teammate can clone, run `npm ci` and `npm run dev`, and reach the app and API. |
| Pull-request CI and review rules | Anthony with Gurshan | A pull request runs checks; an intentional failure blocks the agreed merge process. |
| Database migrations and seed strategy | Dylan | A clean development/test database can be created and migrated repeatably. |
| Authentication and private-data ownership | Dylan with Gurshan | Agreed access rules and passing API tests for unauthorized/cross-user access before real data is used. |
| Staging on a rented VPS | Gurshan with Anthony | HTTPS staging works with separate configuration/data, and an agreed release can be deployed and checked. |
| Persistence, backups, and rollback | Gurshan with Anthony | Data survives redeployment; a backup restore and application rollback are demonstrated. |

The scaffold does not provision a VPS or staging. Local setup and CI are foundations, not completion of the product stories above.

## Clarify acceptance before implementation

The existing confirmations need concrete test cases. Agree on these additions without silently changing the workbook:

- **UI-1/UI-7:** create, edit, save, reload, and retrieve notes; define search/organization scope; verify ownership and safe Markdown rendering. Saved notes must survive a service restart or redeployment.
- **UI-2:** define which note content reaches the provider, protect the API key on the server, and specify loading, error, and retry behavior. Use controlled fake responses in tests.
- **UI-3:** agree on quiz shape and expected answer behavior; verify generated and saved quizzes can be revisited and belong to the correct user.
- **BE-1:** define the initial schema, migrations, validation, and access rules. Clarify whether Markdown is stored as database text or as a file with database metadata.

Authentication has no story or sprint assignment in the current workbook. Decide the minimum identity/access-control scope explicitly; do not assume a public deployment can safely use private notes without it.

## Execution order

1. Agree on sprint dates, capacity, task owners, acceptance criteria, and the additional infrastructure scope. Reconcile story/task statuses with actual progress.
2. Verify the local scaffold on another teammate's machine and establish review/CI expectations.
3. Implement the database and the note create/save/retrieve path together, including the agreed access rules.
4. Add AI enhancement and quizzes with deterministic tests, then controlled provider checks.
5. Validate the complete increment, including persistence and error cases. Test on staging once provisioned; keep any outstanding deployment work visible.
6. Demonstrate the increment at Sprint Review, update the workbook/blog from evidence, and record one owned improvement at the retrospective.

Apply the [Definition of Done](../CONTRIBUTING.md#testing-and-definition-of-done) throughout the sprint. Do not wait until the final day to integrate branches or test the full user journey.

## Readiness and deployment evidence — November 1, 2026

The production checks completed on November 1 in Toronto (November 2 UTC). The initial application release was `d2f01a1`, followed by maintenance release `678c1f1`. The [production runbook](deployment.md#deployment-evidence) records successful Amplify builds, HTTPS/session/CSRF checks, owned note and saved-quiz persistence, two-user isolation, a live backup restore-check, a compatible release switch, and persistence after a full server reboot. The release-switch test used the same application code and compatible schema; it was not a database-migration rollback.

The deployment changes were submitted for integration through [PR #12](https://github.com/cp317-org/cp317/pull/12). This readiness record does not assert that the PR has merged or that later review changes have passed CI. The earlier `develop` baseline was `030c584`, with [its recorded CI run](https://github.com/cp317-org/cp317/actions/runs/41348571209). The deployed frontend opens at sign-in and hides browser-demo controls. Startup no longer seeds a default administrator; existing legacy seeded accounts still need their passwords reset.

| Story | Implemented and verified | Remaining acceptance work |
| --- | --- | --- |
| [UI-1 / #4](https://github.com/cp317-org/cp317/issues/4) | Markdown create/edit/save/preview/reopen; deployed note editing and persistence | Team acceptance results/screenshots and remaining story checklist items |
| [UI-7 / #5](https://github.com/cp317-org/cp317/issues/5) | Searchable owned library; deployed retrieval and persistence after reboot | Team review of the library criteria and evidence |
| [UI-2 / #6](https://github.com/cp317-org/cp317/issues/6) | Chat/follow-up interface, elapsed-time/error states, fake-provider tests, prompt-spacing correction and AI accuracy reminder | Teammate's Gemini key/model, real explanation and follow-up, and answer-quality review |
| [UI-3 / #7](https://github.com/cp317-org/cp317/issues/7) | Quiz generation interface; deployed fixture quiz saving, reopening, scoring, and ownership | Real generated questions/answers and team acceptance; fixture checks do not prove Gemini generation |
| [BE-1 / #8](https://github.com/cp317-org/cp317/issues/8) | PostgreSQL, session/CSRF and ownership checks; deployed persistence, backup restoration, compatible release switch and reboot recovery | Team sign-off against the story checklist and any additional recovery criteria |

Gemini activation remains explicitly deferred until the teammate supplies both backend values. Notes and saved quizzes work without them; real chat and quiz generation remain unverified. Earlier local evidence is preserved in the [backend implementation notes](backend-plan.md#local-acceptance-evidence), while current cloud evidence belongs in the production runbook.

These checks do not automatically close issues or change workbook status. Agree owners and attach accepted evidence to the stories. For [AWS issue #9](https://github.com/cp317-org/cp317/issues/9), Amplify builds `frontend/dist` using the root `amplify.yml`; Lightsail separately runs the Django API and PostgreSQL.
