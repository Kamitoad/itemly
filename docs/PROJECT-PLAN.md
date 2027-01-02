# Itemly project plan

**Decision, 2026-12-25** — Keep the codebase, Git history and existing evidence. Reorganize planning and acceptance first. Refactor a component when a specific user workflow or verified defect warrants it.

**Current focus** — [Phase C](#phase-c--connect-and-verify-the-private-service) begins with the [isolated service simulation](ANALYSIS-SERVICE.md) under #44. Remote analysis remains disabled. See the [handoff](#handoff) for outstanding checks.

## 1. Set the product boundary

**Owner decisions, 2026-12-25.** Itemly is a personal Android tool for turning a photo of a receipt into an itemized purchase and understanding where money goes. The user should be able to complete the normal scan without switching apps, copying JSON or typing every item. Android is the primary platform. Maintain the existing web runtime without requiring feature parity. Leave future commercial use possible through replaceable interfaces. Keep the German mobile-first UI and data integrity rules in AGENTS.md.

**First acceptance target.** On a phone with the personal computer off, open Itemly, photograph a receipt, authorize analysis in the app, review the extracted items, save once and reopen the same purchase from local history after a restart. Network access is expected for remote analysis only. Compare every line with a known receipt, including quantities, prices, discounts and the printed total. A balanced total alone cannot establish that every line was read correctly. Measure missing, invented and corrected lines, calls, cost and time to save.

**First milestone scope.** Keep manual entry, pasted JSON, local review, saving and history available without an API key or network. Retain the web app as a separate runtime. Defer web expansion, local model benchmarking, accounts, pricing, store launch and automatic cloud backup. Verify manual recovery before relying on the phone as the only copy. [ADR 001](decisions/001-phone-local-android.md) still requires [device acceptance](ANDROID.md#real-device-acceptance-checklist).

### Scan policy for [#16](https://github.com/Kamitoad/itemly/issues/16)

1. Taking or choosing a photo is local. Before sending it, name the recipient, explain the possible second paid attempt and offer a local alternative. Use a clear German action such as “Mit OpenAI analysieren”. Never send automatically on capture or when connectivity returns.
2. [ADR 002](decisions/002-private-android-analysis.md) selects a dedicated Cloud Run service with device authorization and a server-only OpenAI key. Keep credentials out of the APK, WebView, backups, logs and source control. The phone owns the original, receipt and save transaction. Never expose the web server or use its persistent upload route as a relay. Local-only mode blocks cloud setup and dispatch.
3. Treat OCR as untrusted. Only complete malformed or schema-invalid model content may trigger **one** additional attempt on the same prepared image. Recheck participation, authorization, deadline and both budgets. Never retry truncated output. Count every attempt and prevent duplicate dispatch server-side.
4. A valid draft with an uncertain price, missing field or arithmetic discrepancy goes to review. Preserve the printed data and show the difference. Never retry just to force a match. On cancellation, refusal, unreadable input, connection failure, credential error, exhausted budget or second invalid response, stop. Retain the photo for manual entry or a deliberate retake. Never replace user edits with a late response.
5. Offer a single explicit save after review. Confirm only balanced, complete receipts with reviewed currency. Allow an incomplete or discrepant draft. Retrying analysis or saving must never create another purchase.

Test with synthetic fixtures first. Cover zero calls without consent, one valid call, invalid then valid, two invalid results, a valid discrepancy, cancellation, blocked budget and double tap. Verify call counts and stored receipt counts separately. Use only explicitly approved images for a live trial.

### Spending questions after capture

- Suggest an editable category per item, for example “Karotten” → “Lebensmittel”. Treat “Gemüse” as an optional tag. Preserve the printed name and manual corrections. Leave uncertain classifications unassigned. Prefer suggestions from the existing scan or local rules without a separate paid request per line.
- Show spending per day, week, month and shopping trip, category totals and average amount per purchase. Allow drill-down to the original receipt. Keep currencies separate.
- Proposed counting rules: use purchase date, group missing dates separately, count each confirmed non-trashed purchase once, and exclude drafts and excluded lines. Review checkboxes do not affect sums. Tags filter the same lines without adding amounts again. Show unassigned items and reconcile receipt-level discounts, deposits, fees and taxes explicitly.
- Example test: two confirmed EUR purchases of 8.00 and 12.00 in a week give 20.00 total and 10.00 per purchase. A draft and a CAD receipt do not change these EUR figures. A 2.00 carrot line tagged “Gemüse” contributes 2.00 once to “Lebensmittel”.

## 2. Track the work

The [original audit](BACKLOG-REVIEW.md) covers 33 open issues and 233 numbered checks at [538b70e](https://github.com/Kamitoad/itemly/commit/538b70e94dc88b90685e495fbfd630021ec9f3ae). The initial split added #42–#48. The architecture review added #50–#56. The [issue map](GITHUB-PLAN.md) links their scope and dependencies. The [v0.2.0](https://github.com/Kamitoad/itemly/issues/8) and [v0.3.0](https://github.com/Kamitoad/itemly/issues/21) records retain their original scope. No issue was closed or reassigned to a release.

Use the [workflow](../WORKFLOW.md), [issue template](../.github/ISSUE_TEMPLATE/work-item.md) and [PR template](../.github/pull_request_template.md). The [#24 pilot review](BACKLOG-REVIEW.md#pilot-review-of-24-on-pr-38) distinguishes earlier evidence on PR [#38](https://github.com/Kamitoad/itemly/pull/38) from missing device checks. Reuse evidence at each milestone. Prioritize data-loss risks and verify recovery before relying on a phone as the only copy.

## 3. Deliver M1 in three phases

**Decision, 2026-12-26.** The roadmap review and initial architecture analysis are complete. A–C are the order of work inside M1. They carry no release dates. Keep React, Capacitor, the shared receipt rules, the review UI, Android SQLite and private image storage. Isolate scan coordination only. Reuse the extractor independently of the web application's persistent upload and backup routes.

### Phase A — Stabilize capture and receipt data

1. **Protect the active receipt first.** In [#50](https://github.com/Kamitoad/itemly/issues/50), reproduce the delayed result from A arriving while editing B. In a rendered test with mocked storage, the next explicit draft save targeted B with A's data. Reject stale success and failure across navigation, cancellation and image changes. Coordinate Back behavior with [#31](https://github.com/Kamitoad/itemly/issues/31).
2. **Preserve meaning.** [#51](https://github.com/Kamitoad/itemly/issues/51) covers ambiguous quantities such as `2 x 0.5` becoming `20.5`. [#52](https://github.com/Kamitoad/itemly/issues/52) defines and tests included versus additional tax, discounts and adjustments. For EUR 3.99 of goods, EUR 0.19 of included tax leaves EUR 3.99 payable. Additional tax gives EUR 4.18. Preserve originals, flag ambiguity and check existing receipts and backups. Keep adjustment editing in [#43](https://github.com/Kamitoad/itemly/issues/43).
3. **Classify automatic results.** [#53](https://github.com/Kamitoad/itemly/issues/53) is complete. Reuse the [automatic scan outcomes](ARCHITECTURE.md#automatic-scan-outcomes-53) in Phase B. Keep the clipboard path independent.
4. **Review corrections and draft saves.** [PR #38](https://github.com/Kamitoad/itemly/pull/38) passed the [#24 web checks](https://github.com/Kamitoad/itemly/issues/24). Invalid amounts stay editable. Valid discrepancies require an explicit draft choice. Balanced corrections preserve the original extraction.

**Exit.** The wrong-receipt regression passes, the import fixtures preserve evidence and the validation outcomes match [#16](https://github.com/Kamitoad/itemly/issues/16). Demonstrate the correction and draft path on an identified revision. Carry outstanding physical checks on [#24](https://github.com/Kamitoad/itemly/issues/24) and [#31](https://github.com/Kamitoad/itemly/issues/31) into device verification.

### Phase B — Prove the workflow offline

- [#54](https://github.com/Kamitoad/itemly/issues/54) isolates capture-to-review state behind a replaceable analysis client. Require a known destination and disclosure before analysis. Keep scan identity distinct from save mutation identity. Reuse the locally prepared image, shared normalization and existing review and storage adapters.
- [#42](https://github.com/Kamitoad/itemly/issues/42) runs a deterministic synthetic photo through that boundary. Exercise [#16](https://github.com/Kamitoad/itemly/issues/16) S1–S7 including cancellation, denial, repeat taps, late results and bounded retry. Keep simulations out of production. [#47](https://github.com/Kamitoad/itemly/issues/47) covers interaction evidence. Use the native adapter from [#13](https://github.com/Kamitoad/itemly/issues/13) to verify storage and reopen.

**Exit criteria met offline.** The simulation made no external uploads or paid calls. Repeated approval produced one scan. Replaying the save kept one purchase for EUR 1.49 + EUR 2.50 against a printed EUR 3.99. A printed EUR 4.00 retained the one-cent discrepancy after one attempt. Manual and JSON fallback, same-ID reopen, exact quantities, image and original extraction passed. Web conversion in [#45](https://github.com/Kamitoad/itemly/issues/45) and hosting decisions are outside this phase.

### Phase C — Connect and verify the private service

1. [#55](https://github.com/Kamitoad/itemly/issues/55) records the owner's design decision in [ADR 002](decisions/002-private-android-analysis.md). Review D1–D4 against [the Phase C checks](TESTING.md#phase-c-acceptance). The decision grants no operational or spending permission.
2. After approval, [#44](https://github.com/Kamitoad/itemly/issues/44) isolates authenticated analysis from history, exports and backups. [#56](https://github.com/Kamitoad/itemly/issues/56) enforces the attempt policy and reserves budget before each provider call. Verify denial, concurrent requests, restart, unknown costs and sanitized records against [#16](https://github.com/Kamitoad/itemly/issues/16) S1–S8 using a fake provider first.
3. [#48](https://github.com/Kamitoad/itemly/issues/48) connects the Android client to the service. Verify the integration with synthetic inputs before separately authorizing any live trial. Use the [device checklist](ANDROID.md#real-device-acceptance-checklist) and share offline, restart, update and recovery evidence across [#12](https://github.com/Kamitoad/itemly/issues/12), [#13](https://github.com/Kamitoad/itemly/issues/13) and [#32](https://github.com/Kamitoad/itemly/issues/32).

**Exit.** Meet the first acceptance target on an identified Samsung build with the PC off. Record line accuracy, corrections, costs, attempts, time to save and local recovery. A simulated run cannot establish live accuracy or device acceptance.

## 4. Accept outcomes in order

| Goal | Exit evidence |
| --- | --- |
| M1 Android photo to purchase | Complete [phases A–C](#3-deliver-m1-in-three-phases), including corrections, offline fallback, bounded costs and physical restart and recovery checks. |
| M2 Item classification | [#10](https://github.com/Kamitoad/itemly/issues/10) preserves existing category text and supports manual and bulk assignment. [#46](https://github.com/Kamitoad/itemly/issues/46) suggests categories and retains corrections. Evaluate tags separately with real shopping examples. |
| M3 Spending insights | [#15](https://github.com/Kamitoad/itemly/issues/15) verifies daily, weekly, monthly and per-purchase amounts, averages and drill-down against the [worked example](#spending-questions-after-capture). Agree on adjustment allocation before implementation. |
| M4 Price comparisons (idea) | Explore price history and store comparisons once equivalent items, units and currencies can be matched reliably. |
| Future option | Reassess distribution, privacy, support and pricing only if the owner decides to serve other users. |

## Handoff

- **Phase A progress.** [PR #49](https://github.com/Kamitoad/itemly/pull/49) establishes the workflow. [PR #57](https://github.com/Kamitoad/itemly/pull/57) implements [#50](https://github.com/Kamitoad/itemly/issues/50) at [9fa9c0d](https://github.com/Kamitoad/itemly/commit/9fa9c0d691fe198d7bf995f59f8d57ddf07417c6). Reuse its rendered regressions and browser evidence. Track physical Android Back in [#31](https://github.com/Kamitoad/itemly/issues/31) and picker checks in the [device checklist](ANDROID.md#real-device-acceptance-checklist).
- **Receipt evidence.** [PR #58](https://github.com/Kamitoad/itemly/pull/58) completed [#51](https://github.com/Kamitoad/itemly/issues/51). The warning summary limit is separate in [#60](https://github.com/Kamitoad/itemly/issues/60).
- **Arithmetic.** [PR #61](https://github.com/Kamitoad/itemly/pull/61) completed [#52](https://github.com/Kamitoad/itemly/issues/52). Keep the [amount rules](ARCHITECTURE.md#reconcile-printed-amounts-52) and exact-quantity fixtures in the automatic import checks.
- **Automatic validation.** [PR #62](https://github.com/Kamitoad/itemly/pull/62) merged at [70629b8](https://github.com/Kamitoad/itemly/commit/70629b846514f435a76b673ea2ed6a980d3d5aeb). [#53 passed V1–V4](https://github.com/Kamitoad/itemly/issues/53#issuecomment-8174424437) with synthetic data. Android capture remains manual. Extreme-value arithmetic stays in [#63](https://github.com/Kamitoad/itemly/issues/63).
- **Correction review.** [PR #38](https://github.com/Kamitoad/itemly/pull/38) merged at [43e6e86](https://github.com/Kamitoad/itemly/commit/43e6e86c46438a4a525c8394f726176cc8a5bb0d). For [#24](https://github.com/Kamitoad/itemly/issues/24), #42 checked draft and corrected confirmation in separate runs. #47 reopened the saved draft and confirmed the same ID at revision 2. Keep #24 open for Samsung touch, keyboard, Back and restart checks. Monitor the [one-off UI test timeout](https://github.com/Kamitoad/itemly/issues/27#issuecomment-8234533415) in #27.
- **Phase B complete.** [#54 passed F1–F5](https://github.com/Kamitoad/itemly/issues/54#issuecomment-8240486208) in [PR #66](https://github.com/Kamitoad/itemly/pull/66). [#42 passed A1–A6](https://github.com/Kamitoad/itemly/issues/42#issuecomment-8264411201) in [PR #68](https://github.com/Kamitoad/itemly/pull/68). [#47 passed T1–T5](https://github.com/Kamitoad/itemly/issues/47#issuecomment-8269496807) in [PR #69](https://github.com/Kamitoad/itemly/pull/69) at [21da673](https://github.com/Kamitoad/itemly/commit/21da673792ceb7bdd6fd403b3a4776d5fa8f00c8). The [review checks](TESTING.md#receipt-review-interactions-47) covered Edge and the native adapter with simulated plugins. Physical Samsung acceptance remains open. Use #67 for pre-existing in-memory cleanup after discard.
- **Phase C handoff.** [#55 passed D1–D4](https://github.com/Kamitoad/itemly/issues/55#issuecomment-8299140392) in [PR #71](https://github.com/Kamitoad/itemly/pull/71). Review #44 with the owner. Track independent access review, physical Keystore, PC-off and infrastructure checks separately. Keep durable enforcement in #56 and Android integration in #48. Require separate authorization for live use. [#41](https://github.com/Kamitoad/itemly/issues/41) can evaluate local feasibility independently when devices are available. It does not block M1–M3 or authorize local model integration.
- **Separate work.** [README PR #40](https://github.com/Kamitoad/itemly/pull/40) remains independent. The historical package at 538b70e excludes #38. No new installation or recovery has been verified.

At each handoff refresh live issues, PRs and comments. Record decisions, evidence gaps and next owner here. Keep detailed test results in the relevant issue or PR.
