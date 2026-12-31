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
