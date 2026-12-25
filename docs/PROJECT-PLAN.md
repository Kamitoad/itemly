# Itemly project plan

**Decision, 2026-12-25** — Keep the codebase, Git history and existing evidence. Reorganize planning and acceptance first. Refactor a component when a specific user workflow or verified defect warrants it.

**Current focus** — Review the Android-first priorities, [issue map](GITHUB-PLAN.md) and [acceptance workflow](../WORKFLOW.md) with the owner. The next phase is AI integration architecture planning after that review. The first implementation candidate is [a simulated Android scan](https://github.com/Kamitoad/itemly/issues/42). No service, paid calls, release or APK distribution are authorized.

## 1. Set the product boundary

**Owner decisions, 2026-12-25.** Itemly is a personal Android tool for turning a photo of a receipt into an itemized purchase and understanding where money goes. The user should be able to complete the normal scan without switching apps, copying JSON or typing every item. Android is the primary platform. Maintain the existing web runtime without requiring feature parity. Leave future commercial use possible through replaceable interfaces. Keep the German mobile-first UI and data integrity rules in AGENTS.md.

**First acceptance target.** On a phone with the personal computer off, open Itemly, photograph a receipt, authorize analysis in the app, review the extracted items, save once and reopen the same purchase from local history after a restart. Network access is expected for remote analysis only. Compare every line with a known receipt, including quantities, prices, discounts and the printed total. A balanced total alone cannot establish that every line was read correctly. Measure missing, invented and corrected lines, calls, cost and time to save.

**First milestone scope.** Keep manual entry, pasted JSON, local review, saving and history available without an API key or network. Retain the web app as a separate runtime. Defer web expansion, local model benchmarking, accounts, pricing, store launch and automatic cloud backup. Verify manual recovery before relying on the phone as the only copy. [ADR 001](decisions/001-phone-local-android.md) still requires [device acceptance](ANDROID.md#real-device-acceptance-checklist).

### Scan policy for [#16](https://github.com/Kamitoad/itemly/issues/16)

1. Taking or choosing a photo is local. Before sending it, name the recipient, explain the possible second paid attempt and offer a local alternative. Use a clear German action such as “Mit OpenAI analysieren”. Never send automatically on capture or when connectivity returns.
2. The existing proposal is to configure the owner's OpenAI API key once on a private, authenticated backend. Provider and service design await review. Keep it out of the APK, WebView, backups, logs and source control. Reuse the extractor behind a narrow interface. The phone owns the receipt, image and save transaction. Do not expose the full web server or use its persistent upload route as a relay. Resolve hosting, authentication, retention and spending caps before enabling live calls.
3. Validate structured output against the receipt schema. Treat OCR as untrusted. For malformed or schema-invalid model output only, allow **one** automatic re-analysis of the same photo if disclosed, authorized and within both per-scan and monthly limits. Count both calls. Prevent duplicate submissions and cap attempts server-side per scan.
4. A valid draft with an uncertain price, missing field or arithmetic discrepancy goes to review. Preserve the printed data and show the difference. Never retry just to force a match. On cancellation, refusal, unreadable input, connection failure, credential error, exhausted budget or second invalid response, stop. Retain the photo for manual entry or a deliberate retake. Never replace user edits with a late response.
5. Offer a single explicit save after review. Confirm only balanced, complete receipts with reviewed currency. Allow an incomplete or discrepant draft. Retrying analysis or saving must never create another purchase.

Test with synthetic fixtures first. Cover zero calls without consent, one valid call, invalid then valid, two invalid results, a valid discrepancy, cancellation, blocked budget and double tap. Verify call counts and stored receipt counts separately. Use only explicitly approved images for a live trial.

### Spending questions after capture

- Suggest an editable category per item, for example “Karotten” → “Lebensmittel”. Treat “Gemüse” as an optional tag. Preserve the printed name and manual corrections. Leave uncertain classifications unassigned. Prefer suggestions from the existing scan or local rules without a separate paid request per line.
- Show spending per day, week, month and shopping trip, category totals and average amount per purchase. Allow drill-down to the original receipt. Keep currencies separate.
- Proposed counting rules: use purchase date, group missing dates separately, count each confirmed non-trashed purchase once, and exclude drafts and excluded lines. Review checkboxes do not affect sums. Tags filter the same lines without adding amounts again. Show unassigned items and reconcile receipt-level discounts, deposits, fees and taxes explicitly.
- Example test: two confirmed EUR purchases of 8.00 and 12.00 in a week give 20.00 total and 10.00 per purchase. A draft and a CAD receipt do not change these EUR figures. A 2.00 carrot line tagged “Gemüse” contributes 2.00 once to “Lebensmittel”.

## 2. Track the work

The [original audit](BACKLOG-REVIEW.md) covers 33 open issues and 233 numbered checks at [538b70e](https://github.com/Kamitoad/itemly/commit/538b70e94dc88b90685e495fbfd630021ec9f3ae). Seven additions ([#42](https://github.com/Kamitoad/itemly/issues/42)–[#48](https://github.com/Kamitoad/itemly/issues/48)) separate testable outcomes. The [issue map](GITHUB-PLAN.md) identifies their parents and dependencies. The [v0.2.0](https://github.com/Kamitoad/itemly/issues/8) and [v0.3.0](https://github.com/Kamitoad/itemly/issues/21) records retain their original scope. No issue was closed or reassigned to a release.

Use the [workflow](../WORKFLOW.md), [issue template](../.github/ISSUE_TEMPLATE/work-item.md) and [PR template](../.github/pull_request_template.md). The [#24 pilot review](BACKLOG-REVIEW.md#pilot-review-of-24-on-pr-38) distinguishes evidence on draft PR [#38](https://github.com/Kamitoad/itemly/pull/38) from missing device checks. Reuse evidence at each milestone. Prioritize data-loss risks and verify recovery before relying on a phone as the only copy.

## 3. Accept outcomes in order

| Goal | Exit evidence |
| --- | --- |
| M1 Android photo to purchase | [#42](https://github.com/Kamitoad/itemly/issues/42) proves the local workflow with a fake. [#44](https://github.com/Kamitoad/itemly/issues/44) covers scan access. [#48](https://github.com/Kamitoad/itemly/issues/48) demonstrates the first acceptance target on a physical phone with explicit approval. Include [#16](https://github.com/Kamitoad/itemly/issues/16) limits, [#24](https://github.com/Kamitoad/itemly/issues/24) corrections, offline fallback and the applicable restart and recovery checks from [#12](https://github.com/Kamitoad/itemly/issues/12), [#13](https://github.com/Kamitoad/itemly/issues/13) and [#32](https://github.com/Kamitoad/itemly/issues/32). |
| M2 Item classification | [#10](https://github.com/Kamitoad/itemly/issues/10) preserves existing category text and supports manual and bulk assignment. [#46](https://github.com/Kamitoad/itemly/issues/46) suggests categories and retains corrections. Evaluate tags separately with real shopping examples. |
| M3 Spending insights | [#15](https://github.com/Kamitoad/itemly/issues/15) verifies daily, weekly, monthly and per-purchase amounts, averages and drill-down against the [worked example](#spending-questions-after-capture). Agree on adjustment allocation before implementation. |
| M4 Price comparisons (idea) | Explore price history and store comparisons once equivalent items, units and currencies can be matched reliably. |
| Future option | Reassess distribution, privacy, support and pricing only if the owner decides to serve other users. |

## Handoff

1. **Joint review first.** Compare this planning branch with main and review [#16](https://github.com/Kamitoad/itemly/issues/16), [#42](https://github.com/Kamitoad/itemly/issues/42) and [#48](https://github.com/Kamitoad/itemly/issues/48). Confirm that simulated acceptance, live activation and release remain separate. Keep PR [#38](https://github.com/Kamitoad/itemly/pull/38) and the README in PR [#40](https://github.com/Kamitoad/itemly/pull/40) independent. No merge or product work is part of this phase.
2. **After review, plan the AI integration.** Resolve the provider, hosting, identity and revocation, retention, permitted inputs, per-scan and monthly limits with the owner. Keep the existing extraction, storage and persistence boundaries replaceable. Record decisions before enabling any live service.
3. **Then prepare the first build.** Start with [#42](https://github.com/Kamitoad/itemly/issues/42) and the S1–S7 fixtures in [#16](https://github.com/Kamitoad/itemly/issues/16). Coordinate [#24](https://github.com/Kamitoad/itemly/issues/24) and [#47](https://github.com/Kamitoad/itemly/issues/47). Identify a compatible build for the [device checks](ANDROID.md#real-device-acceptance-checklist) and use isolated, disposable data. The historical package at 538b70e excludes [#38](https://github.com/Kamitoad/itemly/pull/38). No new installation or recovery has been verified.

At each handoff refresh live issues, PRs and comments. Record decisions, evidence gaps and next owner here. Keep detailed test results in the relevant issue or PR.
