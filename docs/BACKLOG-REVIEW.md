# Backlog review · 2026-12-25

All 33 open issues and their issue comments were checked against [main at 538b70e](https://github.com/Kamitoad/itemly/commit/538b70e94dc88b90685e495fbfd630021ec9f3ae). **No closure recommended.** This is the pre-reorganization inventory. See the [GitHub work map](GITHUB-PLAN.md) for the subsequent splits and sequencing. The [project plan](PROJECT-PLAN.md) records the owner's priorities. All 233 numbered rows were matched to the original issue bodies before editing. Row numbers are stable within each original issue.

## Evidence boundaries

| Target | Evidence | Limit |
| --- | --- | --- |
| Main, 538b70e | Fresh local `pnpm check` in a separate source export using installed dependencies. 143 tests in 15 files passed. Production build passed. | No new Android build, provider calls or physical-device tests. |
| [Draft PR #38](https://github.com/Kamitoad/itemly/pull/38), 7faa248 | Fresh local check on the PR code with documentation edits. 150 tests in 15 files passed. Production build passed. | Seven extra rendered tests. The [previous browser run](https://github.com/Kamitoad/itemly/blob/7faa248/docs/TESTING.md#save-warning-and-manual-price-corrections---issue-24) used synthetic data. Neither establishes Samsung behavior. |
| [PR #40](https://github.com/Kamitoad/itemly/pull/40), d4eec1c | README-only diff reviewed. It distinguishes main and the Android prototype. | Open. Review the PWA installability claim against #6 before relying on it. |
| [Signed build record](https://github.com/Kamitoad/itemly/actions/runs/38185223476) | #32 reports packaging 538b70e including #23 and #32. The artifact query returned no files. | Current download availability, installed version, update retention and the [device checklist](ANDROID.md#real-device-acceptance-checklist) remain unverified. #38 is absent from that build. |

## How to read this snapshot

Expand a row to see the original issue bullets and their status **on main**. The 233 bullets cover acceptance, scope, research and roadmap lists. #12 combines its decision and deliverable lists. Related verification instructions, exclusions and comments remain binding in the linked issues. A **Passed** result applies only at the indicated evidence level. **Failed** means a reviewed path contradicts the criterion or lacks a required capability. **Unverified** covers partial evidence, missing tests, pending decisions and untested targets. A green suite alone cannot close a ticket. Refresh against the live issue before editing it.

## Pilot review of #24 on PR #38

| Requirement | PR evidence | Result |
| --- | --- | --- |
| Reproduce an imported and an existing receipt edit | [Rendered cases](https://github.com/Kamitoad/itemly/blob/7faa248/tests/receipt-review.test.tsx#L240-L387) and the earlier browser check exercise both. | Passed for those paths |
| Allow price and line corrections | Review fields allow changes. The test corrects 1.29 to 1.32 and confirms when balanced. | Passed in rendered UI |
| Preserve original data and mark corrections | The draft request keeps the extraction ID, original line and printed 129, with corrected 132 marked user-entered. Check persisted provenance on the phone. | Unverified end to end |
| Keep extraction disagreement non-blocking | The warning depends on balance and currency. A balanced correction with changed prices can proceed. | Passed in rendered UI |
| Distinguish discrepancies from AI disagreement | A valid unbalanced amount opens the draft choice. Cancellation leaves both values untouched. | Passed in rendered UI |
| Confirm or explicitly save a draft | The rendered cases cover both outcomes. Earlier browser evidence includes save, reload and update of one ID. | Passed for the tested cases |
| German mobile behavior | A 360 × 800 browser check is recorded. Touch, keyboard and system Back need a compatible Samsung build. | Unverified |

**Recommendation** — Keep #24 open. Use the [workflow](../WORKFLOW.md) to review the PR independently, verify a compatible build when authorized and record the remaining results. The [CI check](https://github.com/Kamitoad/itemly/actions/runs/38283698240) and [Android compilation](https://github.com/Kamitoad/itemly/actions/runs/38283698471) passed for the draft. Test save, cancel, dismiss, restart, retained evidence and the original ID with disposable receipts. Do not merge or distribute as part of this inventory.

## Work first (4)

<details>
<summary>#16 · Android analysis and spending limits</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/16) · The [web extractor](../server/extraction.ts) sends one request with a server key, without price accounting or caps. [Android](../src/native/api.ts) currently starts with a blank draft or pasted JSON. Verify consent and budget exhaustion with the proposed scan tests. Use a fake provider first. The one-call result applies to the existing web path only. A provider error excerpt can enter an exception. Use sanitized error codes in the proposed service.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Send prompt and image only with explicit consent to a configured provider. | Unverified |
| 2 | Default to one extraction call; additional calls need a clear reason or visible confirmation. | Passed |
| 3 | Log model, token usage, estimated cost, and errors without private receipt contents. | Failed |
| 4 | Configurable monthly and per-receipt limits stop further calls safely. | Failed |
| 5 | Manual entry and JSON import remain available when the budget is exhausted. | Unverified |
| 6 | Keep API keys out of the browser. | Passed |
| 7 | Allow configurable models and prices; measure assumptions with real test receipts. | Failed |

</details>

<details>
<summary>#24 · Price corrections</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/24) · [Main](https://github.com/Kamitoad/itemly/blob/538b70e/src/App.tsx#L593-L600) gates the primary action on balance and currency. It permits manual prices and separate drafts. See the PR pilot above for the new warning, cancellation and reopen checks.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Reproduce current behavior in imported/extracted receipts and saved-receipt edits; do not assume an AI-equality restriction already exists. | Unverified |
| 2 | Allow manual changes to prices and line totals without requiring agreement with the original AI value. | Passed |
| 3 | Preserve original extraction evidence and printed totals; record corrections as user-entered. | Unverified |
| 4 | If an extraction disagreement is shown, make it a non-blocking warning. | Unverified |
| 5 | Distinguish AI disagreement from unbalanced receipt arithmetic. Confirmed saves must still be balanced; incomplete or unbalanced data can be saved as a draft. | Passed |
| 6 | Verify that a corrected, balanced receipt can be confirmed, and an unbalanced correction remains editable and draft-saveable. | Unverified |
| 7 | Check the German mobile UI on web and Android where supported. | Unverified |

</details>

<details>
<summary>#13 · Local persistence and recovery</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/13) · [Native tests](../tests/native-api.test.ts) cover local storage, retry, rollback and versioned Android restore. [Android recovery](ANDROID.md#phone-backup-and-restore) cannot import web backups. Verify offline search, process death, low storage, restore and update with #12. Extract migration as a linked follow-up.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Keep structured data and original images persistently in app storage on the phone. | Passed |
| 2 | Support manual entry, history, categories, and search offline. | Unverified |
| 3 | Save confirmed receipts atomically, idempotently, and with balanced arithmetic; drafts may be incomplete. | Passed |
| 4 | Preserve receipts and images across app and phone restarts. | Unverified |
| 5 | Clearly identify functions that require internet: regular ChatGPT chat, optional API calls, and voluntary cloud backup. | Unverified |
| 6 | Import existing validated Itemly backups. | Failed |
| 7 | Report low storage and failed writes without leaving a partially confirmed receipt. | Unverified |

</details>

<details>
<summary>#32 · Missing receipt images</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/32) · [Image UI](../src/components/ReceiptImage.tsx), [native tests](../tests/native-api.test.ts) and [web tests](../tests/repository.test.ts) cover placeholders, no-image controls, retained values and strict export. Verify real browser decode, all mutations, restarts and the signed update with #13. No new implementation until a gap is reproduced.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Return and display valid receipt data even when its original image is missing, unreadable, or cannot be decoded/displayed. | Passed |
| 2 | Preserve the original attachment reference and metadata; distinguish an unavailable image from a receipt created without an image. | Passed |
| 3 | Show an understandable German message and image placeholder while merchant, date, totals, items, review state, and other receipt data remain accessible. | Passed |
| 4 | Do not silently delete the reference, replace source evidence, or alter stored amounts/review state when handling an image failure. | Passed |
| 5 | Cover history-to-detail and trash-to-detail. Any edit or mutation offered in this state must preserve evidence and report its own failure truthfully. | Unverified |
| 6 | Keep full-backup validation strict: missing images still prevent claiming that a complete backup succeeded. This UI fix does not create a database-only backup/restore mode. | Passed |

</details>

## Split by independent acceptance (3)

<details>
<summary>#1 · Receipt editing</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/1) · [Review](../src/review/ReviewScreen.tsx) supports merchant, payment, tax and receipt discount but lacks an adjustment editor for deposits and fees. Both adapters cover validation and audit. Separate that editor from import/add/cancel/reopen, audit comparison, restart and mobile acceptance with #24 and #27.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Open a saved receipt from its detail view in the existing review form. | Passed |
| 2 | Correct merchant, purchase, payment, item, discount, deposit, fee, and tax data. | Failed |
| 3 | Add new items manually both during receipt creation after image import and when editing an existing receipt. | Unverified |
| 4 | Canceling leaves the saved record unchanged. | Unverified |
| 5 | Revalidate the schema and totals before saving. | Passed |
| 6 | A confirmed receipt can remain confirmed only when its arithmetic is balanced. | Passed |
| 7 | Changes persist across browser and server restarts. | Unverified |
| 8 | The flow works on mobile screens. | Unverified |
| 9 | Record significant changes in the existing audit trail. | Passed |

</details>

<details>
<summary>#11 · Server protection</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/11) · [Private-use guidance](../SECURITY.md) and [upload limits](../server/index.ts) exist. No startup exposure guard or complete mobile HTTPS procedure was found. Separate web hardening from #16. Require a controlled denial test and log review before any remote use.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Document a private operating mode that restricts API, upload, export, and backup access. | Unverified |
| 2 | Prevent public exposure without access control or block it with a prominent configuration warning. | Failed |
| 3 | Document an HTTPS approach for mobile access without bypassing certificate warnings. | Failed |
| 4 | Limit and validate uploaded files, imported JSON, and backup files. | Unverified |
| 5 | Never expose API keys to the browser or logs. | Unverified |
| 6 | Prove in a security test that an unauthorized client cannot retrieve a receipt image or backup. | Unverified |

</details>

<details>
<summary>#27 · Interaction coverage</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/27) · [Rendered tests](../tests/receipt-review.test.tsx) cover money editing. [CI](../.github/workflows/ci.yml) runs isolated tests. Split the import and cancellation journey from full trash interactions (#2) and unavailable-server browser cases (#6). Keep the evidence types in [testing](TESTING.md) distinct.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Cover the money-field editing sequence in #23 (including 1,29 → 1,32, caret/intermediate input, and blur), and manual AI-price correction in #24. | Unverified |
| 2 | Cover manual item addition during import/create and saved-receipt editing in #1, including cancel, save/reopen, and balanced versus draft behavior. | Unverified |
| 3 | Cover trash confirmation, keyboard interaction, overview removal, and restore in #2. | Failed |
| 4 | Exercise German mobile viewport behavior, accessible names/focus where relevant, and a representative unavailable-server state for #6. | Failed |
| 5 | Run the tests deterministically in local development and CI, with test data isolated from user data. Document how to run them. | Passed |
| 6 | Keep repository tests, browser tests, and physical Samsung acceptance in separate evidence categories. | Passed |

</details>

## Keep focused (6)

<details>
<summary>#12 · Local Android architecture</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/12) · [ADR 001](decisions/001-phone-local-android.md) compares alternatives and identifies reusable code. It remains proposed. Complete migration planning and local protection decisions. Share the device evidence from #13 instead of scheduling duplicate tests.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Compare an Android wrapper with local SQLite and image storage against browser-local PWA storage. | Passed |
| 2 | Identify reusable UI, schema, arithmetic, and review logic. | Passed |
| 3 | Design replaceable storage and extraction adapters and migration from the current PC server. | Unverified |
| 4 | Test camera, background behavior, low storage, app updates, and restoration on a Samsung device. | Unverified |
| 5 | Define security boundaries for API keys, local encryption, and optional cloud export. | Unverified |
| 6 | A concise architecture decision in `docs/decisions/` with trade-offs. | Passed |
| 7 | A runnable proof of concept that stores one receipt and image across app restart. | Unverified |
| 8 | An implementation plan with tests and migration steps. | Unverified |

</details>

<details>
<summary>#31 · Android Back</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/31) · [Screen changes](../src/App.tsx) use local state. No shared Android listener, stack or root policy was found. Preserve draft and image on every route. Exercise repeated presses, busy states and teardown in tests and on Samsung alongside #13.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Use a shared back-navigation decision for the Android system Back button/gesture and the corresponding in-app Back control. | Failed |
| 2 | Track meaningful user-navigation entries and restore the previous screen in one step; avoid double pops, loops, or jumping straight to the overview from a deeper screen. | Failed |
| 3 | Cover overview → receipt detail, capture → JSON import, review → final save preview, and saved-receipt editing. | Unverified |
| 4 | Preserve the active draft, selected image, and receipt identity when going back. Apply the same cancellation or unsaved-edit handling for both Back controls; do not silently discard data or confirm a save. | Unverified |
| 5 | Respect existing restrictions while saving, importing, selecting an image, or restoring data. Async completion must not unexpectedly navigate forward after the user has already gone back. | Unverified |
| 6 | Register and clean up the Android Back listener correctly so remounts do not add duplicate handlers. | Failed |
| 7 | Define and document root-screen behavior separately; navigating back within the app must not accidentally exit it. | Failed |
| 8 | Keep the German UI and web navigation working without requiring Android or an AI API key. | Passed |

</details>

<details>
<summary>#2 · Single receipt trash</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/2) · [Detail](../src/App.tsx) has a destructive action but the prompt omits merchant, date and amount. Repository tests retain shared images. Verify both adapters, search removal, cancellation, rollback, missing attachments, focus, restart and restore before #39.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | The detail view offers a clearly destructive action. | Passed |
| 2 | Confirmation identifies the merchant, date, and amount. | Failed |
| 3 | Handle the receipt, items, adjustments, payments, attachments, and extraction data consistently. | Unverified |
| 4 | Removed receipts disappear from the overview and search. | Unverified |
| 5 | A failed operation never leaves a partially deleted record. | Unverified |
| 6 | Define and test behavior for images referenced by multiple records. | Unverified |
| 7 | Make the flow understandable on mobile and with a keyboard. | Unverified |

</details>

<details>
<summary>#26 · Documentation consistency</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/26) · [Main README](https://github.com/Kamitoad/itemly/blob/538b70e/README.md) puts editing under both v0.1.0 and planned work. The [tag comparison](https://github.com/Kamitoad/itemly/compare/v0.1.0...538b70e) shows later CRUD work. Review PR #40 against changelog, ADR, Android docs and actual #23 closure. Keep separate backup formats explicit.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Audit current claims about saved-receipt editing, manual item addition, trash, PWA installation, Android-local storage, backup/restore, and signed APK updates against the checked-in code and available test/device evidence. | Unverified |
| 2 | Correct the README's v0.1.0 feature list and planned-improvements list where later or already implemented behavior is misclassified. | Failed |
| 3 | Separate Unreleased entries from released versions and distinguish implementation from browser and Samsung-device acceptance. | Unverified |
| 4 | Explicitly state that home-server and Android backup formats differ and web-to-Android migration is not yet complete. | Passed |
| 5 | Keep release boundaries and the open status of #1, #2, #5, #6, #12, #13, and #23 accurate; link to #8 and #21 rather than duplicating roadmap scope. | Unverified |
| 6 | Use English for documentation and project-management text; retain the German UI. | Passed |

</details>

<details>
<summary>#10 · Managed item categories</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/10) · [ItemCard](../src/review/ItemCard.tsx) edits free text. Add management, an uncategorized queue and bulk assignment. Add an explicit SQLite migration for new relationships. Verify mobile migration, rename, traceability and untouched amounts. Keep automatic suggestions separate.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Create, rename, and manage custom categories. | Failed |
| 2 | List uncategorized items with their receipt, merchant, and purchase date. | Failed |
| 3 | Assign a category to multiple selected items. | Failed |
| 4 | Preserve the original printed line and amount; keep changes traceable. | Unverified |
| 5 | Do not lose existing free-text categories during migration. | Unverified |
| 6 | Support smartphone screens. | Unverified |

</details>

<details>
<summary>#15 · Spending by category</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/15) · [History](../src/history.ts) groups receipts by date. It lacks category reporting and an unassigned group with direct assignment. Follow #10. Specify adjustment allocation and verify quantities, currencies, repeated products and averages against known examples.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Filter by period and category. | Failed |
| 2 | Show item count, recorded quantities, and spending, with links to the underlying receipts. | Failed |
| 3 | Never add units, weights, and volumes into one quantity. | Unverified |
| 4 | Show currencies separately until explicit conversion exists. | Unverified |
| 5 | Show uncategorized items as their own group with a direct assignment action. | Failed |
| 6 | Document how discounts, deposits, and fees affect category totals. | Failed |
| 7 | Test weighted goods, repeated purchases, missing categories, and multiple currencies. | Unverified |

</details>

## Preserve as roadmap indexes (2)

<details>
<summary>#8 · v0.2.0 index</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/8) · Retain the original child list. Only #23 is recorded complete. Link current work to #1, #2, #11 and #24. Leave the original scope visible when other work moves. Roadmap bullets reflect child completion. Outstanding tickets are unverified at this level.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | #1 - Edit saved receipts, including manual item addition during creation and editing | Unverified |
| 2 | #2 - Delete receipts safely or move them to trash | Unverified |
| 3 | #3 - Recover unfinished drafts | Unverified |
| 4 | #4 - Extend filtering and search | Unverified |
| 5 | #5 - Restore home-server backups through the UI | Unverified |
| 6 | #6 - Install the existing home-server web app as a PWA | Unverified |
| 7 | #7 - Clean up orphaned temporary data | Unverified |
| 8 | #9 - Detect additional duplicates from receipt attributes | Unverified |
| 9 | #10 - Manage categories and uncategorized items | Unverified |
| 10 | #11 - Protect the home server, images, and backups from unauthorized access | Unverified |
| 11 | #23 - Preserve money-field input while typing | Passed |
| 12 | #24 - Allow manual price overrides despite AI extraction differences | Unverified |

</details>

<details>
<summary>#21 · v0.3.0 index</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/21) · Keep #12 and #13 open for evidence. #14, #15 and #31 remain outstanding. Uncouple optional cloud work and reporting from the personal scan milestone.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | #12 - Architecture decision and prototype for local Android storage | Unverified |
| 2 | #13 - Complete offline workflow with data and images on the phone | Unverified |
| 3 | #14 - Optional encrypted backups through Google Drive or Dropbox | Unverified |
| 4 | #15 - Category-based analysis | Unverified |
| 5 | #31 - Synchronize Android system Back with in-app navigation | Unverified |

</details>

## Defer until the related need arises (18)

<details>
<summary>#3 · Interrupted form recovery</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/3) · [Explicit saves](../src/App.tsx) do not autosave an unfinished form or offer resume, discard or recovery status. Reconsider after interrupted scan tests. Verify attachment, source, uncertainty, cleanup and retry separately.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Save review-form changes automatically as a local draft. | Failed |
| 2 | Offer an existing draft on reopening; do not overwrite it without asking. | Failed |
| 3 | Let the user resume or deliberately discard the draft. | Failed |
| 4 | Preserve image reference, import source, and uncertainties. | Unverified |
| 5 | Remove the temporary draft after the receipt is successfully confirmed. | Unverified |
| 6 | Repeated saves do not create duplicate receipts. | Unverified |
| 7 | Clearly show recovery status in the UI. | Failed |

</details>

<details>
<summary>#4 · Advanced search</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/4) · [Web queries](../server/repository.ts) and native history search merchant, item and category only. No combined filters, reset controls or receipt-number and notes matching. Test ordering, safe queries and mobile empty results with #15.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Combine date, merchant, status, and currency filters. | Failed |
| 2 | Search merchant, item name, category, receipt number, and notes. | Failed |
| 3 | Show active filters and allow individual or complete reset. | Failed |
| 4 | Preserve date grouping and newest-first order in filtered results. | Unverified |
| 5 | Explain empty results and how to clear filters. | Failed |
| 6 | Support mobile screen sizes. | Unverified |
| 7 | Validate and safely process query parameters on the server. | Unverified |

</details>

<details>
<summary>#5 · Web restore UI</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/5) · [Web restore](../server/backup.ts) is a command-line path into an empty directory. Missing UI, preview, checksum validation on import and atomic replacement. Test rollback and corrupt input separately from #13.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Select a supported Itemly backup file in the UI. | Failed |
| 2 | Validate format, version, checksums, and expected contents before import. | Failed |
| 3 | Show a clear summary and request confirmation before replacing data. | Failed |
| 4 | Back up existing data before restoration. | Unverified |
| 5 | Restore database and receipt images together or not at all. | Failed |
| 6 | Keep the previous installation usable after failure. | Unverified |
| 7 | Show imported receipts after a successful restore. | Failed |
| 8 | Explain incompatible or corrupt backup errors clearly. | Unverified |

</details>

<details>
<summary>#6 · Home-server PWA</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/6) · [Manifest](../public/manifest.webmanifest), [shell cache](../public/sw.js) and [safe-area styling](../src/styles.css) exist. Provide phone installation instructions and verify HTTPS, standalone launch, both themes and offline write failures via #27.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Provide a valid web app manifest with name, short name, theme, and icons. | Unverified |
| 2 | Allow installation from a supported browser. | Unverified |
| 3 | Support standalone launch and navigation without browser chrome. | Unverified |
| 4 | Account for display cutouts and safe areas. | Passed |
| 5 | Show understandable installation guidance where supported. | Failed |
| 6 | Clearly explain when the server or local network is unavailable. | Unverified |
| 7 | A cached app shell may appear offline, but writes must fail safely without implying success. | Unverified |

</details>

<details>
<summary>#7 · Orphan cleanup</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/7) · [Scripts](../scripts/) lack a web cleanup command, retention report and dry run. Define orphan rules and test hashes, boundaries, protected drafts, ambiguous references and repeat runs before deletion.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Define precisely when an extraction or image is orphaned. | Failed |
| 2 | Never remove referenced attachments or recoverable drafts. | Unverified |
| 3 | Provide a dry run listing all proposed deletions before actual cleanup. | Failed |
| 4 | Restrict deletion to the configured Itemly data directory. | Unverified |
| 5 | Make repeated runs idempotent. | Unverified |
| 6 | Record retention period and the latest cleanup outcome. | Failed |
| 7 | Support a documented manual run; scheduling is optional. | Failed |

</details>

<details>
<summary>#9 · Attribute duplicates</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/9) · [Hash lookup](../server/repository.ts) is insufficient for new photos of one receipt. Require merchant, date, number, total and currency tests, ambiguous matches and an intentional override. Keep this separate from request deduplication.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | After import or extraction, also compare normalized merchant, purchase date, receipt or transaction number, and printed total. | Failed |
| 2 | Explain which attributes matched and link to the saved receipt. | Failed |
| 3 | If attributes are missing or ambiguous, use cautious wording such as "possibly duplicate." | Failed |
| 4 | Allow deliberate duplicate entry; never delete or merge automatically. | Unverified |
| 5 | Keep different currencies separate in matching and search. | Unverified |
| 6 | Test identical files, new photos of the same receipt, reused receipt numbers, and missing numbers. | Unverified |

</details>

<details>
<summary>#14 · Encrypted cloud exchange</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/14) · [Manual Android JSON](ANDROID.md#phone-backup-and-restore) is unencrypted. It does not implement provider permissions or replacement backup. Defer until #13 recovery, #33 snapshot identity and #34 format are understood.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Export is explicitly user-initiated; never upload silently. | Unverified |
| 2 | The database and receipt images form a versioned, verifiable backup. | Unverified |
| 3 | Encrypt before upload; do not store the key or passphrase with the cloud provider. | Failed |
| 4 | On restore, validate version, integrity, and file paths, and back up existing data first. | Failed |
| 5 | Failures and cancellation leave local data unchanged. | Unverified |
| 6 | Explain clearly that enabling this option places an encrypted copy in the user's cloud account. | Failed |
| 7 | Request only minimal Drive permissions; keep Dropbox as a separate adapter. | Failed |

</details>

<details>
<summary>#17 · Release review</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/17) · [Privacy](../PRIVACY.md) and [security](../SECURITY.md) are inputs. Recheck claims by runtime, data recipients, jurisdictions, legal review, access, support and deletion before a public release.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Define target markets and applicable jurisdictions. | Unverified |
| 2 | Verify claims such as "stored on your device" and "nothing in the cloud" against each actual deployment variant. | Unverified |
| 3 | Explain local storage, voluntary Drive/Dropbox backups, and optional AI processing separately in privacy notices. | Unverified |
| 4 | Explain that users send images themselves when using the manual ChatGPT workflow. | Unverified |
| 5 | Review terms, liability limits, consumer information, and any withdrawal rights with qualified legal counsel where appropriate. | Unverified |
| 6 | Complete a security review of receipt and backup access, uploads, third-party permissions, and dependencies. | Unverified |
| 7 | Define support, incident, and deletion processes. | Unverified |

</details>

<details>
<summary>#18 · Store channel</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/18) · [Signed private updates](ANDROID.md#durable-manually-requested-updates) do not prove store rollback, disclosure, policy or a closed test release. Revisit after #12 and #17.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Compare private installation, closed testing, and public Google Play release by effort, data location, and update mechanism. | Unverified |
| 2 | Document packaging, signing, versioning, test track, privacy disclosures, and release rollback for a store build. | Unverified |
| 3 | Never advertise an Android wrapper as "offline on your phone" if it still requires the PC server. | Unverified |
| 4 | Recheck current store and payment rules for actual target markets before submission. | Unverified |
| 5 | Verify at least one closed test release on a real Android device. | Unverified |

</details>

<details>
<summary>#19 · Paid models</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/19) · [Manual and pasted entry](../src/native/api.ts) work without a key. Require actual usage data from #16, channel costs, pricing alternatives, renewal policy and abuse limits only if commercial use becomes relevant.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Keep manual entry and user-driven ChatGPT JSON import as the free core. | Passed |
| 2 | Measure per-receipt API costs, failed attempts, support, and store fees. | Unverified |
| 3 | Compare bring-your-own-key, scan allowances, one-time purchase, and monthly or yearly subscriptions. | Unverified |
| 4 | Offer a subscription only for ongoing value; show total price, renewal, and cancellation clearly. | Unverified |
| 5 | Review price changes for existing users, approvals, and required notices for each distribution channel. | Unverified |
| 6 | Define spending caps, abuse prevention, and a way to disable paid API calls. | Unverified |

</details>

<details>
<summary>#20 · Versioned delivery</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/20) · [CI](../.github/workflows/ci.yml) covers pull requests and main. [Manual signing](../.github/workflows/android-signed-apk.yml) and [signing tests](../tests/android-signing.test.ts) do not establish release-channel gates, rollback or verified stable distribution. Coordinate with #18.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Keep type checks, tests, and production build on pull requests and main pushes. | Passed |
| 2 | Versioned releases include traceable changes and verified artifacts. | Unverified |
| 3 | Distinguish testing and stable channels. | Unverified |
| 4 | A failed check blocks release. | Unverified |
| 5 | Document rollback and data backup before schema migrations. | Unverified |
| 6 | Add Android builds and store delivery only after the phone stack is chosen. | Unverified |
| 7 | Keep secrets in protected CI variables, never logs or artifacts. | Unverified |

</details>

<details>
<summary>#25 · Payment screenshots</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/25) · [Receipt arithmetic](../shared/receipt.ts) requires itemized confirmation. Define distinct evidence, partial details and total-only reporting before schema changes. Coordinate with #10 and #15.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Select a payment screenshot, review extracted or manually entered information, and record the total payment. | Failed |
| 2 | Support an optional description of what the payment included, with item details and prices when known. | Unverified |
| 3 | Allow capture when individual prices are unknown; preserve uncertainty instead of inventing prices or a printed receipt. | Failed |
| 4 | Preserve the original screenshot and distinguish a payment confirmation from a conventional receipt. | Unverified |
| 5 | Keep manual and user-driven ChatGPT JSON workflows available without an API key; external processing requires explicit consent. | Unverified |
| 6 | Define how total-only expenses participate in storage, validation, category assignment, and reporting before implementation. | Failed |
| 7 | Keep confirmed saves atomic, idempotent, and arithmetically balanced. Use a truthful total-only representation or drafts for incomplete allocations. | Unverified |
| 8 | Verify a total-only payment, partially known item details, cancellation, and persistence on mobile. | Unverified |
| 9 | Add an explicit SQLite migration if the data model changes. | Unverified |

</details>

<details>
<summary>#33 · Last verified export</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/33) · [Backup panel](../src/BackupPanel.tsx) and [document tests](../tests/native-backup-documents.test.ts) distinguish immediate success from cancellation. No persistent snapshot status. Verify concurrent edits, restart and restore after #13.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Show the last successful user-initiated export performed by this installation and whether backed-up content changed since that export; show an explicit unknown/never-exported state. | Failed |
| 2 | Record success only after the Android document bridge confirms writing and read-back verification. Cancellation, failed writes, read-back failure, or interrupted export must not advance the successful-export marker. | Failed |
| 3 | Associate success with the exact snapshot exported. If receipts, images, trash/audit state, or included preferences change while the picker is open, the completed export must not mark those later changes as backed up. | Unverified |
| 4 | Persist the local status across app restarts. Define the change generation/fingerprint and what content participates; use an explicit SQLite migration if the schema changes. | Failed |
| 5 | Define restore/reinstallation behavior: an imported backup's `exportedAt` is not evidence of an export performed by the new installation. | Unverified |
| 6 | Use German wording such as a verified file export and changes since that snapshot. A picker/provider success does not confirm a remote cloud upload, cloud availability, or synchronization between devices. | Unverified |
| 7 | Do not claim that the file still exists or is recoverable merely because a prior export succeeded. | Unverified |

</details>

<details>
<summary>#34 · Streaming archive</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/34) · [Export](../src/native/backup.ts) serializes the entire v1 snapshot. Design bounded streaming and measure larger sets after #13. Retain v1 import, validate paths, checksums and relationships, and test rollback. Keep #14 separate.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Define a new versioned archive with a manifest/structured receipt records and separate image entries with sizes and checksums. | Failed |
| 2 | Process export and import incrementally with documented memory and size budgets; do not first assemble the complete collection or all images in JavaScript memory. | Failed |
| 3 | Retain import compatibility for existing `itemly-android-backup` version-1 JSON files and reject unsupported future versions clearly. | Unverified |
| 4 | Preserve IDs, exact quantities/minor-unit amounts, source JSON, audit/mutation history, trash, preferences, and image references. | Unverified |
| 5 | Validate entry paths, duplicate entries/IDs, relationships, content checksums, archive expansion limits, and confirmed-receipt arithmetic before exposing restored data. | Unverified |
| 6 | Preserve restore into a genuinely empty target, transactional receipt writes, staged image handling, rollback, retry, cancellation, and cleanup after interruption. | Unverified |
| 7 | Define snapshot consistency during concurrent edits and connect successful export to the exact snapshot used by the status feature. | Unverified |
| 8 | Test realistic larger collections and document measured peak memory, runtime, and failure behavior on an Android device. | Unverified |
| 9 | Keep full backups complete; database-only archives require an explicitly designed missing-image policy and are not added implicitly. | Unverified |
| 10 | Keep encryption/provider transfer design in #14. A new archive alone does not implement cloud backup or web-to-Android migration. | Unverified |

</details>

<details>
<summary>#35 · System recovery study</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/35) · [Manifest](../android/app/src/main/AndroidManifest.xml) disables Auto Backup. Manual recovery remains available. Research OEM behavior, partial datasets, protection, eligibility and device tests after #13 and #32.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Check current Android/OEM backup and device-transfer behavior, quotas, account requirements, signing/update requirements, scheduling guarantees, and exclusions against supported Android versions. | Unverified |
| 2 | Define whether SQLite data, journals, receipt images, preferences, and local status can be captured/restored consistently as one recoverable dataset. | Unverified |
| 3 | Define privacy/encryption and user-facing claims separately from Itemly's own encrypted cloud exports in #14. | Unverified |
| 4 | Explicitly address database-only restoration: either reject unsupported incomplete datasets or support preserving receipt data and references with clearly reported missing images. Do not assume system backup includes every image. | Unverified |
| 5 | Document trade-offs, eligibility, failure modes, and a real-device acceptance plan before changing manifest/rules. | Unverified |
| 6 | Retain the existing manual Android export/restore path as independently verifiable recovery. | Passed |

</details>

<details>
<summary>#36 · Scheduled export study</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/36) · Current [export](../src/native/backup.ts) is user-initiated. Study permissions, retention, background limits, failure, privacy and missed runs after #13 and #33. Coordinate size limits with #34.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Define opt-in configuration, destination selection and persisted document permissions, retention, and how the user can disable future exports. | Unverified |
| 2 | Evaluate Android background execution, battery limits, process death, device locks, unavailable/revoked destinations, storage limits, and scheduling guarantees. | Unverified |
| 3 | Define a consistent snapshot and verified completion contract; update export status only after a complete file is written and verified. Failed or skipped runs must remain visible. | Unverified |
| 4 | Define cleanup/retention so an interrupted run cannot replace the only known good backup. | Unverified |
| 5 | Decide privacy/encryption requirements for unattended exports before implementation; existing JSON exports are unencrypted. | Unverified |
| 6 | Make clear that exporting through a document provider does not confirm remote cloud synchronization, remote retention, or recovery on another device. | Unverified |
| 7 | Document a test plan and supported behavior for missed runs; do not promise exact scheduling without evidence. | Unverified |

</details>

<details>
<summary>#39 · Multi-select trash</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/39) · [Overview](../src/App.tsx) uses single receipt actions. Define selection, filter changes, cancellation, accessible controls and failure semantics after #2. Verify both adapters and Back with #27 and #31.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Offer an explicit, discoverable selection mode with German labels, for example “Auswählen”; long press may supplement it but must not be the only entry point. | Failed |
| 2 | Show accessible checkbox/selection state on receipt cards, a selected-count toolbar, select-all for the clearly defined current result set, clear selection, and an explicit way to exit. | Failed |
| 3 | Use stable receipt IDs, retain date grouping/newest-first order, and prevent ordinary receipt navigation while a card is being toggled for selection. | Failed |
| 4 | Define selection behavior when search/filter results change, the active/trash tab changes, or the user navigates away. Never silently act on invisible or stale selections. Coordinate advanced filters with #4. | Unverified |
| 5 | Offer “In den Papierkorb” for the selected active receipts. Before applying it, show a confirmation with the selected count and identifying merchant/date/amount information. Do not silently combine totals across currencies. | Failed |
| 6 | Retain each receipt's items, adjustments, payment/source evidence, audit history, and image references, including shared images. Reuse the existing recoverable-trash model from #2. | Unverified |
| 7 | Define batch failure semantics before implementation: retain atomic/idempotent per-receipt operations and revision checks; either commit the whole batch atomically or show exact per-receipt success/failure results. Never report full success for a partial failure; retry must not duplicate mutations. | Failed |
| 8 | Disable conflicting actions during the operation, refresh the overview truthfully afterward, and keep failed selections available for review/retry. | Unverified |
| 9 | Support keyboard, screen-reader labels, and mobile touch. Escape/Back should cancel selection before leaving the overview where supported; coordinate Android system Back with #31. | Unverified |
| 10 | Selection never changes amounts or review/confirmation state. | Unverified |

</details>

<details>
<summary>#41 · Offline extraction study</summary>

[Original issue](https://github.com/Kamitoad/itemly/issues/41) · No paired device benchmark identified. Compare vision and OCR on the same 10–20 approved fixtures only if API results warrant it. Record latency, memory, errors and correction effort before choosing a prototype or documented deferral. A benchmark-backed deferral is a valid outcome. A conditional prototype must release model resources, work in airplane mode and preserve manual review.

| ID | Original requirement | Main |
| --- | --- | --- |
| 1 | Compare a compact image-capable model, such as Gemma 3n E2B, with local OCR plus parsing. Run both approaches on the same 10–20 synthetic or anonymized receipts, including long, faint, and discount-heavy examples. Manually verify the expected results before testing. | Unverified |
| 2 | Run the comparison on a physical midrange Android device, preferably the Galaxy A52s. Record the device and Android version, model download size where applicable, installed footprint, peak RAM including native allocations, cold and warm time to draft, and corrections per receipt. | Unverified |
| 3 | Count missing lines, invented lines, incorrect prices, and incorrect totals separately. Also report scans that fail to produce a usable draft. | Unverified |

</details>
