# Restricted analysis service · #44

This is the single-process, synthetic verification stage of [ADR 002](decisions/002-private-android-analysis.md). Run `pnpm exec vitest run tests/analysis-service.test.ts tests/offline-scan.test.tsx` with Node 24 and the locked dependencies. No web server, phone, environment file, credentials or Cloud project is needed. The tests start independent HTTP listeners on ephemeral IPv4 loopback ports and destroy them after each case. Never expose this harness through a proxy, use real receipts or attach a paid provider.

## Trust boundaries

- The test operator supplies a simulated identity verifier to `accessControl`. Only the owner with an MFA event less than five minutes old may use the separate admin object. No session, identity or MFA claims are read from scan requests. Replace this test verifier with a trusted, independently authenticated administrator before deployment.
- A service starts disabled with no enrolled devices. Enabling, revoking and issuing invitations are out-of-band operations. One outstanding invitation replaces the previous one. The administrator communicates its random ID and secret privately. After ten minutes, five failed proofs for that ID, successful redemption or shutdown, the invitation is unusable. At most three devices may pair. Issue at most three codes and allow twelve redemption checks per minute.
- The HTTP adapter only receives service capabilities. It has no admin, filesystem storage, receipt database, browser assets, export, configuration, billing administration or secret endpoints. No application request logs, traces, response cache or backups. Do not import the service into the web process. The image decoder disables native operation caching process-wide.
- The native helper generates a P-256 signing key inside Android Keystore. Only the public key and signatures can leave it. There is no WebView bridge or automatic registration. Loss requires revocation of the old enrollment and a new invitation. Device possession does not establish hardware attestation. #48 owns the signed phone transport and consent UI.

## Local protocol

Every request is a POST with a fixed Content-Length, no compression and an exact path without query parameters. Sign UTF-8 bytes with SHA256withECDSA. Use DER signatures and unpadded base64url for binary values. The service has no production audience. Loopback HTTP is for synthetic fixtures only. External operation requires a new audience, authenticated HTTPS and explicit release of the service.

1. `/v1/pair` takes an octet stream containing `invitationId.secret.publicKey` (SPKI DER). Sign the domain-separated digest in `enrollmentMessage` with the corresponding private key. Return a random device handle. The handle alone grants no access.
2. `/v1/scan` accepts a prepared JPEG or PNG. Sign the exact ordered fields in `scanMessage` including device, random 24-byte logical scan ID, UTC epoch milliseconds, approved attempt count (1 or 2), media type and SHA-256 body digest. See `request` in the test for header names. Missing or changed data fails closed. The fake clock is shared. Proofs have a one-minute validity window and cannot be future-dated.
3. Recheck device access after decoding and between attempts. A duplicate or competing request gets 409 without replaying a receipt. A completed review response is for the signed caller only. Errors have a fixed body. Disconnect ends participation. A dispatched attempt can still consume its simulated allowance.

## Evidence and limits

For prepared JPEGs the service accepts a single baseline or progressive Huffman frame, optionally preceded by a thumbnail-free JFIF header. It checks segment boundaries and requires the image to end exactly at the first end-of-image marker. Extra application data, comments and concatenated images are rejected before dispatch. The decoder still checks the pixels. The provider receives the same signed bytes without re-encoding.

| Check | Repeatable observation | Further evidence required |
| --- | --- | --- |
| R1–R2 | Invalid proof, disabled access and unauthorized routes leave both counters empty. Signed scans run through #53 with a fake provider, one active scan and at most one authorized retry. | #56 must implement durable identity binding, status, cost and crash recovery. |
| R3 | Observe wiped request buffers, no-store responses and sanitized counters on success, thrown provider errors and lost connections. The simulator owns no upload directory. | Managed runtimes and native libraries can make temporary copies. Buffer wiping does not prove physical erasure. Verify platform logs, crash reporting, retention and backups before live use. |
| R4–R5 | Disable between attempts. Repeat the independent #42 manual and JSON fallback paths against the native adapter. Run the isolated suite on a hosted runner without the home server. | Record independent human access review and a PC-off run on an identified target. A hosted test alone cannot establish installed-device behavior. |
| R6 | Race enrollments, replay an invite, exhaust failures, replace a signing key, revoke between attempts and check admin denial. | Test real MFA, credential expiry, backup exclusion and reinstall on a disposable Android target. |
| R7 | Check 5 MiB, 8 million pixels, 8192 pixels per edge, actual decoding and metadata rejection. Test the 60 requests/minute global limit, 8 connection ceiling, emergency stop and UTC retention. | Requalify limits for legibility and token costs. Verify deployed permissions and residual costs separately. |

The simulator charges the full 10,000 micro-USD **synthetically** per attempt. A 30-day scan entry contains only the opaque scan ID, expiry, attempt count and outcome. Sweep expired entries during operations and once per minute. Retain the current and preceding eleven UTC monthly totals independently. Restart discards all state and returns to disabled. This cannot enforce a real budget across restarts or instances. Never enable paid dispatch before #56, including B9, and separate owner approval.

## Device and cloud checks before operation

On a disposable test device with a separate app installation and synthetic data, run the instrumented test class `com.kamitoad.itemly.ScanDeviceKeyTest` in Android Studio. Check signature verification through a second handle and refusal after deletion of the test alias. Then verify clean-install pairing, denial of the previous handle after key loss, and absence of keys from WebView, logs, exports and backup. Never uninstall a user's only copy. PR validation compiles the class without running it.

After explicit infrastructure approval, record effective permissions with positive and negative checks:

| Principal | Allow | Deny and verify |
| --- | --- | --- |
| Phone | Scan and pair through the service | Direct Firestore, IAM, Secret Manager, administrative and receipt routes |
| Dedicated Cloud Run identity | Read the dedicated provider secret version and operate on isolated enrollment and accounting data | Other secrets, project administration, owner operations, personal database and object storage |
| MFA administrator | Manage enrollment, revocation, global stop, key rotation and limits from the separate control plane | No access to local receipts via the service |

Check Firestore IAM independently of mobile rules. Verify TTL delay does not restore access. Inspect log sinks, retention, traces and backup exclusions with synthetic markers, including failed requests. Exercise emergency stop from a separate administrator session with the phone unavailable. Set minimum instances to zero, service maximum to one and a separate USD 1 hosting alert. Requests rejected before inference can still incur compute, networking, logging or database charges. Verify supported spend controls and obtain owner acceptance of remaining exposure. Disable dispatch on any gap. Preserve pending charges and the offline workflow.
