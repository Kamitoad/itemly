# ADR 002 — Private Android receipt analysis

**Owner decision · 2027-01-01 · [#55](https://github.com/Kamitoad/itemly/issues/55)**

The owner selected the design below. Implementation awaits review and approval. Remote analysis stays off. This record grants no permission to provision resources, issue credentials, deploy, spend money, transfer images, sign or distribute a build. A live trial needs separate explicit approval.

## Why this design

Itemly must work with the PC off. The [phone-local design](001-phone-local-android.md) keeps the original, review, history and save transaction on Android. [#42](https://github.com/Kamitoad/itemly/issues/42#issuecomment-8264411201) demonstrated attempt counts and save replay with a fake provider. [#47](https://github.com/Kamitoad/itemly/issues/47#issuecomment-8269496807) demonstrated correction, cancellation and late replies. Neither measured live prices, recognition quality or device performance.

A direct mobile API key would bypass server limits. The web server persists uploads and exposes unrelated receipt operations. A dedicated Node.js/TypeScript service reuses validation without those routes or a home PC. Cloud Run supports the existing runtime without managing a VM. Keep the provider replaceable and evaluate on-device extraction independently.

## 1. Consent and recipients (D1)

Taking a photo, selecting an image or reconnecting never submits it. Show the exact upload preview, recipients, international processing, retention summary, current model, attempt limit and maximum cost before each cloud scan. One explicit tap can authorize the one conditional retry in section 7. Bind consent to that image, device, scan, recipients, model and policy version. Reject changes and request fresh consent. Always offer a local path.

Example German UI copy for the selected configuration:

> Dein ausgewähltes Bonbild wird über den privaten Itemly-Dienst bei Google Cloud in Frankfurt an OpenAI (GPT-6 Luna) gesendet. Die Verarbeitung kann außerhalb Europas stattfinden. Itemly speichert dein Bild und das Ergebnis nur auf deinem Gerät. OpenAI kann Inhalte zur Missbrauchsüberwachung in der Regel bis zu 30 Tage aufbewahren, in Ausnahmefällen länger. Bei einer technisch ungültigen Antwort ist ein zweiter kostenpflichtiger Versuch möglich. Insgesamt höchstens 0,02 US-Dollar pro Scan.
>
> **Mit OpenAI analysieren** · **Manuell erfassen** · **Datenschutz und Kosten**

Only display this maximum after the bound is verified. Link the details in section 4. For personal use the owner accepts international processing after consent. Reassess before any public offering.

## 2. Provider and output (D1)

Start with [OpenAI GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), `gpt-6-luna`, standard tier, reasoning effort `none`. Configure the model on the server. Allow only reviewed endpoints, models and tariffs. No client-supplied host, automatic provider change, model escalation or redirects. Requalify pricing, capabilities and quality before a switch.

Send only the prepared image and fixed extraction instructions/schema, without tools or account history. Use structured output, validate the provider envelope and completion status first, then apply [#53 rules](../ARCHITECTURE.md#automatic-scan-outcomes-53) to untrusted content. Preserve printed amounts and uncertainty. A balanced sum alone cannot establish accuracy. Keep receipt content and raw errors out of operational logs.

## 3. Hosting and isolation (D2)

Use one dedicated Google Cloud project. Run the scan service in Frankfurt (`europe-west3`) with request-based billing, zero minimum instances and a service maximum of one. Use regional Firestore there for authorization, scan state and accounting. Keep the dedicated OpenAI project key in Secret Manager. Restrict runtime IAM to necessary reads and writes. No phone access to Firestore, secrets or cloud administration. No home-server database, persistent upload route, receipt CRUD, history, image retrieval, exports or backups.

Set a separate USD 1 monthly hosting alert. [Instance limits can be exceeded briefly](https://docs.cloud.google.com/run/docs/configuring/max-instances) and [alerts alone do not stop spending](https://docs.cloud.google.com/billing/docs/how-to/budgets). Limit request size, frequency and compute, reject unauthorized traffic early, monitor logs and egress, check available enforced caps and test an independent shutdown before deployment. Record any residual hosting exposure for owner approval.

## 4. Images and retention (D1)

1. On the phone, retain the original unchanged. Check readability and orientation. Allow optional cropping and perspective correction on a copy.
2. After choosing a method, prepare only what it needs. For cloud, decode and re-encode a single still JPEG (start at quality 90) or PNG, converting WebP/HEIC/HEIF locally. Strip EXIF, GPS and other unnecessary metadata. Limit the upload to 5 MiB of image bytes. Validate actual format, dimensions, pixel count and bounded decoding on both sides. Reject oversized or unsafe inputs. Set tested resolution, pixel and token ceilings **before enabling paid calls**. For local analysis, adapt resolution and OCR to the device. Manual entry needs no upload copy.

Visible loyalty IDs and payment details can remain in pixels. Let users decline or crop. Defer manual redaction and evaluate automatic masking separately.

| Boundary | Data and lifecycle |
| --- | --- |
| Phone | Original, purchase and source evidence stay local until permanent deletion. Trash is reversible. User-created backups have their own lifecycle. Release the temporary upload copy on success, failure or cancellation and clean abandoned temporary copies after restart. Preserve the original for recovery. |
| Cloud Run | Process image and response in memory only. Release buffers on every exit, including disconnects and failures. No image/object store, body tracing, response cache or service backups of receipt content. |
| Firestore | Keep authorized public keys until revocation. Invalidate immediately on revocation. Keep minimal pseudonymous scan records for 30 days and monthly aggregates for 12 months. Expire access at the deadline, then delete. [TTL deletion can lag](https://docs.cloud.google.com/firestore/native/docs/ttl). Reject expired requests even after cleanup. Never store receipt text or a reusable image fingerprint. |
| Platform logs | Minimize and restrict [automatic request logs](https://docs.cloud.google.com/run/docs/logging). Keep sensitive values out of URLs, headers copied into logs, traces and errors. Verify log locations, exclusions, [retention](https://docs.cloud.google.com/logging/quotas) and backup settings separately before use. |
| OpenAI | Disable response storage explicitly (`store: false` where applicable), file persistence and optional data sharing. [Provider controls](https://developers.openai.com/api/docs/guides/your-data) allow abuse monitoring generally up to 30 days with exceptions, including legal or safety holds. Cache state can persist up to 24 hours. Verify current terms and endpoint settings before use. No zero-retention or EU-only promise. |

## 5. Device access (D2)

One owner, up to three active devices sharing one budget. Each has independent local purchases. Keep enrollment administration separate from the public scan service. Require MFA on the administrative account. Only the administrator may issue a random single-use pairing code (optional QR), revoke devices, rotate secrets or raise the maximum. Codes expire after ten minutes and at most five failed attempts. Rate-limit issuance and redemption independently. Atomically consume a valid code and enforce the device count.

Pair a device-generated public key with proof of possession. Protect the private key in [Android Keystore](https://developer.android.com/privacy-and-security/keystore), outside WebView, logs and backups. Require fresh pairing after reinstall. Authenticate signed HTTPS requests with freshness and replay checks. Recheck authorization, revocation and the service switch before every provider attempt. Allow independent administrative shutdown and revocation without the lost phone. Revocation cannot erase local data or recall a dispatched request.

The phone can disable its cloud path, view usage and lower the shared effective budget within the administrative ceiling. Keep any biometric app lock optional and separate.

## 6. Costs and replay (D3)

Use integer micro-USD (1 USD = 1,000,000 units), rounding reservations up. Enforce one active cloud scan across all devices, at most two attempts, 10,000 units per attempt, 20,000 per scan and 1,000,000 per UTC calendar month. No carryover. Charge each reservation to its original period, including late settlement. On rollover recheck the new period before another attempt without resetting the scan limit. Keep unresolved charges against the original period.

[OpenAI pricing](https://developers.openai.com/api/docs/pricing) checked 2027-01-01, USD per million short-context standard tokens for Luna: input 0.10, output 0.50, cached input 0.01, cache writes 0.125 (30 minutes) or 0.25 (12 hours). These are planning rates. Version the tariff and bound all applicable image, prompt, schema, output, cache and surcharge costs. Never assume a cache hit. For illustration, 3,000 ordinary input and 2,000 output tokens cost 1,300 micro-USD before any extras. This is not a maximum.

**Fail closed.** The 5 MiB limit does not bound image tokens. No live call until a documented worst-case bound for the configured model and request fits the attempt ceiling. Block unknown, stale or changed pricing and unsupported inputs. Revisit the model or limits with the owner if the bound cannot be established. Use provider-side limits as additional protection. [Enforcement can lag](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform).

- Persist an opaque logical scan ID before dispatch, separate from the save mutation ID. Bind it to caller, a scan-scoped image commitment and expiring consent. No receipt data in status lookups. Reject mismatches, expired authorizations and replays. A deleted ledger row cannot make an old request fresh.
- Atomically reserve the full 10,000 units and claim the attempt under both caps before dispatch. Keep the external call **outside** the [retriable Firestore transaction](https://firebase.google.com/docs/firestore/manage-data/transactions). Disable implicit HTTP/SDK retries. Concurrent duplicates share the original status.
- Settle once from verified usage. Release unused capacity or a proven unsent reservation. On ambiguous dispatch, crash or missing usage, retain the full amount as uncertain. Reconcile by status after reconnect or restart without resending. Expire the execution lock independently of the charge. If the response is lost, keep manual recovery available. Never infer success or zero cost.

**Worked examples.** With USD 0.985 spent, reserve 0.010, leaving 0.005. An invalid first result costing 0.002 leaves 0.013. Reserve 0.010 again, leaving 0.003. A valid second result costing 0.003 leaves 0.010. If only 0.008 remains before retry, stop. At 0.990 spent, two devices competing for the last 0.010 can obtain only one reservation. A timeout with unknown usage leaves zero available.

Show period, remaining, reserved/uncertain and estimated spend, cloud scans, attempts, retries, average cost and 12 months of monthly totals. Warn at 75% and 90%. Block whenever the next reservation cannot fit. Show exhaustion at 100%. Keep local counts on-device and the per-scan cost hint optional. Record model, tariff, usage, estimate and sanitized outcome separately from purchases.

## 7. Failure and cancellation (D3)

Allow one additional attempt on the same prepared image and model only for **complete** malformed or schema-invalid model content, with prior consent and a fresh budget check. No retry for truncation, output or context limits, refusal, unreadable input, broken service envelopes, transport, credentials, cancellation, denial or timeout. Send reviewable discrepancies, unknown currency and missing optional fields straight to review.

Show progress immediately, “Dein Bon wird analysiert …” at 5 seconds and “Die Analyse dauert etwas länger.” at 15 seconds. Allow cancellation at any time. Bound each provider attempt to 30 seconds within a 60-second overall deadline including upload and processing. Reserve time for settlement and cleanup. [Closing a connection does not terminate processing](https://docs.cloud.google.com/run/docs/configuring/request-timeout). Require current client participation before dispatching a retry, using the same scan identity. After cancellation invalidate the active operation, stop undispatched work and ignore late results. Already dispatched work can still cost money. Never silently restart after reconnect. A deliberate new cloud scan requires fresh consent. Defer a service-wide cooldown.

## 8. Switching and recovery (D4)

Start the app without any cloud dependency. Keep a per-device preference for cloud, on-device, ask each time or manual entry, with a one-scan override. A separate local-only switch takes precedence. It blocks cloud configuration, usage refresh, suggestions and dispatch, even on launch. No cloud account, pairing, network or budget prerequisite for local work. Describe the guarantee as local processing of receipt content. [ML Kit may send technical metrics](https://developers.google.com/ml-kit/terms).

Offer an alternative after failure only when allowed. Never switch automatically. Bind pending operations to the selected image and method. Switching cancels old work and preserves edits. Before first save, hold a new result separately until explicit acceptance. Keep the old draft on decline or failure. Save once with the chosen evidence, method, model, analysis time and available attempt/cost metadata. Defer reanalysis of saved purchases until source versioning is designed. Defer merging individual fields across results.

## Delivery and rollback (D4)

Review against [the acceptance matrix](../TESTING.md#phase-c-acceptance) and [the dependency map](../GITHUB-PLAN.md#m1-dependencies). After acceptance, sequence [#44](https://github.com/Kamitoad/itemly/issues/44), [#56](https://github.com/Kamitoad/itemly/issues/56) and [#48](https://github.com/Kamitoad/itemly/issues/48) with a fake provider first. [#41](https://github.com/Kamitoad/itemly/issues/41) independently evaluates local feasibility. No local model is selected. Unsupported devices keep manual and JSON entry.

If a gate fails, disable remote dispatch, preserve accounting for pending charges and keep local review, save, history and recovery available. Do not expose the web server as a fallback. Device accuracy, latency, cost bounds, cloud controls and restart behavior remain unverified.
