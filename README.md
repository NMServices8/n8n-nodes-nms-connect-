# NMS Connect API — n8n integration (pilot 0.2.0)

New Millennium Services SAS (Colombia). Developer portal: https://nms-connect-api.berry-owl-2690.chatgpt.site/

## Fast start: workflow (no custom node installation)
1. Sign in at the developer portal and create a sandbox key.
2. In your existing n8n instance import workflows/nms-connect-demo.json. It uses built-in HTTP Request nodes.
3. Create a generic Header Auth credential (Name: Authorization; Value: Bearer YOUR_SANDBOX_KEY). Select the credential in both HTTP nodes. Do not paste secrets into the exported workflow.
4. Execute manually. It registers a synthetic event then reads its operation. Repeating uses the same idempotency key and returns the same logical event. Change the key only for NEW logical events.
5. Pilot limit is 100 accepted events per UTC day. Use synthetic data only; do not use personal/payment/confidential data.

## Native node (self-hosted pilot)
The published package is available on [npm](https://www.npmjs.com/package/n8n-nodes-nms-connect). Install it through your self-hosted n8n community nodes settings, where permitted. It includes a JavaScript node and credentials, with no external runtime dependencies. For a self-hosted developer installation, install the local npm tarball in the instance's custom node directory, then restart n8n. For example with a standard non-container user installation:
`mkdir -p ~/.n8n/custom; cd ~/.n8n/custom; npm install /absolute/path/n8n-nodes-nms-connect-0.2.0.tgz`.
For Docker or a hosted instance, follow that instance's custom-node procedure. Select NMS Connect and NMS Connect API credentials. The node supports create/list/read/history/transition/verify/usage. It returns API JSON per input item. List is deliberately paginated; use next_cursor. Quota and retry are managed by the caller. The app records submitted states; it does not independently certify events.

## Operations

| Resource | Operation | Required input |
| --- | --- | --- |
| Event | Create | Source, event type, reference, stable idempotency key |
| Event | List | Cursor and page limit (1–100) |
| Event | Verify Payload | Event ID and original synthetic JSON |
| Operation | Get | Operation ID |
| Operation | Get History | Operation ID |
| Operation | Transition | Operation ID, expected version, status, stable idempotency key; reason for failed or cancelled |
| Usage | Get | No additional parameters |

Use the same idempotency key and unchanged request when retrying a write. For a conflict, read the current operation version and reconcile the intended state before retrying. For quota limits, wait until the quota resets. Never put the API key in node parameters or workflow exports. Requests are limited to 16 KB including JSON metadata, and the node rejects invalid identifiers, unsupported status values, and invalid JSON before making a request. The audit candidate sanitizes network errors to avoid exposing remote error bodies.

## Verification and release status

The pilot package version 0.2.0 was published to npm on December 30, 2026. n8n's manual review did not approve this version because the API is still a pilot on a test host. Do not describe the package as a verified or official n8n integration. A production API endpoint on a domain accepted by n8n, a working user registration flow, and a new submission are required before verification can be reconsidered.

This branch is an unpublished audit candidate. Its validation and error handling are covered by automated unit tests with simulated n8n execution. Full production end-to-end verification remains outstanding. The existing API remains synthetic-data-only: no commercial SLA or production scale claim is made.

This connector is distributed under the MIT license. The independent API backend, database, and credentials are excluded. Publish future releases only through an authorized GitHub Actions workflow with npm provenance and maintainer approval. The node is selectable as an AI tool when explicitly connected; use restricted sandbox credentials and human approval for write operations.

## Field workflow pattern: logistic dispatch

Use an immutable external shipment identifier and an attempt identifier from your own system, with no personal data. For example, for fictional shipment `DEMO-001`, attempt `1`, store the key `dispatch:DEMO-001:1:create` permanently in the source record before calling Create. Store the returned operation ID, event ID and version. Do not generate a new key on a timeout or n8n execution retry. The reference is not a unique database key: different idempotency keys can create separate operations with the same reference.

For a transition use a stable external event ID, such as `dispatch:DEMO-001:1:depart`, and the current version. Preserve the same key and unchanged payload when retrying an uncertain outcome; do not blindly retry a version conflict. If delivery fails, record a reason. A failed or cancelled operation is terminal in the pilot. For a new physical attempt, use a distinct attempt identifier and link it to the original shipment in your source system. The node does not invent or independently verify delivery evidence.

When the n8n node is configured to continue on error, the output retains the `error` message and adds `error_code`, `retryable`, and, where available, `http_status` and `retry_after_seconds`. Route these through an IF or Switch node:

| Error code | Action |
| --- | --- |
| `invalid_input`, `invalid_request` | Correct the source data before sending |
| `idempotency_conflict` | Investigate the original request; do not reuse its key for changed content |
| `version_conflict` | Get the current operation and reconcile before any new transition |
| `invalid_transition` | Inspect the terminal or current state; no blind retry |
| `authentication_failed`, `not_found` | Check credential, client and operation mapping |
| `rate_or_quota_limited` | Wait for the reported retry interval if present; then retry unchanged |
| `request_outcome_unknown` | Use bounded backoff and the original key and identical payload for writes |

For reconciliation, use List with `next_cursor` until `has_more` is false; checkpoint the cursor only after the page is processed. Persist the original evidence in the source system securely if permitted. Verify compares the supplied JSON fingerprint to the stored fingerprint; it does not prove who created the evidence or that the physical delivery occurred. The pilot must use synthetic data only.

### Local field exercise (2026-12-31)

The audit candidate was exercised against the actual NMS API core with an isolated SQLite database and a simulated n8n authenticated HTTP helper. No customer data or production endpoints were used. Fourteen scenario checks passed: duplicate ingestion, changed request/key conflict, concurrent transitions, ordered history, fingerprint verification, tenant isolation, lost response recovery, failed delivery, mixed batch, pagination, quota accounting, quota exhaustion, peak quota boundary and actionable recovery codes. The peak exercise issued 120 concurrent requests to a tenant with a quota of 100: exactly 100 succeeded and 20 were rejected. This is a functional concurrency check, not a production capacity or latency benchmark. The test also confirmed that matching references with different keys create distinct operations. This limitation requires stable request keys and source-system mapping; preventing accidental business-level duplicates via an optional unique external identifier would require a separate API change. Full n8n runtime and production endpoint tests are still outstanding.
