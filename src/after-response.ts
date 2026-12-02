import { request } from "node:http";

const EXTENSION_NAME = "after-response";
const EXTENSIONS_API_VERSION = "2020-01-01";

const pendingTasks = new Set<Promise<void>>();
let endedInvocations = 0;
let stateChanged = Promise.withResolvers<void>();

function notifyStateChanged(): void {
  stateChanged.resolve();
  stateChanged = Promise.withResolvers<void>();
}

/**
 * Registers an internal Lambda extension that keeps the execution environment from freezing until the handler has
 * returned and every task started with {@link startTaskOutlivingResponse} has settled. It does so by holding back its
 * `event/next` call to the Lambda Extensions API, the same approach as github.com/mashiike/lambroutines.
 *
 * Must be awaited during the Init phase (module top level). Off the Lambda runtime (no `AWS_LAMBDA_RUNTIME_API`)
 * nothing is registered, and tasks simply run in the background of the long-lived local process.
 *
 * If the extension loop ever fails, the process exits so that Lambda replaces the execution environment instead of
 * leaving it unable to release invocations.
 *
 * @throws Error when the Extensions API rejects the registration.
 */
export async function registerAfterResponseExtension(): Promise<void> {
  const runtimeApi = process.env.AWS_LAMBDA_RUNTIME_API;
  if (!runtimeApi) {
    return;
  }
  const response = await callExtensionsApi(
    runtimeApi,
    "POST",
    "register",
    { "Lambda-Extension-Name": EXTENSION_NAME },
    JSON.stringify({ events: ["INVOKE"] }),
  );
  if (response.status !== 200) {
    throw new Error(`extension register failed: status=${response.status} body=${response.body}`);
  }
  const extensionId = response.headers["lambda-extension-identifier"];
  if (typeof extensionId !== "string" || extensionId === "") {
    throw new Error("extension register response has no Lambda-Extension-Identifier header");
  }
  void deferNextEventUntilSettled(runtimeApi, extensionId).catch((e: unknown) => {
    console.error(`[after-response] extension loop failed, exiting: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}

async function deferNextEventUntilSettled(runtimeApi: string, extensionId: string): Promise<void> {
  let receivedInvocations = 0;
  for (;;) {
    const response = await callExtensionsApi(runtimeApi, "GET", "event/next", { "Lambda-Extension-Identifier": extensionId });
    if (response.status !== 200) {
      throw new Error(`extension event/next failed: status=${response.status} body=${response.body}`);
    }
    const eventType = parseEventType(response.body);
    if (eventType === "SHUTDOWN") {
      return;
    }
    if (eventType !== "INVOKE") {
      throw new Error(`extension event/next returned an unexpected event: ${response.body}`);
    }
    receivedInvocations++;
    while (endedInvocations < receivedInvocations || pendingTasks.size > 0) {
      await stateChanged.promise;
    }
  }
}

function parseEventType(body: string): unknown {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch (e) {
    throw new Error(`extension event/next returned invalid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return typeof event === "object" && event !== null && "eventType" in event ? event.eventType : undefined;
}

/**
 * Wraps a Lambda handler so the extension knows when the handler has returned (or thrown). Every handler that may
 * call {@link startTaskOutlivingResponse} must be wrapped, or the extension never releases the execution environment.
 */
export function withAfterResponse<E, R>(handler: (event: E) => Promise<R>): (event: E) => Promise<R> {
  return async (event) => {
    try {
      return await handler(event);
    } finally {
      endedInvocations++;
      notifyStateChanged();
    }
  };
}

/**
 * Starts `task` now and returns without waiting for it, so the handler can send its response while the task keeps
 * running. A rejected task is logged with `label`; there is no caller left to report it to.
 */
export function startTaskOutlivingResponse(label: string, task: () => Promise<void>): void {
  const settled: Promise<void> = task()
    .catch((e: unknown) => {
      console.error(`[after-response] ${label} failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    })
    .finally(() => {
      pendingTasks.delete(settled);
      notifyStateChanged();
    });
  pendingTasks.add(settled);
}

type ExtensionsApiResponse = { status: number; headers: Record<string, string | string[] | undefined>; body: string };

function callExtensionsApi(
  runtimeApi: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: string,
): Promise<ExtensionsApiResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      `http://${runtimeApi}/${EXTENSIONS_API_VERSION}/extension/${path}`,
      { method, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
