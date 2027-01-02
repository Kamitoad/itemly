# Testing and verification

## Automated checks

Run from the repository root:

```sh
pnpm check
pnpm build
```

`pnpm check` type-checks the application, server/domain tests, and the separate UI-test TypeScript project, then runs all Vitest tests. Existing domain and persistence tests retain the Node environment. `tests/receipt-review.test.tsx` opts into jsdom, renders the actual `App` under React Strict Mode, and uses React Testing Library and user-event for focus, typing, deletion, blur, and button interactions. Persistence and platform boundaries are mocked in these UI tests, not the review components or their parent state.

The jsdom dependency is kept on the 27.x line so these tests remain compatible with the project's existing Node.js 24+ requirement; newer DOM-test releases must be checked for stricter Node minor-version requirements before upgrading.

The rendered tests cover item and receipt-level money fields, the `1,29 → 1,32` correction and caret positions, comma/point input, intermediate values, clearing, blur formatting, excessive precision and invalid final input, arithmetic feedback and save gating. They also cover adding items during manual creation and saved-receipt editing, removing/undoing an item, exact quantities, original printed text, extraction identity, and update-versus-create routing.

`tests/receipt-validation-cases.ts` provides independent expected outcomes for both persistence adapters. Repository and native-adapter tests cover the same create/update cases before and after validation consolidation, including currency-error priority, incomplete and unbalanced drafts, zero prices, empty receipts, excluded positions, review-only checkboxes, unchanged values after rejected updates, and successful idempotent retries. The native tests simulate Capacitor boundaries and use Node SQLite; they do not run on Android.

DOM simulation does not verify CSS layout, touch input, a mobile keyboard, Android plugin behavior, or real-device backup/update safety. Keep those checks separate.

## Capture to review — issue #54

Run `pnpm exec vitest run tests/receipt-capture.test.tsx tests/native-capture.test.tsx tests/native-api.test.ts tests/extraction.test.ts tests/scan-json.test.ts` for focused coverage.

- F1–F2. Use a deferred client under Strict Mode. Check disclosure, missing configuration, decline, reconnect, rapid taps and cancellation. Settle the previous attempt both ways during a retry. Cancel a replacement or fail the picker or private copy. Reopen after manual save and compare the original image bytes. Edit the merchant, continue, go back and verify the correction before saving.
- F3–F4. Reject invalid responses. Verify that the prepared phone image and extraction reference reach explicit save without adopting a service receipt ID. In `tests/native-capture.test.tsx`, use the real native adapter over in-memory SQLite and simulated device plugins. Correct a merchant, save, reopen and compare the corrected draft with the original evidence in the backup. Check pasted JSON as a control. Verify that an unknown extraction ID cannot silently lose evidence and a repeated save still returns the same receipt. Run the full suite for persistence and backup regressions.
- F5. Hold import A open, replace its image and JSON in the same form, and start B once. Settle A while B is pending. B stays locked with its own inputs and opens review only when B finishes. Check zero receipt writes before explicit save.

Use synthetic images and a local stub for browser checks. Physical Android Back and the full offline photo-to-save fixture remain separate checks under #31 and #42.

## Offline receipt scan (#42)

Run `pnpm exec vitest run tests/offline-scan.test.tsx` from the repository root. The suite renders the German app in Strict Mode with jsdom and uses the native receipt adapter over in-memory SQLite. The picker returns one of the two synthetic PNGs in `tests/fixtures/`. Capacitor storage plugins are simulated. The tests reject fetch and XHR traffic and count simulated attempts separately from receipt rows.

| #16 | Input and expected observation |
| --- | --- |
| S1 | Select a photo, reconnect and decline. Manual entry keeps the image with zero attempts. Pasted JSON still works after a budget denial. |
| S2, S7 | Approve the EUR 3.99 image twice rapidly. Verify one attempt, TEE (1.000 Stk, 149 cents), BIRNEN (0.625 kg, 250 cents) and no automatic save. Confirm EUR and save. Replay the same mutation and compare the reopened ID, values, image bytes and original extraction. |
| S3, S4 | Malformed or schema-invalid output can consume one authorized retry on the same image. Two invalid outputs stop even with a third reply queued. Check the manual fallback and the retained image. |
| S5 | The EUR 4.00 image has identical lines. After one attempt keep the one-cent difference. Explicitly save a draft or correct the first line and confirm. Compare the backup against the unedited input. An unsupported currency remains reviewable. |
| S6, S7 | Exercise refusals, unreadable images, credentials, timeout, transport and provider errors, cancellation, denied retries and competing scans. Settle the cancelled scan both ways while editing a saved purchase. Check its ID, attachment, revision and evidence. |

The test-only client in `tests/offline-client.ts` scripts provider outputs and runs the shared #53 classifier. It simulates one budget period per instance and reserves one abstract unit before each attempt. These units do not represent prices. This demonstrates the #16 scenarios offline. Server authorization, durable limits and usage records belong to #44 and #56. Physical camera, restart and live accuracy remain separate device checks under #48.

## Receipt review interactions (#47)

Run the focused checks from the repository root. Repeat the same command to check isolation. CI includes these files in `pnpm check` and runs `pnpm build`.

```sh
pnpm exec vitest run tests/native-review.test.tsx tests/receipt-capture.test.tsx tests/offline-scan.test.tsx
```

- **T1–T2.** `native-review` drives the real review and history screens in jsdom with the native adapter and the same simulated plugins as #42. Compare the backup before and after cancelling an edit, then check the exact old and new drafts for a single update. The CAD case checks selection, blur, warning cancellation, draft reopen and balanced confirmation.
- **T5.** `receipt-capture` controls pending replies and mocks the API. Resolve and reject after navigation, cancellation or switching to an edit. Check the active form, image, target ID and absence of premature writes. Reuse the configuration and double-tap cases and the [offline scan](#offline-receipt-scan-42) for attempt counts and native persistence.

### Browser replay (T3–T4)

Use a fresh browser profile at 360 × 800, a loopback-only server with an empty temporary `DATA_DIR`, no provider key and the production web build. Inspect the accessibility tree and check for horizontal overflow in review and the modal.

1. Import `{"merchantName":"Testmarkt","currency":"CAD","totalMinor":129,"items":[{"rawName":"COFFEE RAW","lineTotalMinor":129}]}`. In “Positionssumme CAD”, delete the last two digits and type `32`. Check `1,2`, `1,`, `1,3`, `1,32` with the caret at the end. Tab away and check the value.
2. Choose “Weiter” and “Einkauf speichern”. The modal “Beleg mit Prüfbedarf speichern?” focuses “Zurück zur Prüfung”. Tab to “Trotzdem als Entwurf speichern”. Escape must restore focus to the save button without writing. Return to review, then repeat with the dialog's return button. Both paths retain 1.32 against 1.29. Explicitly save a draft, reload, reopen and correct the line to 1.29. Confirm revision 2 of the same ID.
3. Import `tests/fixtures/receipt-399.png` with just the TEE line from the T1 JSON. Add “Birnen” for 2.50 before saving. Reopen “Artikel Birnen bearbeiten”, rename to “Bio-Birnen” and confirm discard via “Bearbeitung abbrechen”. Expect “Birnen” at revision 1. Repeat and save for revision 2.
4. Separately mount `App` with the test-only `offlineClient` as `analysisClient` and the #42 S5 response. Select `receipt-400.png` via file input. Check zero attempts before “Mit Testdienst analysieren”, one after approval, 4.00 printed versus 3.99 calculated and the same focus and Escape behavior. Keep this bundle outside production.

Record browser results separately from CI and native-adapter simulations. Physical camera, soft keyboard, Android Back and restart require a device.

## Phase C acceptance

Run [the restricted service checks](ANALYSIS-SERVICE.md) for #44. Keep hosted simulation, native compilation, device execution and effective cloud permissions separate.

Planned checks for [ADR 002](decisions/002-private-android-analysis.md). No runtime result is claimed here. Reuse #16 S1–S8 and the #42/#47 fixtures with synthetic images, a controllable clock, fake billing and a fake provider. Record build, target, logical scans, provider attempts, reservations, settlements and purchase writes independently.

| Owner | Counterexample and expected evidence |
| --- | --- |
| #44 R1–R6 | Race two redemptions of one code and two attempts to claim the third slot. Only one succeeds per race. Reject expired, exhausted and replayed credentials. Revoke between attempts and show zero further calls. Verify admin isolation, Keystore and backup exclusions on an identified device. |
| #44 R3/R5/R7 | Try a mislabeled or oversized image, excessive decoded pixels and a disconnect. Check memory cleanup and inspect sanitized logs, traces, backups and denied routes. Simulate expired records still present after TTL. Test early rejection and emergency shutdown independently of billing alerts. |
| #56 B1–B7 | Race two devices with 10,000 micro-USD left. Permit one reservation. Replay a transaction, interrupt before/after dispatch, restart, lose the response and replay after expiry. No duplicate dispatch or settlement. Keep uncertain costs reserved. Repeat across UTC midnight at month end. Reject missing prices, unbounded image tokens even below 5 MiB, and any bound above 10,000. |
| #56 B3/B8 | Complete invalid JSON then valid content permits two attempts. Truncation, refusal, timeout or cancellation permits no retry. Revoke or disconnect before retry. Check 30/60-second deadlines and late results. Verify the ADR worked examples, warning thresholds and reduced budget across devices. |
| #48 L1/L5/L6 | Inspect the exact preview, recipients, price and retry disclosure. Decline or change the image after consent. Expect no upload under that consent. Verify orientation, crop, metadata removal, unchanged original and temporary copy cleanup including restart. |
| #48 L3–L5/L7–L8 | Start in local-only mode with a paired device and pending scan. Expect zero service requests, including configuration and usage. Simulate a local alternative. Switch during a delayed response, reject a replacement, then accept one explicitly. Keep edits until acceptance and reopen one purchase with its selected evidence. After interruption, look up status only when allowed. Check German progress, cancellation and usage display. |
| #48 L2–L4 | Only after separate approval, record sanitized accuracy, corrections, timing, cost, restart and offline recovery on the specified Samsung with the PC off. A mock cannot pass live acceptance. |

[#41](https://github.com/Kamitoad/itemly/issues/41) is independent. Compare the same 10–20 approved local examples on a mid-range device (prefer Galaxy A52s) and, when available, a separate Pixel 11 target. Compare OCR plus rules, a compact vision model and, where supported, direct Nano and OCR plus Nano. Check actual model availability, download needs, offline operation, memory, latency, cancellations, accuracy and correction effort. Guard [ML Kit Prompt API requirements](https://developers.google.com/ml-kit/genai/prompt/android/get-started) without raising Itemly's Android minimum for the experiment. Record unavailable paths explicitly. No cloud fallback.

## Maintenance verification — October 8, 2026

### Starting state

- Local branch: `codex/android-local-prototype`, starting at `f67faf8`.
- Existing issue #23 changes were uncommitted: `src/App.tsx`, `src/styles.css`, `src/money-input.ts`, `tests/money-input.test.ts`, and `CHANGELOG.md`.
- GitHub issue #23 was open. The latest signed APK was built from merge commit `4337ed2` on October 7, before those local changes were committed. It does not contain this maintenance work or the local #23 fix.
- The initial maintenance pass ended before publication: no commit, push, issue closure, or APK build was performed during that pass.

### Checkpoints performed

1. Corrected the README's conflicting Android backup statement against `docs/ANDROID.md`: export and restoration are implemented; physical-device acceptance is pending; migration from webserver backups to Android is unsupported.
2. Added 17 rendered React interaction tests; `pnpm check` passed with 106 tests before component extraction.
3. Extracted the review UI and its closely related components. The same 106 tests passed afterward. `src/App.tsx` decreased from 1,005 to 722 lines; other screens and navigation remain there.
4. Added 20 adapter characterization cases (10 per adapter). All 48 tests in the two adapter suites passed before equivalent rules were consolidated. After consolidation, `pnpm check` passed with **126 tests in 15 files**, and `pnpm build` succeeded. Existing Zod/Rollup annotation warnings are non-blocking.

### Browser smoke check performed

The in-app browser initially timed out. The check was then completed in Opera against a local development server, with an isolated database under `.local/maintenance-smoke`, not the user's normal `data/` directory. Only synthetic receipts were created.

- Tested viewport overrides of 412 × 915 and 360 × 800. The review summary showed no horizontal document overflow (content width equalled client width, excluding the scrollbar).
- Corrected a position from `1,29` through `1,3` to `1,32` using keyboard deletion and sequential typing. The intermediate value and caret remained intact.
- Entered an invalid total of `1,302`; native browser validity prevented proceeding. Correcting it restored the balanced state.
- Created and saved a synthetic receipt, reopened it, added a second item, and saved the existing receipt with a total of `3,32`. The history contained one receipt with two positions, not a duplicate.
- Save-step navigation and submission were checked via keyboard. This is a targeted smoke check, not an exhaustive pointer/touch regression pass.
- Visually inspected the mobile review summary. An ignored local screenshot is available at `.local/maintenance-review-mobile.png`; the temporary viewport override was reset afterward.

### Still unverified

- A physical Samsung/Android device, its virtual keyboard and touch behavior.
- Android update installation, offline operation, image picking, or backup export/restore acceptance. Follow the separate [Android checklist](ANDROID.md#real-device-acceptance-checklist).
- Exhaustive visual regression across every screen, theme, viewport, and receipt data shape.
- APK distribution of this maintenance work. Publishing or merging the source does not build an installable update; run the separate durable-signed APK workflow when distribution is requested.

### Publication follow-up

The user subsequently confirmed that the development UI worked on their phone over Wi-Fi and requested publication and a merge. This is additional web-browser feedback, not acceptance of the native Android app, offline persistence, or backup/update behavior. The preserved #23 fix and maintenance work are being published together through a focused pull request, with automated CI and Android compilation checked before merging. The installable APK workflow remains a separate, explicit action.

## Unavailable original images — issue #32

October 11, 2026. Scope: preserve access to stored receipt data when an original image is unavailable; no database migration, backup format, Auto Backup setting, new database, cloud integration, export-status tracking, or archive change.

- Native regression cases cover missing files, denied reads, non-string and empty read results; history/detail access in trash and active state; unchanged SQLite rows after reads; retained attachment/checksum/extraction evidence through edits, trash, and restoration; normal image/image-less reads; and continued rejection of full backup creation. Invalid stored JSON, attachment/draft schemas, and database failures still reject the receipt read.
- Web repository tests cover image-independent data/evidence access and full-export rejection for missing or checksum-mismatched referenced images, including trash. Image-less and complete backups still export normally. This closes an existing directory-listing omission, without changing the web backup schema or restore format.
- Rendered React tests cover history/trash-to-detail, the explicit native warning, simulated web/native image error events, normal images/no-image receipts, editing, fresh display state after reopening, and propagation of receipt-load errors. These are jsdom interaction tests, not real browser image decoding or Android filesystem execution.

Initial implementation verification: `pnpm check` passed TypeScript checks and **143 tests in 15 files** (17 additional regressions); `pnpm build` succeeded with the existing non-blocking Zod/Rollup annotation warnings. `git diff --check` passed. No new manual browser inspection, physical-device run, or APK build was performed during that implementation pass.

Publication follow-up: the user reported positive development feedback and requested a merge and a durable-signed APK on October 11. Publication proceeds through a focused PR with CI/native compilation gates, followed by an explicitly dispatched signed build of the merged source. Build success is not installation, update-retention, or device acceptance. Issue #32 remains open for its physical Samsung checks; source publication alone must not close it.

Physical Samsung acceptance remains pending. On a disposable test installation, retain a saved receipt but remove only its private original image, then verify detail/review values, edit and reopen, trash/restore, app/phone restart, and a clearly failed full export with no success claim. Repeat with corrupted/undecodable bytes while retaining the original checksum, and a denied read where feasible. A display-only failure with intact, checksum-matching bytes does not itself make the backup incomplete. Confirm healthy and deliberately image-less receipts still work. Never damage the user's only real receipt/image copy for this test. No physical device was available for this implementation; no new APK or native compilation run is implied by the local checks.

## Save warning and manual price corrections — issue #24

The reported disabled primary save action is caused by receipt arithmetic or unresolved currency, rather than equality with the original AI price. The primary button now remains available and requests explicit draft-save acknowledgement when the receipt cannot be confirmed. The dialog preserves entered amounts and source evidence, and offers a return to review. The direct draft action remains available.

For the item-switch regression, start with an uncertain 1.49 unit price and lines of 1.49 and 2.50. Type `1,499` one character at a time. The warning and edit must survive attempts to collapse, switch, add or remove a row, continue or save. Correct the price, then verify the adjacent item, printed 3.99, original extraction and corrected field source. Also test intentional clearing, pasting an invalid line price and cancelling a saved edit. For disputed tax, discount or currency, opening and dismissing the warning must not write anything. Check that explicit acknowledgement saves only a draft.

Compare clearing an extracted unit price or line total in one step with repeated Backspace. Both should store a blank value with `user_entered` provenance for the corrected field. Existing `uncertain` and `not_visible` markers must survive clearing. Check both “Einkäufe” and “Zur Übersicht” from review and the save preview. Declining to discard a new receipt must keep the active form and input. Confirming discard returns to history without writing. Cancelling an existing edit still returns to the stored receipt.

Rendered regressions cover warning/cancellation with retained corrections, saving/reopening an unbalanced imported receipt, updating the same receipt as a draft without a duplicate, dialog cancellation/focus restoration, unresolved currency, missing printed totals, and failed-save retry with unchanged mutation identity. Existing balanced-correction coverage proves that a manual price differing from the import can still save as confirmed when its totals agree. Persistence/domain tests continue to enforce balanced confirmed saves and allow incomplete/discrepant drafts.

jsdom does not implement the native HTML dialog lifecycle. These tests simulate opening, closing and initial focus, not browser-native focus trapping, Escape handling or touch behavior. Real browser and physical Samsung acceptance must separately check the modal at mobile sizes, keyboard/Back behavior, cancel/back-to-review, draft save/reopen, and balanced confirmed saves. No APK distribution or device acceptance is implied by local source changes or automated checks.

Verification on October 12, 2026: `pnpm check` passed 150 tests in 15 files and `pnpm build` passed. A targeted Opera smoke check used the production web build at a loopback-only server and an isolated `.local/issue24-smoke` SQLite database. At a 360×800 viewport, the native dialog matched `:modal`, focused the return-to-review action initially, showed 1.29 CAD printed versus 1.32 CAD calculated, and had no horizontal overflow. Keyboard navigation and Escape dismissal restored the save action. Returning to review retained both values; explicit draft save, browser reload/reopen, and a subsequent warned update retained the same receipt ID and values. The screenshot `.local/issue24-save-warning.jpg` is ignored local test output. These checks do not exercise Android's virtual keyboard/Back, storage plugins, or device acceptance. No installable APK was requested for this work.
