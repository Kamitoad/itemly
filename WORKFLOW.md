# Working on Itemly

Start with the [product goal](docs/PROJECT-PLAN.md), [project rules](AGENTS.md) and the current [issue](https://github.com/Kamitoad/itemly/issues) including comments. The owner decides product scope, external processing, spending and release. Use English for project records and German for the UI. See [setup](CONTRIBUTING.md), [architecture](docs/ARCHITECTURE.md), [testing](docs/TESTING.md) and [Android checks](docs/ANDROID.md#real-device-acceptance-checklist) as needed.

## From an idea to one change

1. **Backlog.** Search existing issues and PRs first. A one-sentence problem and an example are enough for an idea. Record decisions in the issue. Reserve the PR for the change and its evidence. Use an [architecture decision](docs/decisions/) for durable trade-offs.
2. **Ready.** Agree on one user outcome, target runtime, owner, exclusions, dependencies and observable checks. Give each mandatory requirement a stable ID. Map each to a test or a manual step with an expected result. Include failure and recovery where relevant. Resolve material unknowns before building. Record reversible assumptions. Keep at most a few candidates ready. For an existing checklist, retain its wording and use the numbered rows in the [backlog review](docs/BACKLOG-REVIEW.md) as stable IDs. Give later checks a distinct prefix.
3. **In progress.** Use one working conversation per coherent change. Inspect existing patterns across the affected workflow. For data changes, [check test coverage](#test-coverage-for-data-changes) before implementation. Reproduce a defect first where possible. Implement the smallest independently testable change, including the appropriate tests. Keep unrelated edits out of the diff.
4. **Review.** Run `pnpm check` and `pnpm build`. Compare against the original issue, including later decisions. Use the [PR template](.github/pull_request_template.md). For each ID record **Passed**, **Failed** or **Unverified**, with the target, check and evidence. A missing check remains unverified. Use `Refs #N` while any required check is pending or the PR covers only part of an issue.
5. **Done.** Every mandatory check has passed on its required target and the agreed change has landed. Update the issue with the decision and evidence. Track delivery separately unless the issue requires it. Do not merge, publish, sign or distribute a build without the owner's instruction.

## Test coverage for data changes

Before coding, map the relevant paths below to the issue's acceptance IDs. For each, identify a concrete input, the expected outcome and a test or manual check. Reuse existing tests where they cover that behavior.

- **Input paths.** Which routes can supply or change the value? Check typing, paste, automatic extraction and restored data where applicable.
- **Edge cases.** What should happen with missing, partial, ambiguous, invalid or out-of-range input?
- **Editing.** What happens during correction, clearing, cancellation, undo and re-entry? Try a valid prefix followed by invalid characters.
- **Persistence.** After saving, sorting and reopening, do values, warnings and source evidence still belong to the same record? Check stable IDs when row order changes.
- **Side effects.** Which unrelated items, totals, original values or existing workflows must remain unchanged? Check for unintended writes or external calls.

During review, challenge at least one assumption with a counterexample. Record the result in the PR evidence table and mark any untested required path **Unverified**. Add a regression test for each reproduced defect where feasible.

## Triage new findings

During implementation, testing and review, recommend **where to fix each finding** and **whether it blocks this merge**. Give a priority and a short reason based on the affected acceptance criterion, user impact and available workaround. Compare with the target branch when practical.

- **Fix in the current issue or PR** if a mandatory criterion fails or the change introduces a regression. Block merge until the fix passes the relevant checks.
- **Track separately** if the fix is independent, acceptance still passes and the product remains safe to use. A related topic alone does not justify expanding the PR. Search for an existing issue and link it. If none exists, propose one with reproduction steps and the expected result. Create it only when authorized.
- **Escalate critical risks immediately.** Block the affected merge or release for risks such as data loss, a security breach or a broken core workflow, even if a separate issue owns the fix.
- **Investigate unclear failures.** For a failed CI run, check logs and compare with the target branch. If a runner outage prevented a test from running, mark that test **Unverified**. A failed test is **Failed**. Keep the merge pending until required checks pass.

## Organizing the backlog

Choose at most one [goal label](docs/GITHUB-PLAN.md) for the outcome a ticket supports. A version milestone is a separate release commitment. Keep independent work in linked issues and add a sub-issue only when the parent owns that scope. Use **blocked by** for a required deliverable. When only a subset is needed, link the specific checks in the body so unrelated work can proceed.

## What counts as evidence

| Change | Minimum useful evidence |
| --- | --- |
| UI or navigation | Rendered interactions plus the affected real browser or device flow. Ask someone to try the main task without coaching when practical. Record where they stop. |
| Receipt data | Known input and expected stored values, retry and failure, then reopen. Check printed evidence, exact amounts, review state and draft versus confirmed rules. |
| AI or external services | Synthetic fixtures and a fake provider first. Verify consent, destination, call counts, budget and fallback. Never put secrets or private receipt contents in issues or logs. |
| Storage, migration or release | Identify source and target versions, rollback and human reviewer. Use disposable test data and an isolated restore target. Never uninstall the only copy to test an update. |

Distinguish source, automated tests, browser behavior, packaged APK, installed update and physical-device verification. For example, [#24](https://github.com/Kamitoad/itemly/issues/24) and [PR #38](https://github.com/Kamitoad/itemly/pull/38) separate a balanced correction from a discrepancy saved as a draft. The PR's browser results cannot verify Samsung Back behavior.

## Working with an AI assistant

Pick effort to match the task. For feature planning or implementation, give a short model and effort recommendation when useful and available in the current editor. Preserve the user's selection. Keep changing model lists out of the repository.

- **Plan** — Read the issue, related PRs and relevant code. Draft the outcome, non-goals, decisions needed and acceptance checks. Do not publish a draft.
- **Build** — Implement the agreed issue. Test each original requirement and report the result, evidence, assumptions and remaining work.
- **Review** — For integration, significant changes or release, start a fresh review with the original issue and commit. Check the workflow before reading the implementation summary. Separate reproduced defects, suspicions and unverified cases. [Triage each finding](#triage-new-findings) and report without editing.

Group fixes only when they can be verified and reverted together. Address data loss separately. Retest the defect and the normal path. Under time pressure the owner can defer scope explicitly and link the remaining work. Keep checks for retained requirements. Hand off the issue, commit, decisions, evidence, open items and next owner.
