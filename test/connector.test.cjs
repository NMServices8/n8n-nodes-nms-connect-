const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  NmsConnect,
  requestOptions: buildRequest,
} = require("../dist/nodes/NmsConnect/NmsConnect.node.js");
const {
  NmsConnectApi,
} = require("../dist/credentials/NmsConnectApi.credentials.js");
const base = "https://nms-connect-staging.nmscorporativo.workers.dev";
const id = "00000000-0000-4000-8000-000000000001";
const input = {
  source: "demo",
  eventType: "delivery.created",
  reference: "TEST-1",
  payload: '{"demo":true}',
  idempotencyKey: "demo-event-1",
  after: 0,
  limit: 10,
  operationId: id,
  eventId: id,
  expectedVersion: 1,
  status: "confirmed",
  reason: "",
};
const get = (name) => input[name];
const node = {
  id: "test",
  name: "NMS Connect",
  type: "n8n-nodes-nms-connect.nmsConnect",
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};
const requestOptions = (operation, get) => buildRequest(operation, get, node);
test("all seven request paths and verbs", () => {
  const expected = {
    create: ["POST", "/v1/events"],
    list: ["GET", "/v1/events"],
    get: ["GET", "/v1/operations/" + id],
    history: ["GET", "/v1/operations/" + id + "/history"],
    diagnose: ["GET", "/v1/operations/" + id + "/diagnosis"],
    transition: ["POST", "/v1/operations/" + id + "/transitions"],
    verify: ["POST", "/v1/events/" + id + "/verify"],
    usage: ["GET", "/v1/usage"],
  };
  for (const [operation, [method, route]] of Object.entries(expected)) {
    const options = requestOptions(operation, get);
    assert.equal(options.method, method);
    assert.equal(options.url, base + route);
    assert.equal(options.disableFollowRedirect, true);
    assert.equal(
      options.headers["Idempotency-Key"],
      ["create", "transition"].includes(operation) ? "demo-event-1" : undefined,
    );
  }
});
test("create payload, pagination, transition expected version", () => {
  assert.deepEqual(requestOptions("create", get).body, {
    source: "demo",
    type: "delivery.created",
    reference: "TEST-1",
    payload: { demo: true },
  });
  assert.deepEqual(requestOptions("list", get).qs, { after: 0, limit: 10 });
  assert.deepEqual(requestOptions("transition", get).body, {
    status: "confirmed",
    expected_version: 1,
    payload: { demo: true },
  });
});
test("reject invalid id, missing idempotency key, invalid JSON and missing failure reason", () => {
  assert.throws(() => requestOptions("get", () => "https://example.test"));
  assert.throws(() =>
    requestOptions("create", (name) =>
      name === "idempotencyKey" ? "" : get(name),
    ),
  );
  assert.throws(() =>
    requestOptions("verify", (name) =>
      name === "payload" ? "{invalid" : get(name),
    ),
  );
  assert.throws(() =>
    requestOptions("transition", (name) =>
      name === "status" ? "failed" : get(name),
    ),
  );
});
test("credentials use a password field and dedicated usage route", () => {
  const credential = new NmsConnectApi();
  assert.equal(credential.properties[0].typeOptions.password, true);
  assert.equal(credential.test.request.url, "/v1/usage");
  assert.match(
    credential.authenticate.properties.headers.Authorization,
    /credentials.apiKey/,
  );
});
test("node execution preserves per-item pairing and uses authenticated helper", async () => {
  const requests = [];
  const ctx = {
    getNode: () => node,
    getInputData: () => [{ json: {} }, { json: {} }],
    getNodeParameter: (name, i) =>
      name === "operation"
        ? "create"
        : name === "idempotencyKey"
          ? "id-" + i
          : get(name),
    helpers: {
      async httpRequestWithAuthentication(credential, options) {
        assert.equal(credential, "nmsConnectApi");
        requests.push(options);
        return { event: { status: "accepted" } };
      },
    },
    continueOnFail: () => false,
  };
  const result = await new NmsConnect().execute.call(ctx);
  assert.equal(result[0].length, 2);
  assert.deepEqual(
    result[0].map((x) => x.pairedItem.item),
    [0, 1],
  );
  assert.equal(requests[1].headers["Idempotency-Key"], "id-1");
});
test("strict types, identifiers, range, body and nesting checks match API contract", () => {
  const bad = (operation, key, value) =>
    assert.throws(() =>
      requestOptions(operation, (name) => (name === key ? value : get(name))),
    );
  bad("create", "source", "bad source");
  bad("create", "source", "a".repeat(81));
  bad("create", "reference", "  ");
  bad("create", "reference", "a".repeat(161));
  bad("create", "source", undefined);
  bad("list", "after", -1);
  bad("list", "limit", 101);
  bad("list", "limit", "10");
  bad("transition", "expectedVersion", 1.1);
  bad("transition", "status", "unknown");
  bad("transition", "reason", "bad reason");
  bad("create", "payload", JSON.stringify({ data: "x".repeat(17000) }));
  bad("verify", "payload", undefined);
  bad("verify", "payload", { value: Infinity });
  bad("verify", "payload", '{"value":1e999}');
  let nested = {};
  for (let i = 0; i < 13; i++) nested = { nested };
  bad("verify", "payload", nested);
});
test("HTTP errors redact remote secrets and preserve per-item error output", async () => {
  const ctx = {
    getNode: () => node,
    getInputData: () => [{ json: {} }],
    getNodeParameter: (name) => (name === "operation" ? "usage" : get(name)),
    helpers: {
      async httpRequestWithAuthentication() {
        throw Object.assign(Error("Bearer secret-token"), { statusCode: 401 });
      },
    },
    continueOnFail: () => true,
  };
  const result = await new NmsConnect().execute.call(ctx);
  assert.match(result[0][0].json.error, /authentication failed/);
  assert.doesNotMatch(result[0][0].json.error, /secret-token/);
  assert.deepEqual(result[0][0].pairedItem, { item: 0 });
});

test("safe actionable error codes distinguish conflicts, quota and uncertain writes", async () => {
  const cases = [
    [
      409,
      { error: { code: "idempotency_conflict", message: "secret!" } },
      {},
      "idempotency_conflict",
      false,
    ],
    [
      409,
      { error: { code: "version_conflict" } },
      {},
      "version_conflict",
      false,
    ],
    [
      409,
      { error: { code: "invalid_transition" } },
      {},
      "invalid_transition",
      false,
    ],
    [409, { error: { code: "secret!" } }, {}, "conflict", false],
    [
      429,
      { error: { code: "quota_exceeded" } },
      { "retry-after": "120" },
      "rate_or_quota_limited",
      true,
    ],
    [503, {}, {}, "request_outcome_unknown", true],
    [undefined, {}, {}, "request_outcome_unknown", true],
  ];
  for (const [status, data, headers, code, retryable] of cases) {
    const ctx = {
      getNode: () => node,
      getInputData: () => [{ json: {} }],
      getNodeParameter: (name) => (name === "operation" ? "usage" : get(name)),
      helpers: {
        async httpRequestWithAuthentication() {
          throw Object.assign(Error("Bearer secret!"), {
            statusCode: status,
            response: { status, data, headers },
          });
        },
      },
      continueOnFail: () => true,
    };
    const row = (await new NmsConnect().execute.call(ctx))[0][0].json;
    assert.equal(row.error_code, code);
    assert.equal(row.retryable, retryable);
    assert.doesNotMatch(JSON.stringify(row), /secret!/);
    if (status === 429) assert.equal(row.retry_after_seconds, 120);
  }
});

test("field operations: reference search, incidents, metrics and retry identity", () => {
  const p = { ...input, businessKey: "DEMO-1", retryOf: id, day: "2026-12-31" };
  const getField = (name) => p[name];
  assert.deepEqual(requestOptions("search", getField).qs, {
    after: 0,
    limit: 10,
    reference: "TEST-1",
  });
  assert.equal(requestOptions("search", getField).url, base + "/v1/operations");
  assert.equal(
    requestOptions("incidents", getField).url,
    base + "/v1/incidents",
  );
  assert.deepEqual(requestOptions("metrics", getField).qs, {
    day: "2026-12-31",
  });
  assert.equal(requestOptions("create", getField).body.business_key, "DEMO-1");
  assert.equal(requestOptions("create", getField).body.retry_of, id);
  assert.throws(() =>
    requestOptions("metrics", (name) =>
      name === "day" ? "2026-02-30" : getField(name),
    ),
  );
  assert.throws(() =>
    requestOptions("create", (name) =>
      name === "retryOf" ? "bad" : getField(name),
    ),
  );
});

test("stalled report is tenant-authenticated, read-only and validates threshold", () => {
  const params = { after: 0, limit: 25, idleMinutes: 60 };
  const o = requestOptions("stalled", (key) => params[key]);
  assert.equal(o.method, "GET");
  assert.equal(o.url, base + "/v1/operations/stalled");
  assert.deepEqual(o.qs, { after: 0, limit: 25, idle_minutes: 60 });
  for (const idleMinutes of [0, 4, 10081, 1.5, NaN]) {
    assert.throws(() =>
      requestOptions("stalled", (key) => ({ ...params, idleMinutes })[key]),
    );
  }
});

test("performance report uses a read-only authenticated route and bounded target", () => {
  const params = { ...input, day: "2026-12-31", targetMinutes: 60 };
  const o = requestOptions("performance", (key) => params[key]);
  assert.equal(o.method, "GET");
  assert.equal(o.url, base + "/v1/metrics/performance");
  assert.deepEqual(o.qs, { day: "2026-12-31", target_minutes: 60 });
  for (const targetMinutes of [0, 10081, 5.5, "60"])
    assert.throws(() =>
      requestOptions(
        "performance",
        (key) => ({ ...params, targetMinutes })[key],
      ),
    );
});

test("priority alert route is read-only and validates source and thresholds", () => {
  const params = {
    ...input,
    targetMinutes: 60,
    warningMinutes: 15,
    priority: "warning",
    alertSource: "logistics",
  };
  const o = requestOptions("alerts", (key) => params[key]);
  assert.equal(o.method, "GET");
  assert.equal(o.url, base + "/v1/operations/alerts");
  assert.deepEqual(o.qs, {
    after: 0,
    limit: 10,
    target_minutes: 60,
    warning_minutes: 15,
    priority: "warning",
    source: "logistics",
  });
  for (const invalid of [
    { warningMinutes: 60 },
    { priority: "unsafe" },
    { alertSource: "bad source" },
  ])
    assert.throws(() =>
      requestOptions("alerts", (key) => ({ ...params, ...invalid })[key]),
    );
});
