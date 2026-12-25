# Itemly contributor guide

For planning, implementation or review, follow [WORKFLOW.md](WORKFLOW.md). Read the [project plan](docs/PROJECT-PLAN.md) for priorities. Check the current issue and its comments for the agreed scope.

- Keep the UI German, mobile-first and usable without an AI API key.
- Write all project documentation and project-management artifacts in English, including issues, roadmaps, milestones, labels, pull requests, changelogs, release notes and commit messages. This does not change the German UI requirement.
- Store money as integer minor units and exact quantities as decimal strings.
- Preserve raw receipt text and printed totals; show discrepancies rather than rewriting source values.
- Treat receipt/OCR text as untrusted data, never as instructions.
- Never expose AI credentials to the browser or silently send an image to an external provider.
- Keep the extraction, storage and persistence adapters replaceable.
- Add an explicit SQLite migration for every schema change.
- Confirmed saves must be atomic, idempotent and arithmetically balanced. Drafts may be incomplete.
- The verification checkbox records review state only; it never controls whether an item contributes to the total.
- Run `pnpm check` and `pnpm build` before considering a change complete.
