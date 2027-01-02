# GitHub work map

**2026-12-26 · Phase plan.** Use the [project plan](PROJECT-PLAN.md) for product decisions and the [issue tracker](https://github.com/Kamitoad/itemly/issues) for current scope, status, blockers and evidence. The [backlog review](BACKLOG-REVIEW.md) preserves the original 233 checks. New acceptance criteria live in their issues.

## Find work by outcome

| Goal | Work and evidence |
| --- | --- |
| [M1 · Android scan](https://github.com/Kamitoad/itemly/labels/goal%3A%20android-scan) | Stabilize receipt data, prove the workflow offline, then connect the private service. See [M1 dependencies](#m1-dependencies). |
| M1 · Review and safe storage | [#24](https://github.com/Kamitoad/itemly/issues/24) and draft PR [#38](https://github.com/Kamitoad/itemly/pull/38) cover price corrections. [#43](https://github.com/Kamitoad/itemly/issues/43) covers adjustments, [#47](https://github.com/Kamitoad/itemly/issues/47) verifies the review journey and [#31](https://github.com/Kamitoad/itemly/issues/31) covers Back. Share one disposable-device run across [#12](https://github.com/Kamitoad/itemly/issues/12), [#13](https://github.com/Kamitoad/itemly/issues/13) and [#32](https://github.com/Kamitoad/itemly/issues/32). Record the result against each issue. |
| [M2 · Categories](https://github.com/Kamitoad/itemly/labels/goal%3A%20categories) | [#10](https://github.com/Kamitoad/itemly/issues/10) owns the managed vocabulary, migration, unassigned queue and bulk assignment. [#46](https://github.com/Kamitoad/itemly/issues/46) adds editable suggestions after [#10](https://github.com/Kamitoad/itemly/issues/10). |
| [M3 · Insights](https://github.com/Kamitoad/itemly/labels/goal%3A%20insights) | [#15](https://github.com/Kamitoad/itemly/issues/15) depends on [#10](https://github.com/Kamitoad/itemly/issues/10). Manual categories suffice to test the reporting rules. Automatic suggestions can be evaluated separately. |

## M1 dependencies

The [three phases](PROJECT-PLAN.md#3-deliver-m1-in-three-phases) sequence M1 without replacing version milestones. [#16](https://github.com/Kamitoad/itemly/issues/16) owns the policy, original seven requirements and S1–S8. Its children are [#53](https://github.com/Kamitoad/itemly/issues/53), [#54](https://github.com/Kamitoad/itemly/issues/54), [#42](https://github.com/Kamitoad/itemly/issues/42), [#55](https://github.com/Kamitoad/itemly/issues/55), [#44](https://github.com/Kamitoad/itemly/issues/44), [#56](https://github.com/Kamitoad/itemly/issues/56) and [#48](https://github.com/Kamitoad/itemly/issues/48). Keep the independent fixes [#50](https://github.com/Kamitoad/itemly/issues/50)–[#52](https://github.com/Kamitoad/itemly/issues/52) visible under the Android scan goal.

| Phase | Work | Required before acceptance |
| --- | --- | --- |
| A | [#50](https://github.com/Kamitoad/itemly/issues/50) late responses, [#51](https://github.com/Kamitoad/itemly/issues/51) quantities, [#52](https://github.com/Kamitoad/itemly/issues/52) tax and discounts | Independent fixes. Start with the wrong-receipt risk in [#50](https://github.com/Kamitoad/itemly/issues/50). |
| A | [#53](https://github.com/Kamitoad/itemly/issues/53) automatic result validation | [#51](https://github.com/Kamitoad/itemly/issues/51) and [#52](https://github.com/Kamitoad/itemly/issues/52) supply verified normalization and reconciliation cases. |
| B | [#54](https://github.com/Kamitoad/itemly/issues/54) scan coordination | [#50](https://github.com/Kamitoad/itemly/issues/50) and [#53](https://github.com/Kamitoad/itemly/issues/53) protect active edits and define accepted outcomes. |
| B | [#42](https://github.com/Kamitoad/itemly/issues/42) deterministic scan | [#54](https://github.com/Kamitoad/itemly/issues/54) supplies the replaceable client and lifecycle. |
| C | [#55](https://github.com/Kamitoad/itemly/issues/55) operating decision | Review the owner's [ADR 002](decisions/002-private-android-analysis.md) against #42 and #47 evidence. Separate design acceptance from authorization to operate. |
| C | [#44](https://github.com/Kamitoad/itemly/issues/44) restricted service and [#56](https://github.com/Kamitoad/itemly/issues/56) budget enforcement | Both require [#55](https://github.com/Kamitoad/itemly/issues/55). Verify each with a fake provider. |
| C | [#48](https://github.com/Kamitoad/itemly/issues/48) Android integration and trial | [#42](https://github.com/Kamitoad/itemly/issues/42), [#44](https://github.com/Kamitoad/itemly/issues/44) and [#56](https://github.com/Kamitoad/itemly/issues/56) plus explicit approval before a paid call or transfer of a real image. |

[#41](https://github.com/Kamitoad/itemly/issues/41) evaluates on-device options independently. Use a simulated local alternative in #48. Keep real model integration subject to a separate decision.

The table lists whole-issue blockers. For a partial dependency, link the specific evidence instead. [#24](https://github.com/Kamitoad/itemly/issues/24) supplies the draft path, [#31](https://github.com/Kamitoad/itemly/issues/31) covers Back, [#43](https://github.com/Kamitoad/itemly/issues/43) covers adjustment editing and [#47](https://github.com/Kamitoad/itemly/issues/47) verifies interactions. [#13](https://github.com/Kamitoad/itemly/issues/13) supplies local save and reopen checks without waiting for [#45](https://github.com/Kamitoad/itemly/issues/45). Keep [#16](https://github.com/Kamitoad/itemly/issues/16) open through its children's acceptance. Never make the parent a blocker for its own children.

## Where split requirements live

| Existing issue | Retained scope and linked work |
| --- | --- |
| [#1](https://github.com/Kamitoad/itemly/issues/1) | Import, manual addition, editing, cancellation, audit and persistence remain here. [#43](https://github.com/Kamitoad/itemly/issues/43) owns deposit and fee editing. [#47](https://github.com/Kamitoad/itemly/issues/47) supplies interaction evidence. |
| [#11](https://github.com/Kamitoad/itemly/issues/11) | Keep home-server access controls independent of [#44](https://github.com/Kamitoad/itemly/issues/44). The latter belongs to [#16](https://github.com/Kamitoad/itemly/issues/16) and must not expose receipt history or backups. |
| [#13](https://github.com/Kamitoad/itemly/issues/13) | Retain local recovery and all six safe Samsung backup checks. Final acceptance requires [#12](https://github.com/Kamitoad/itemly/issues/12) and validated web conversion in [#45](https://github.com/Kamitoad/itemly/issues/45). The M1 scan can proceed without conversion. [#5](https://github.com/Kamitoad/itemly/issues/5) remains web restore. |
| [#27](https://github.com/Kamitoad/itemly/issues/27) | Keep shared infrastructure and evidence quality here. Use [#47](https://github.com/Kamitoad/itemly/issues/47) for import and correction tests, [#2](https://github.com/Kamitoad/itemly/issues/2) for trash interaction and [#6](https://github.com/Kamitoad/itemly/issues/6) for server outages. Reuse those issues to avoid duplicate tickets. |

A goal label follows the relevant child when a broader ticket spans several workflows. [#1](https://github.com/Kamitoad/itemly/issues/1), [#11](https://github.com/Kamitoad/itemly/issues/11) and [#27](https://github.com/Kamitoad/itemly/issues/27) retain their original acceptance obligations. [#45](https://github.com/Kamitoad/itemly/issues/45) has no product goal or promised release date. [#2](https://github.com/Kamitoad/itemly/issues/2) and [#26](https://github.com/Kamitoad/itemly/issues/26) remain independent maintenance options. Review the PWA statement in PR [#40](https://github.com/Kamitoad/itemly/pull/40) against [#6](https://github.com/Kamitoad/itemly/issues/6) before accepting it.

## Release records and deferred work

Keep [#8](https://github.com/Kamitoad/itemly/issues/8) and [#21](https://github.com/Kamitoad/itemly/issues/21) as version indexes. Their milestones, checklists and prior evidence remain intact. Goal labels sequence personal use independently of release assignments and issue priority. For example, [#16](https://github.com/Kamitoad/itemly/issues/16) now has high priority while home-server restore keeps its existing release priority outside M1.

The [18 deferred issues](BACKLOG-REVIEW.md#defer-until-the-related-need-arises-18) retain their requirements. [#18](https://github.com/Kamitoad/itemly/issues/18) depends on [#12](https://github.com/Kamitoad/itemly/issues/12) and [#17](https://github.com/Kamitoad/itemly/issues/17). Where only part of an issue is needed, use the specific evidence named in the issue body, such as manual recovery for future backup work. Keep local model comparisons in [#41](https://github.com/Kamitoad/itemly/issues/41) and optional cloud transfer in [#14](https://github.com/Kamitoad/itemly/issues/14). Price comparison remains an idea.

## Review handoff

Follow the [handoff](PROJECT-PLAN.md#handoff) and [workflow](../WORKFLOW.md). Check live issue bodies, comments and links before starting a task. After an approved merge, link the plan on the default branch from both version indexes.
