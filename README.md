# NMS Connect API — n8n integration (unpublished 0.3.0-alpha.1 staging candidate)

New Millennium Services SAS (Colombia). Staging developer portal: https://nms-connect-staging.nmscorporativo.workers.dev/sandbox (invitation only; no production endpoint or official verification).

## Fast start: workflow (no custom node installation)
1. Request a one-time invitation from NMS; redeem it at the staging developer portal to obtain a sandbox API key. Keep the separate management key private.
2. In your existing n8n instance import workflows/nms-connect-demo.json. It uses built-in HTTP Request nodes.
3. Create a generic Header Auth credential (Name: Authorization; Value: Bearer YOUR_SANDBOX_KEY). Select the credential in both HTTP nodes. Do not paste secrets into the exported workflow.
4. Execute manually. It registers a synthetic event then reads its operation. Repeating uses the same idempotency key and returns the same logical event. Change the key only for NEW logical events.
5. Pilot limit is 100 accepted events per UTC day. Use synthetic data only; do not use personal/payment/confidential data.

## Native node (self-hosted pilot)
The older pilot release 0.2.0 is available on [npm](https://www.npmjs.com/package/n8n-nodes-nms-connect); this candidate is not published. The examples below refer to the locally built candidate and its compatible staging API. It includes a JavaScript node and credentials, with no external runtime dependencies. For a self-hosted developer installation, install the local npm tarball in the instance's custom node directory, then restart n8n. For example with a standard non-container user installation:
`mkdir -p ~/.n8n/custom; cd ~/.n8n/custom; npm install /absolute/path/n8n-nodes-nms-connect-0.3.0-alpha.1.tgz`.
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

The audit candidate was exercised against the actual NMS API core with an isolated SQLite database and a simulated n8n authenticated HTTP helper. No customer data or production endpoints were used. Fourteen scenario checks passed: duplicate ingestion, changed request/key conflict, concurrent transitions, ordered history, fingerprint verification, tenant isolation, lost response recovery, failed delivery, mixed batch, pagination, quota accounting, quota exhaustion, peak quota boundary and actionable recovery codes. The peak exercise issued 120 concurrent requests to a tenant with a quota of 100: exactly 100 succeeded and 20 were rejected. This is a functional concurrency check, not a production capacity or latency benchmark. The test also confirmed that matching references with different keys create distinct operations. This limitation requires stable request keys and source-system mapping; preventing accidental business-level duplicates via an optional unique external identifier would require a separate API change. This local helper exercise is distinct from the later real n8n staging CLI tests described below; production endpoint testing remains outstanding.

## Field operations candidate (not available on the published pilot)

The unpublished API candidate adds these opt-in operations. The existing published 0.2.0 host does not expose them until migration and deployment are approved.

- **Create with Business Key:** use a stable commercial identifier, e.g. the shipment reference. Uniqueness is scoped to tenant and source. An existing matching key rejects a new root operation even if its idempotency key differs. Legacy operations without a business key are not retroactively deduplicated. Search and reconcile before opting in for existing references.
- **Search by Reference:** exact reference match; returns the latest status per attempt. Its cursor is based on the creation sequence, not the last transition.
- **New delivery attempt:** Create with Previous Operation ID links a new operation to a failed or cancelled attempt. Keep the same source, type and reference; omit Business Key to inherit it. One successor per previous attempt is allowed. A confirmed or pending operation cannot be retried as a new attempt.
- **Incident List:** failed and cancelled events, ordered by event sequence. Checkpoint `next_cursor` only after processing.
- **Report / Get Metrics:** UTC-day event counts, incident count and latest status counts of **all** operations. Daily flow counts and current state counts are different metrics.
- **Dashboard:** private API candidate has a sandbox operations dashboard with exact-reference search, monitoring in an open browser tab and CSV export of loaded incident events. Its API key is not stored persistently.

### Scheduled alert workflow (optional)
Import `workflows/nms-incident-alerts.json` into an n8n instance with the candidate node installed and a compatible API. Configure the sandbox credential, authorized sender and recipient, and your existing SMTP credential. The inactive template polls one page every five minutes, sends a digest only when incidents exist, and checkpoints only after successful email delivery. The template passed three real local n8n CLI executions using a loopback SMTP test sink (success, empty page, deliberate SMTP 451). External mail delivery and persistent scheduled checkpoint behavior remain unvalidated. The n8n static-data feature is experimental, persists only on successful active trigger executions, and can be unreliable at high frequency; use one nonoverlapping execution per workflow, a separate workflow per credential, and migrate to a durable n8n data table or external checkpoint store before production use. The email delivery is at least once: an ambiguous SMTP result can repeat a digest; use event IDs for reconciliation. No emails are sent by installing this workflow.

### Extended field verification (0.3.0-alpha.1)
The unpublished candidate passed 22 scenario checks with 200 connector-helper requests, including 25 simultaneous requests for one protected business key (exactly one created), 10 simultaneous requests to create a successor to a failed attempt (exactly one created), cross-tenant isolation, search cursor consistency, incident checkpoints, quota accounting and report reconciliation. A legacy migration test preserved the prior event, fingerprint, replay, quota, search and transition. A separate dashboard DOM simulation exercised authentication, search, metrics, incident polling and CSV export with formula protection. These are local tests of the real API core and SQLite; they are not a production benchmark or full n8n runtime verification. Subsequent real staging browser checks confirmed the dashboard, and local n8n CLI checks covered selected read operations. External email delivery and production operation remain unverified.

### Unpublished next candidate: stalled operations

The incident resource includes **List Stalled Operations** with a configurable 5–10,080 minute threshold. It reads current accepted/processing operations lacking a recent recorded event; restart each scan at cursor zero. A warning is not evidence of an actual downstream failure; confirm status before retrying. The new operation was tested in a separate local n8n runtime against the Cloudflare staging API, with the staging base URL substituted only in the test copy. The published npm release and official review are unchanged.

### Candidate: Get Diagnosis
Select **Operation → Get Diagnosis** and enter the NMS operation UUID. The API returns English/Spanish suggestions, reported state, and whether a linked attempt already exists. This is read-only. Verify actual downstream effects before creating a linked attempt; the node does not automatically recover, resend, or reconstruct customer payloads. Requires the matching API candidate.

### Candidate: Get Performance
Select **Report → Get Performance** with an optional UTC date and target duration (5–10080 minutes). View attempt counts, open overdue attempts, average confirmed duration and percentage within target among confirmed attempts. This is read-only and requires the matching API candidate; results reflect API receipt times and reported confirmation, not independently verified service outcomes.

### Candidate: List Priority Alerts
Select **Incident → List Priority Alerts**. Set target duration, advance warning (less than target), optional source, priority, and page cursor. Start every new scan at zero. A failed operation with a linked successor is not included; this does not establish recovery. Results are operational guidance only and never replay an external action. The inactive manual sample workflow returns a sorted single page with alert keys and a pagination indicator; it does not send notifications.

### Latest validation — 2026-12-31

The actual installed n8n 2.50.23 CLI candidate completed authenticated priority-alert, performance and diagnosis reads against the staging Worker. A first execution returned a communication error; the second completed successfully. The dashboard showed three priority levels and four synthetic attempts. The attached review demonstration used synthetic records and controlled event ages; temporary API and management credentials were revoked. The new SQL aggregation and stricter input validation have passed local regression tests, including 5,000 synthetic attempts (9,000 event rows), and were deployed to the isolated Cloudflare staging Worker on 2026-12-31. A small authenticated live check verified the performance aggregate, two invalid requests rejected without quota consumption and two valid synthetic events. The 5,000-attempt exercise remains local only. Neither these results nor the video establish official n8n verification or production capacity.
