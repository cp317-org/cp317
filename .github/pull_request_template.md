## Change

Describe the problem and resulting behavior.

## Traceability

- GitHub issue:
- Workbook story/task ID:
- Sprint:
- Target branch: `develop` for feature work; `main` for reviewed promotion.

## Acceptance evidence

List the agreed criteria and how each was verified. Include screenshots only when they help review UI behavior.

## Validation

Record commands run and their results. Explain any unrun checks or remaining failures.

- [ ] Relevant automated tests and CI pass.
- [ ] Acceptance checks pass in local Compose.
- [ ] Staging checks pass, or staging is unavailable and that limitation is recorded.
- [ ] Migrations, persistence, and access restrictions were checked where affected.
- [ ] Another team member reviewed the final changes.

## Release and tracking

- Configuration, migration, or rollback considerations:
- Remaining work or risks:
- [ ] No secrets or private user data are included.
- [ ] Documentation is updated where needed.
- [ ] Workbook/GitHub statuses and actual blog entries reflect the evidence.

For a `develop` → `main` promotion, list included stories and the exact build/commit validated. A merge does not currently deploy a server.
