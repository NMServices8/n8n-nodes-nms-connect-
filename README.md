# NMS Connect API — n8n integration (pilot 0.2.0)

New Millennium Services SAS (Colombia). Developer portal: https://nms-connect-api.berry-owl-2690.chatgpt.site/

## Fast start: workflow (no custom node installation)
1. Sign in at the developer portal and create a sandbox key.
2. In your existing n8n instance import workflows/nms-connect-demo.json. It uses built-in HTTP Request nodes.
3. Create a generic Header Auth credential (Name: Authorization; Value: Bearer YOUR_SANDBOX_KEY). Select the credential in both HTTP nodes. Do not paste secrets into the exported workflow.
4. Execute manually. It registers a synthetic event then reads its operation. Repeating uses the same idempotency key and returns the same logical event. Change the key only for NEW logical events.
5. Pilot limit is 100 accepted events per UTC day. Use synthetic data only; do not use personal/payment/confidential data.

## Native node (self-hosted test build)
Package includes JavaScript node and credentials; no external dependencies. For a self-hosted developer installation, install the local npm tarball in the instance's custom node directory, then restart n8n. For example with a standard non-container user installation:
`mkdir -p ~/.n8n/custom; cd ~/.n8n/custom; npm install /absolute/path/n8n-nodes-nms-connect-0.2.0.tgz`.
For Docker or a hosted instance, follow that instance's custom-node procedure. Select NMS Connect and NMS Connect API credentials. The node supports create/list/read/history/transition/verify/usage. It returns API JSON per input item. List is deliberately paginated; use next_cursor. Quota and retry are managed by the caller. The app records submitted states; it does not independently certify events.

## Status
Unit tests cover request creation, validation, credential metadata, and simulated n8n execution; no running n8n installation or live authenticated end-to-end test was available. Native node is not published to npm or verified by n8n. No commercial SLA, billing or scale validation. Do not use this pilot with live customer data. To distribute publicly, NMS must review licensing and publish with an authorized npm/GitHub account, pass n8n tooling/lint/verification, and test on current n8n. See https://n8n.io/contact/ and https://support.n8n.io/article/im-looking-for-a-partnership .

## 0.2 release candidate
TypeScript migration and guarded GitHub workflows are prepared. This connector is distributed under the MIT license. npm publication remains gated until publisher identity and verification checks are completed. The first npm release is staged from GitHub Actions and requires the maintainer's explicit 2FA approval before it becomes public. The direct-publish workflow is reserved for a configured trusted publisher. MIT applies only to this connector, not to the independent API service, backend or data. No backend source, database, or API credentials are included. The official CLI build and unit tests are validated locally. The MIT license has been included following owner approval. Actual n8n execution remains to be checked. The node is selectable as an AI tool when explicitly connected; configure restricted sandbox credentials and human approval for write operations.
