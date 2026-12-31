import { NodeConnectionTypes, NodeOperationError } from "n8n-workflow";
import type {
  IDataObject,
  IExecuteFunctions,
  IHttpRequestOptions,
  INode,
  INodeExecutionData,
  INodeProperties,
  INodeType,
  INodeTypeDescription,
} from "n8n-workflow";
const BASE = "https://nms-connect-staging.nmscorporativo.workers.dev";
const fields = (...operations: string[]) => ({
  show: { operation: operations },
});
const str = (
  displayName: string,
  name: string,
  operations: string[],
  description: string,
  required = true,
): INodeProperties => ({
  displayName,
  name,
  type: "string",
  default: "",
  required,
  displayOptions: fields(...operations),
  description,
});
const jsonField = (operations: string[]): INodeProperties => ({
  displayName: "Payload (JSON)",
  name: "payload",
  type: "json",
  default: "{}",
  displayOptions: fields(...operations),
  description:
    "Synthetic JSON only; the API stores the fingerprint, not the raw payload",
});
const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
type Fail = (message: string) => never;
const localErrors = new WeakSet<object>();
function validationError(node: INode, message: string): never {
  const error = new NodeOperationError(node, message);
  localErrors.add(error);
  throw error;
}
const validId = (s: unknown, fail: Fail): string => {
  if (!uuid(s)) return fail("A valid NMS UUID is required.");
  return s;
};
function identifier(
  value: unknown,
  label: string,
  max: number,
  fail: Fail,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  )
    return fail(
      label + " must be an ASCII identifier (1–" + max + " characters).",
    );
  return value;
}
function reference(value: unknown, fail: Fail): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 160 ||
    [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  )
    return fail(
      "Reference must be a nonempty string (max 160 characters, no control characters).",
    );
  return value;
}
function integer(
  value: unknown,
  label: string,
  min: number,
  max: number,
  fail: Fail,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    return fail(
      label + " must be an integer between " + min + " and " + max + ".",
    );
  return value;
}
function parsePayload(
  value: unknown,
  fail: Fail,
): IDataObject[keyof IDataObject] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return fail("Payload must be valid JSON.");
    }
  }
  const active = new Set<object>();
  function check(v: unknown, depth: number): void {
    if (depth > 11) return fail("Payload exceeds maximum nesting.");
    if (
      v === null ||
      typeof v === "string" ||
      typeof v === "boolean" ||
      (typeof v === "number" && Number.isFinite(v))
    )
      return;
    if (
      typeof v !== "object" ||
      (!Array.isArray(v) &&
        Object.getPrototypeOf(v) !== Object.prototype &&
        Object.getPrototypeOf(v) !== null) ||
      active.has(v)
    )
      return fail("Payload must contain only valid JSON values.");
    active.add(v);
    for (const child of Object.values(v)) check(child, depth + 1);
    active.delete(v);
  }
  check(parsed, 0);
  return parsed as IDataObject[keyof IDataObject];
}
type SafeFailure = {
  error: string;
  error_code: string;
  retryable: boolean;
  http_status?: number;
  retry_after_seconds?: number;
};
const conflictMessages: Record<string, string> = {
  idempotency_conflict:
    "NMS idempotency conflict. The key was already used for different content; reconcile the original request.",
  version_conflict:
    "NMS version conflict. Fetch the current operation, reconcile its state and version, then decide whether a new transition is needed.",
  business_reference_conflict:
    "NMS business reference already exists. Search for the reference and use the existing operation.",
  retry_exists:
    "NMS retry already exists for this operation. Search the reference to locate the new attempt.",
  retry_invalid_state:
    "NMS retry is only allowed for failed or cancelled operations.",
  retry_reference_mismatch:
    "NMS retry must preserve the source, type, reference and business key of the previous attempt.",
  invalid_transition:
    "NMS invalid transition. The operation may already be terminal; do not retry the same transition automatically.",
};
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string" && value.length <= 4096) {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function safeError(e: unknown): SafeFailure {
  if (e instanceof NodeOperationError && localErrors.has(e)) {
    return { error: e.message, error_code: "invalid_input", retryable: false };
  }
  const x = asRecord(e),
    response = asRecord(x?.response);
  const raw =
    x?.statusCode ?? x?.httpCode ?? response?.statusCode ?? response?.status;
  const status =
    typeof raw === "number" || typeof raw === "string" ? Number(raw) : 0;
  const body = asRecord(
    response?.data ?? response?.body ?? x?.error ?? x?.body,
  );
  const candidate = asRecord(body?.error)?.code;
  const failure = (
    error: string,
    error_code: string,
    retryable: boolean,
  ): SafeFailure => ({
    error,
    error_code,
    retryable,
    ...(Number.isInteger(status) && status >= 400 && status <= 599
      ? { http_status: status }
      : {}),
  });
  switch (status) {
    case 400:
    case 413:
    case 415:
      return failure(
        "NMS rejected the request format. Check the input fields and the payload size.",
        "invalid_request",
        false,
      );
    case 401:
    case 403:
      return failure(
        "NMS authentication failed. Check the API key and permissions.",
        "authentication_failed",
        false,
      );
    case 404:
      return failure(
        "NMS event or operation was not found for this account.",
        "not_found",
        false,
      );
    case 409:
      if (
        typeof candidate === "string" &&
        Object.prototype.hasOwnProperty.call(conflictMessages, candidate)
      )
        return failure(conflictMessages[candidate], candidate, false);
      return failure(
        "NMS conflict. Check the current state and ensure the idempotency key is reused only for identical requests.",
        "conflict",
        false,
      );
    case 429: {
      const limit = failure(
        "NMS rate or quota limit reached. Wait before retrying with the original idempotency key.",
        "rate_or_quota_limited",
        true,
      );
      const headers = asRecord(response?.headers ?? x?.headers);
      const wait = headers?.["retry-after"] ?? headers?.["Retry-After"];
      if (
        (typeof wait === "string" && /^\d{1,6}$/.test(wait)) ||
        typeof wait === "number"
      ) {
        const seconds = Number(wait);
        if (Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 86400)
          limit.retry_after_seconds = seconds;
      }
      return limit;
    }
    default:
      if (status >= 400 && status < 500 && status !== 408)
        return failure(
          "NMS request was rejected. Check configuration before retrying.",
          "request_rejected",
          false,
        );
      return failure(
        "NMS request failed. Its outcome may be unknown; retry writes only with the original idempotency key and unchanged data.",
        "request_outcome_unknown",
        true,
      );
  }
}
export function requestOptions(
  operation: string,
  get: (name: string) => unknown,
  node: INode,
): IHttpRequestOptions {
  const fail: Fail = (message) => validationError(node, message);
  const o: IHttpRequestOptions = {
    method: "GET",
    url: BASE,
    headers: { Accept: "application/json" },
    json: true,
    timeout: 15000,
    disableFollowRedirect: true,
    returnFullResponse: false,
  };
  switch (operation) {
    case "create":
      o.method = "POST";
      o.url += "/v1/events";
      o.body = {
        source: identifier(get("source"), "Source", 80, fail),
        type: identifier(get("eventType"), "Event type", 80, fail),
        reference: reference(get("reference"), fail),
        payload: parsePayload(get("payload"), fail),
      };
      if (get("businessKey") !== undefined && get("businessKey") !== "")
        (o.body as IDataObject).business_key = reference(
          get("businessKey"),
          fail,
        );
      if (get("retryOf") !== undefined && get("retryOf") !== "")
        (o.body as IDataObject).retry_of = validId(get("retryOf"), fail);
      break;
    case "list":
    case "search":
    case "incidents":
    case "alerts":
    case "stalled":
      o.url +=
        operation === "list"
          ? "/v1/events"
          : operation === "search"
            ? "/v1/operations"
            : operation === "stalled"
              ? "/v1/operations/stalled"
              : operation === "alerts"
                ? "/v1/operations/alerts"
                : "/v1/incidents";
      o.qs = {
        after: integer(
          get("after"),
          "After cursor",
          0,
          Number.MAX_SAFE_INTEGER,
          fail,
        ),
        limit: integer(get("limit"), "Page limit", 1, 100, fail),
      };
      if (operation === "search")
        o.qs.reference = reference(get("reference"), fail);
      if (operation === "stalled")
        o.qs.idle_minutes = integer(
          get("idleMinutes"),
          "Idle minutes",
          5,
          10080,
          fail,
        );
      if (operation === "alerts") {
        const target = integer(
          get("targetMinutes"),
          "Target minutes",
          5,
          10080,
          fail,
        );
        const warning = integer(
          get("warningMinutes"),
          "Warning minutes",
          1,
          target - 1,
          fail,
        );
        const priority = String(get("priority"));
        if (!["all", "critical", "high", "warning"].includes(String(priority)))
          return fail("Invalid alert priority");
        o.qs.target_minutes = target;
        o.qs.warning_minutes = warning;
        o.qs.priority = priority;
        const source = get("alertSource");
        if (source !== "" && source !== undefined)
          o.qs.source = identifier(source, "Source", 80, fail);
      }
      break;
    case "get":
      o.url += "/v1/operations/" + validId(get("operationId"), fail);
      break;
    case "diagnose":
      o.url +=
        "/v1/operations/" + validId(get("operationId"), fail) + "/diagnosis";
      break;
    case "history":
      o.url +=
        "/v1/operations/" + validId(get("operationId"), fail) + "/history";
      break;
    case "transition":
      o.method = "POST";
      o.url +=
        "/v1/operations/" + validId(get("operationId"), fail) + "/transitions";
      o.body = {
        status: String(get("status")),
        expected_version: integer(
          get("expectedVersion"),
          "Expected version",
          1,
          1e9,
          fail,
        ),
        payload: parsePayload(get("payload"), fail),
      };
      if (
        !["processing", "confirmed", "failed", "cancelled"].includes(
          String((o.body as IDataObject).status),
        )
      )
        return fail("Unsupported NMS transition status.");
      if (get("reason") !== "" && get("reason") !== undefined)
        (o.body as IDataObject).reason = identifier(
          get("reason"),
          "Reason code",
          64,
          fail,
        );
      if (
        ["failed", "cancelled"].includes(
          String((o.body as IDataObject).status),
        ) &&
        !(o.body as IDataObject).reason
      )
        return fail("Failure/cancellation requires a reason code.");
      break;
    case "verify":
      o.method = "POST";
      o.url += "/v1/events/" + validId(get("eventId"), fail) + "/verify";
      o.body = { payload: parsePayload(get("payload"), fail) };
      break;
    case "performance":
    case "metrics": {
      o.url +=
        operation === "performance" ? "/v1/metrics/performance" : "/v1/metrics";
      const day = get("day");
      if (day !== undefined && day !== "") {
        if (
          typeof day !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
          !Number.isFinite(Date.parse(day + "T00:00:00Z")) ||
          new Date(day + "T00:00:00Z").toISOString().slice(0, 10) !== day
        )
          return fail("Use a valid UTC date (YYYY-MM-DD).");
        o.qs = { day };
      }
      if (operation === "performance") {
        o.qs = {
          ...o.qs,
          target_minutes: integer(
            get("targetMinutes"),
            "Target minutes",
            5,
            10080,
            fail,
          ),
        };
      }
      break;
    }
    case "usage":
      o.url += "/v1/usage";
      break;
    default:
      return fail("Unsupported NMS operation");
  }
  if (["create", "transition"].includes(operation)) {
    const k = get("idempotencyKey");
    if (typeof k !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(k))
      return fail("Provide a stable idempotency key (1–128 ASCII characters).");
    o.headers!["Idempotency-Key"] = k;
  }
  if (
    o.body !== undefined &&
    new TextEncoder().encode(JSON.stringify(o.body)).length > 16384
  )
    return fail("Request body exceeds the 16 KB API limit.");
  return o;
}
export class NmsConnect implements INodeType {
  description: INodeTypeDescription = {
    displayName: "NMS Connect",
    name: "nmsConnect",
    icon: { light: "file:nms-connect.svg", dark: "file:nms-connect.dark.svg" },
    group: ["transform"],
    version: 1,
    usableAsTool: true,
    subtitle: "={{$parameter.operation}}",
    description:
      "Record, trace and verify synthetic digital operations in the NMS Connect pilot",
    defaults: { name: "NMS Connect" },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: "nmsConnectApi", required: true }],
    properties: [
      {
        displayName: "Resource",
        name: "resource",
        type: "options",
        noDataExpression: true,
        default: "event",
        options: [
          { name: "Event", value: "event" },
          { name: "Incident", value: "incident" },
          { name: "Operation", value: "operation" },
          { name: "Report", value: "report" },
          { name: "Usage", value: "usage" },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "create",
        noDataExpression: true,
        displayOptions: { show: { resource: ["event"] } },
        options: [
          { name: "Create", value: "create", action: "Create an event" },
          { name: "List", value: "list", action: "List events" },
          {
            name: "Verify Payload",
            value: "verify",
            action: "Verify an event payload",
          },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "get",
        noDataExpression: true,
        displayOptions: { show: { resource: ["operation"] } },
        options: [
          { name: "Get", value: "get", action: "Get an operation" },
          {
            name: "Get Diagnosis",
            value: "diagnose",
            action: "Get operation diagnosis",
          },
          {
            name: "Get History",
            value: "history",
            action: "Get operation history",
          },
          {
            name: "Search by Reference",
            value: "search",
            action: "Search operations by reference",
          },
          {
            name: "Transition",
            value: "transition",
            action: "Transition an operation",
          },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "usage",
        noDataExpression: true,
        displayOptions: { show: { resource: ["usage"] } },
        options: [{ name: "Get", value: "usage", action: "Get daily usage" }],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "incidents",
        noDataExpression: true,
        displayOptions: { show: { resource: ["incident"] } },
        options: [
          { name: "List", value: "incidents", action: "List incident events" },
          {
            name: "List Stalled Operations",
            value: "stalled",
            action: "List stalled operations",
          },
          {
            name: "List Priority Alerts",
            value: "alerts",
            action: "List priority alerts",
          },
        ],
      },
      {
        displayName: "Operation",
        name: "operation",
        type: "options",
        default: "metrics",
        noDataExpression: true,
        displayOptions: { show: { resource: ["report"] } },
        options: [
          {
            name: "Get Metrics",
            value: "metrics",
            action: "Get operational metrics",
          },
          {
            name: "Get Performance",
            value: "performance",
            action: "Get performance report",
          },
        ],
      },
      str(
        "UTC Date",
        "day",
        ["metrics", "performance"],
        "Date in YYYY-MM-DD format; leave blank for today in UTC",
        false,
      ),
      {
        displayName: "Target Minutes",
        name: "targetMinutes",
        type: "number",
        default: 60,
        required: true,
        typeOptions: { minValue: 5, maxValue: 10080, numberPrecision: 0 },
        displayOptions: fields("performance", "alerts"),
        description: "Target duration for reported operation confirmation",
      },
      str(
        "Business Key",
        "businessKey",
        ["create"],
        "Optional stable unique business identifier within the source; use the same key for all attempts",
        false,
      ),
      str(
        "Previous Operation ID",
        "retryOf",
        ["create"],
        "Optional UUID of a failed or cancelled operation for a new linked attempt",
        false,
      ),
      str(
        "Source",
        "source",
        ["create"],
        "Identifier of sending application, e.g. demo.logistics",
      ),
      str(
        "Event Type",
        "eventType",
        ["create"],
        "Event identifier, e.g. delivery.created",
      ),
      str(
        "Reference",
        "reference",
        ["create", "search"],
        "Synthetic external operation reference, no personal data",
      ),
      str(
        "Idempotency Key",
        "idempotencyKey",
        ["create", "transition"],
        "Stable unique identifier for this logical request; reuse on retries",
      ),
      str(
        "Operation ID",
        "operationId",
        ["get", "history", "transition", "diagnose"],
        "NMS operation UUID",
      ),
      str("Event ID", "eventId", ["verify"], "NMS event UUID"),
      {
        displayName: "Status",
        name: "status",
        type: "options",
        default: "processing",
        required: true,
        displayOptions: fields("transition"),
        options: [
          { name: "Cancelled", value: "cancelled" },
          { name: "Confirmed", value: "confirmed" },
          { name: "Failed", value: "failed" },
          { name: "Processing", value: "processing" },
        ],
      },
      {
        displayName: "Expected Version",
        name: "expectedVersion",
        type: "number",
        default: 1,
        typeOptions: { minValue: 1, numberPrecision: 0 },
        required: true,
        displayOptions: fields("transition"),
        description: "Current version of operation",
      },
      str(
        "Reason Code",
        "reason",
        ["transition"],
        "Required for failed or cancelled status; short ASCII reason code",
        false,
      ),
      jsonField(["create", "transition", "verify"]),
      {
        displayName: "Idle Minutes",
        name: "idleMinutes",
        type: "number",
        default: 60,
        required: true,
        typeOptions: { minValue: 5, maxValue: 10080, numberPrecision: 0 },
        displayOptions: fields("stalled"),
        description:
          "Minutes since the last recorded update; restart at cursor zero for every new scan",
      },
      {
        displayName: "Warning Minutes Before Target",
        name: "warningMinutes",
        type: "number",
        default: 15,
        required: true,
        typeOptions: { minValue: 1, maxValue: 10079, numberPrecision: 0 },
        displayOptions: fields("alerts"),
      },
      {
        displayName: "Priority",
        name: "priority",
        type: "options",
        default: "all",
        required: true,
        options: [
          { name: "All", value: "all" },
          { name: "Critical", value: "critical" },
          { name: "High", value: "high" },
          { name: "Warning", value: "warning" },
        ],
        displayOptions: fields("alerts"),
      },
      str(
        "Source Filter",
        "alertSource",
        ["alerts"],
        "Optional exact source identifier",
        false,
      ),
      {
        displayName: "After Cursor",
        name: "after",
        type: "number",
        default: 0,
        required: true,
        typeOptions: { minValue: 0, numberPrecision: 0 },
        displayOptions: fields(
          "list",
          "search",
          "incidents",
          "stalled",
          "alerts",
        ),
        description: "Use next_cursor from the previous page",
      },
      {
        displayName: "Page Limit",
        name: "limit",
        type: "number",
        default: 50,
        description: "Max number of results to return",
        typeOptions: { minValue: 1, maxValue: 100, numberPrecision: 0 },
        displayOptions: fields(
          "list",
          "search",
          "incidents",
          "stalled",
          "alerts",
        ),
      },
    ],
  };
  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData(),
      result: INodeExecutionData[] = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const op = String(this.getNodeParameter("operation", i)),
          get = (n: string) => this.getNodeParameter(n, i);
        const opts = requestOptions(op, get, this.getNode());
        const output = await this.helpers.httpRequestWithAuthentication.call(
          this,
          "nmsConnectApi",
          opts,
        );
        if (!output || typeof output !== "object" || Array.isArray(output))
          throw new NodeOperationError(
            this.getNode(),
            "Unexpected NMS response",
          );
        result.push({ json: output as IDataObject, pairedItem: { item: i } });
      } catch (e) {
        const failure = safeError(e);
        if (this.continueOnFail()) {
          result.push({ json: failure, pairedItem: { item: i } });
          continue;
        }
        throw new NodeOperationError(this.getNode(), failure.error, {
          itemIndex: i,
          description: failure.error_code,
        });
      }
    }
    return [result];
  }
}
