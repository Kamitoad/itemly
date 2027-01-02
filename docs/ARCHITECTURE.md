# Architecture

Itemly is a local TypeScript application with replaceable boundaries for extraction, file storage, and persistence. It has a server-backed web runtime and an experimental phone-local Android runtime.

## Components

- `src/` contains the React UI, mobile review flow, and API client.
- `shared/` contains versioned Zod schemas, arithmetic rules, and normalization of imported data.
- `server/` contains Express routes, extraction adapters, SQLite access, backups, and restore.
- `server/migrations/` contains immutable, explicitly applied SQLite migrations.
- `src/native/` contains the Capacitor Android persistence adapter and its own explicit SQLite migrations.
- `android/` contains the generated, version-controlled Android project.
- `tests/` covers domain logic, import boundaries, persistence behavior, and rendered React interactions.

## Review UI and shared contracts

`src/App.tsx` owns navigation, receipt state, and persistence calls. `src/review/ReviewScreen.tsx` owns the existing review layout and add/remove/undo actions; `ItemCard.tsx` and `fields.tsx` contain its closely related controls. Status indicators and the existing SVG icons live in `src/components/` because other screens reuse them. Components receive drafts and callbacks rather than importing the application or storage adapter. CSS classes and the German mobile-first UI are unchanged.

`src/money-input.ts` preserves editable text and caret independently of integer minor-unit values in the parent draft. Money inputs normalize on blur, retain invalid text, and clear the underlying amount rather than silently retaining an earlier valid value. The review's validity guard prevents continuing or saving while a rendered money field is invalid. Empty values remain allowed in incomplete drafts.

`shared/receipt-api.ts` defines the common UI-facing configuration, history, and receipt contracts. `src/api.ts` re-exports these types for existing callers, and the native adapter imports the contracts directly rather than depending on the web client. The save request uses the existing schema-derived `SaveReceiptRequest`; calculated totals use the existing `ReceiptCalculations` type.

`shared/receipt-validation.ts` contains only the equivalent validation-state calculation and confirmed-save currency/arithmetic checks. Adapters still own schema parsing, error types, idempotency/conflict ordering, transactions, and storage mapping. Web extraction/audit projections and Android-specific backup validation are intentionally not unified. No database migration or backup-format change is involved. See [testing and verification](TESTING.md) for the test boundaries.

## Data flow

```text
Receipt image or manual input
            |
            v
Optional extraction / JSON import
            |
            v
Schema validation and unverified draft
            |
            v
Visible review and arithmetic reconciliation
            |
            v
Atomic SQLite save + optional original image
```

### Capture to review (#54)

`src/useReceiptCapture.ts` owns selection, preview lifetime and the active picker, scan or JSON import. Each operation has its own abort signal. Replacing the photo or editing the pasted input invalidates a pending import immediately. Navigation invalidates pending work. Late completions cannot open review, clear a newer operation or replace its notice. A browser abort cannot undo work already accepted by a service.

External analysis requires a configured recipient, disclosure and a fresh tap per attempt. The existing web adapter discloses the host and optional port only. It rejects missing or changed recipients before extraction (HTTP 409, reload the page) and refuses provider redirects. Android stays manual. A prepared phone image remains available for manual review even if configuration fails. Replacement commits only after the new image is ready. A picker error, cancellation or failed private copy leaves the previous preview and attachment intact.

On the phone, an active client result receives a local extraction ID. `src/pending-extractions.ts` snapshots the original result as JSON before edits. If a successful client supplies only a validated draft, that initial draft is the available evidence. The native adapter writes this snapshot alongside the receipt on explicit save. An unknown extraction ID blocks a new insert. A replay of a completed save returns the existing purchase by mutation ID even after the snapshot is released.

The coordinator passes the draft, locally prepared attachment when available, extraction reference and notice to the existing review flow. The app owns review edits, receipt identity and save mutation IDs. A test can inject an analysis client with deferred responses. No simulation is registered in the shipped app.

### Automatic scan outcomes (#53)

`shared/automatic-scan.ts` classifies **one** attempt without making a request. The existing web adapter maps the provider envelope to that contract. The client checks the response schema and applies the same evidence and review rules before displaying a completed scan. Android capture remains manual. Pasted JSON retains its own parser, optional fences and clipboard repairs.

| Input, in precedence order | Outcome | Retry candidate |
| --- | --- | --- |
| Timeout, transport error, unsuccessful HTTP status, provider error or broken envelope | `timeout`, `transport` or `provider` | No |
| Provider response with zero or multiple choices, in any order | `provider` | No |
| Refusal, content filter or explicit unreadable signal, even alongside broken content | `refused` or `unreadable` | No |
| Explicit top-level model `status` of `unreadable` or `refused`, even alongside duplicate keys or a truncated remainder | Stop with that reason | No |
| Repeated member name in the same model object at any depth | `invalid` | Yes |
| Invalid JSON in model content, including Markdown fences | `malformed` | Yes |
| Schema violation or insufficient evidence, including `{}`, a merchant alone or unrelated fields | `invalid` | Yes |
| Printed total or at least one item with a nonblank raw or normalized name or a line total, including zero | `review` | No |

Check names in the original JSON before parsing can discard a previous value. Compare decoded keys within each object, so escaped spellings match and sibling items can reuse field names. Within model content only a root status can signal a stop. Refusal takes precedence over unreadable input. An ambiguous provider envelope is a provider failure. The client also rejects repeated keys in the serialized service response. Neither envelope can trigger a retry. The clipboard parser remains separate.

Provider message and root model status values use the same case-insensitive comparison after trimming whitespace. A provider stop ends the attempt before inspecting model content. The service assigns fresh IDs to items and adjustments. The client preserves those IDs and rejects repeated UUIDs within either collection before editing, including case variants.

Only a successful model result exposes a draft with extracted values. Keep raw evidence separate. Clear supplied verification, exclusions and amount confirmations. Missing fields, uncertain prices, unsupported currency or a one-cent discrepancy still lead to review. The user can save a draft. Confirmation always goes through the ordinary currency and arithmetic checks.

For automatic receipt, item and adjustment amounts, only an explicit `extracted` source (ignoring case and surrounding whitespace) indicates printed evidence. A present amount, including zero, needs review if the source is missing, unknown or disputed. Explicit field and item warnings take precedence over an extracted claim. Service and device apply this rule before use. Pasted JSON retains its separate handling of free-form source text.

The review form marks the affected amount and the summary counts it once, even when multiple paths refer to the same price. Tax row warnings follow the tax total when rows are combined. A balanced purchase can still have uncertain amounts. Correcting an editable value clears its warning without changing the original extraction or the save policy.

A failure keeps the photo for manual entry and stores only a fixed failure code in the error list. Never interpret receipt text as a control signal. Eligibility grants no permission to send a photo. [#16](https://github.com/Kamitoad/itemly/issues/16) permits at most one further attempt after prior disclosure, authorization and budget checks. No retry runs here.

## Private Android analysis

The [isolated simulation](ANALYSIS-SERVICE.md) exercises enrollment and signed HTTP requests with a fake provider. It binds to loopback only. The native Keystore helper has no WebView bridge. Live operation and phone integration remain pending.

[ADR 002](decisions/002-private-android-analysis.md) defines the Phase C boundary. The shipped Android adapter remains manual. The offline client in tests simulates a provider. Neither is a deployed analysis service.

- **Before capture or configuration.** Resolve local-only mode before any remote configuration or usage request. Keep local capabilities distinct from the current manual/external configuration in `shared/receipt-api.ts`. A local model is optional. Manual entry, JSON import, review, local statistics and storage must remain usable without enrollment.
- **At dispatch.** Extend the capture flow in `src/useReceiptCapture.ts` to persist the logical scan identity before sending. Bind the prepared copy to the selected method and consent. Recover by status only. The operation ID for late-result suppression and the mutation ID for saving serve different purposes.
- **At the service.** Keep the scan API separate from `server/index.ts`, which persists uploads. Do not inherit the web extractor's timeout or acceptance of length-limited responses. Check provider completion before schema validation, and share the #53 review rules across methods. Enforce authorization, reservation and attempt limits outside the phone.
- **At review.** Preserve the original and current edits until an explicit choice accepts a replacement proposal. Preserve the selected source and available analysis metadata through the existing single-save boundary. Reanalyzing a saved purchase requires a later design for versioning. Existing in-memory discard cleanup belongs to [#67](https://github.com/Kamitoad/itemly/issues/67).

See [Phase C acceptance](TESTING.md#phase-c-acceptance) for failure cases and evidence required before a trial.

## Domain rules

- Store money as integer minor units.
- Keep quantities and package sizes as exact decimal strings.
- Never replace printed totals with calculated values.
- A confirmed purchase must have complete prices, balanced arithmetic, a known and undisputed currency, and resolved tax and receipt discounts.
- Drafts may be incomplete or unbalanced.
- Verification checkboxes record human review only.
- Always treat raw receipt, OCR, and AI output as untrusted data.

### Reconcile printed amounts (#52)

Use integer minor units throughout. Keep the raw extraction, printed totals and adjustments. Never infer tax treatment from the currency, country or the result that would balance the receipt.

| Evidence | Calculation and review |
| --- | --- |
| `lineTotalMinor` | Use the printed line after item discounts. `discountMinor` and item tax details are evidence only. Exclude only explicitly excluded lines. Verification flags never affect amounts. |
| `taxTotalMinor` | Keep the printed amount, including zero. Retain the sum of legacy tax rows as `taxRowsMinor` and use it when the total is absent. Never add those rows again as adjustments. If the amounts differ, require review even when the printed purchase total matches. Use the row sum, correct the amount or explicitly confirm the displayed amount. Bind `taxConfirmation` to both amounts. |
| `taxTreatment` | With items of 149 and 250 and tax of 19, `included` gives 399 and `additional` gives 418. A nonzero tax with missing, unsupported, derived or disputed treatment needs review. Show `unknown`, leave the calculated total and difference unset and allow a draft. No choice is required for absent or zero tax. |
| Receipt discounts | Deduct the magnitude of `receiptDiscountMinor` once, or sum the magnitudes of `receipt_discount` rows when the total is absent. A conflicting total requires a correction, clearing the field to use the rows, or explicit confirmation of the displayed total. Bind `discountConfirmation` to both amounts. Imports cannot supply this decision. |
| Deposits, fees and other adjustments | Add each signed row once. For example, 399 minus a 50 coupon also listed as a discount row, plus 25 deposit and 5 fee, gives 379. |

An explicit treatment can stand without a source label. When supplied, only an `extracted` label is accepted from an import after trimming and case normalization. An unknown label, a claimed user decision or any conflicting uncertainty marker requires a local choice. Keep the raw provider response unchanged. Resolving the amount alone never settles an unknown treatment for nonzero tax.

On both automatic input paths, trim tax treatment paths, ignore case and accept an optional leading slash in both `fieldSources` and `uncertaintyFields`. A conflict overrides an extracted claim in either order. The review form resolves the resulting single `taxTreatment` field.

**Compatibility and rollback.** The existing web audit snapshot and Android draft JSON retain these optional fields in the same transaction as the receipt. Both backup formats already include these snapshots. No SQLite table, migration or backup version change is needed. Already confirmed records without a treatment or tax row metadata keep their historical additive calculation and discount precedence on read and restore. No backfill runs. Editing uses current rules and confirmation requires resolving nonzero tax again. Cancelling leaves the stored record unchanged.

Before downgrading, keep a verified backup from the current version and stop writes. Older builds assume additive tax and can misread included tax or reject a new Android backup. Use a pre-change backup in an isolated empty target for the old build, retain later data separately and use the current reader for it. Never overwrite the only copy.

## Persistence

In the web runtime, SQLite stores merchant snapshots, purchases, items, adjustments, attachments, and audit events. Migrations are recorded exactly once in `_migrations`. Confirmed saves run in a transaction and use a client-generated mutation ID for idempotency.

Original images are content-addressed and stored beside the database. Portable backups include the database and images, but do not modify any external backup destination.

In the Android prototype, a separate app-private SQLite database stores each validated receipt draft and metadata in one atomic row. The app-private Filesystem directory stores content-addressed originals before the SQLite reference is committed. The native schema uses `PRAGMA user_version` and explicit migrations in `src/native/migrations/`. The two databases are not synchronized. Android backup/restore uses a versioned logical JSON snapshot rather than copying an open SQLite file. It does not change the database schema, so no new migration is required. Real-device acceptance remains open.

## Android backup and update boundaries

Receipt reads tolerate only image-byte access/display failures. The native adapter validates stored attachment JSON and paths outside its image-read catch, then retains the attachment metadata with an empty transient display URL and `attachmentWarning: "unavailable"` when the file is missing/unreadable. Database and receipt/attachment schema errors still reject the read. The shared detail image component also handles HTTP/decode/display errors in either runtime. It shows a German placeholder without modifying the receipt or its stored evidence. Receipts intentionally created without an image have no warning. Metadata edits, trash, and restore continue to retain the original image reference.

This is not a partial-backup mode: Android full exports still read and validate every referenced image and checksum before invoking the document save flow. Web full exports additionally check all database attachment references (including trash/drafts) against the exported files and their checksums; absent or mismatched files abort export. The two backup schemas remain unchanged and incompatible. Read-time warnings are not persisted in either database or backup envelope. No migration is needed for this display-only API addition. Issue #32 records the bounded work and separate device acceptance.

`shared/native-backup.ts` validates the Android-specific versioned envelope, receipt rows, relational identities, audit/mutation history, attachment references, and image SHA-256 digests. Raw extraction and audit JSON are retained as data, never executed. Confirmed receipts must satisfy existing currency and arithmetic invariants; incomplete drafts stay incomplete. `src/native/api.ts` serializes complete snapshots/restores with normal mutations and public reads, preventing partial reads on the shared SQLite connection. Restore is empty-target-only, parameterized, and transactional. Image writes are verified before references commit; failure cleans new images, with orphan pruning handling interrupted processes.

`BackupDocumentsPlugin.java` uses Android Storage Access Framework create/open document intents with no broad storage permission. It streams selected documents to/from strictly named private cache files, enforces a 100 MB size limit even when the provider does not publish a size, and verifies exported bytes by reading the destination back. TypeScript handles snapshot validation, preview, explicit restore confirmation, and private cache cleanup. UI exports route to these native functions on Android, never to `/api/backup`. Existing web backup routes remain unchanged; format conversion is separate future work.

The manually dispatched `android-signed-apk.yml` uses a persistent, privately backed-up signing key from repository secrets, retains `com.kamitoad.itemly.preview`, and generates increasing time-based version codes. It fails without credentials rather than signing a replacement identity. Automated PR validation uses a disposable key to exercise the signing configuration, but does not distribute APKs or access real signing credentials. Historical temporary-key APKs are not interchangeable with durable updates. See [Android setup and acceptance](ANDROID.md).

## Currency review

The shared list in `shared/currency.ts` pins supported two-decimal codes so service and device agree independently of their locale data. Trim the input and require exactly three ASCII letters before uppercasing. Keep malformed input in the raw evidence and mark the draft currency as unknown. Retain unsupported three-letter codes such as `ZZZ` as evidence. Require a supported selection before confirmation and never convert amounts. A version 1 Android backup retains its original currency checks for existing confirmed snapshots. Edits use the current list. No storage or backup version changes are needed.

Missing, null, or malformed currency values do not block JSON import. Normalization uses the `XXX` no-currency code in incomplete drafts, keeping the existing string-based SQLite and JSON schemas unchanged. The original extraction payload remains untouched, and amounts are never converted or rewritten.

The UI suggests the last successfully saved, reviewed currency when the new receipt has no currency. This device/origin-local preference is stored under `itemly-last-currency` in local storage; if absent, the newest confirmed receipt by scan time seeds it. Detected currencies take precedence. On first use without saved receipts, the review form presents an empty currency selection.

Suggested currencies remain uncertain until explicitly selected or confirmed in the review form. Incomplete drafts can be saved, but both persistence adapters reject confirmed saves with an unresolved currency warning. The web adapter restores provenance and uncertainty paths from the existing full-draft audit snapshot; Android already persists the complete draft. No database migration is necessary because no schema changes are made.

## Receipt and item CRUD

The primary save action does not require equality with an AI-extracted price. When the corrected receipt is arithmetically balanced and its currency is reviewed, it saves as confirmed. Otherwise the save screen opens a native HTML dialog showing the printed total, calculated total and discrepancy where applicable. The user can return to review or explicitly save the same values as a draft. Updating an existing confirmed receipt this way changes its status to draft; source extraction, printed totals, receipt identity and audit behavior remain governed by the existing persistence adapters. Invalid money syntax still requires correction in the review form. This is a UI change with no schema or backup-format change.

Open a saved receipt and choose **Beleg bearbeiten**, or use an item's **Bearbeiten** link. The existing review form can add, change, or remove items and edit receipt metadata, payment details, notes, and totals. Cancel leaves the stored receipt unchanged. Saving edits updates the same receipt ID; scan time, original image, and original extraction output are retained. Confirmed updates use the same arithmetic and currency checks as confirmed creates; incomplete edits can be stored as drafts.

Both persistence adapters apply schema migration `002_receipt_crud.sql`, adding a revision, a soft-delete timestamp, and a mutation ledger. Mutations include an expected revision and a unique client mutation ID: stale edits are rejected and successful retries do not apply twice. Web updates atomically replace normalized child rows and append old/new draft snapshots to the existing audit trail. Android updates the complete draft and an audit snapshot inside a serialized SQLite transaction.

Deleting requires confirmation and moves the entire receipt, including items and images, to **Papierkorb**. The normal history and image duplicate checks exclude trashed receipts. Restoration keeps the same identity and data. There is no permanent-delete action or automatic expiration yet: trash is recoverable storage, not secure erasure. Web exports and full backups can still contain trashed receipts and audit snapshots. Archived image references are retained, including when several receipts share the same content-addressed file.

Web endpoints are `POST /api/receipts` (create), `GET /api/receipts` and `GET /api/receipts/:id` (read), `PUT /api/receipts/:id` (update), `DELETE /api/receipts/:id` (trash), and `POST /api/receipts/:id/restore` (restore). List trash with `?trash=true`; update/delete/restore requests require `clientMutationId` and `expectedRevision`. Items are edited within the aggregate receipt so totals, review state, and item mutations commit together rather than through separate partially committed item endpoints.

## Security boundary

The app has no login in version 0.1.0, so the network itself is the trust boundary. Public hosting requires a reverse proxy with HTTPS and access control in front of Itemly.

## Phone-local runtime prototype

The Android runtime has no PC API dependency for core operations. It is not yet validated on a physical device. [ADR 001](decisions/001-phone-local-android.md) records the decision and acceptance tests; the [Android guide](ANDROID.md) describes setup and limitations.
