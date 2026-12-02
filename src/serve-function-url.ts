import { createServer } from "node:http";
import type { IncomingMessage } from "node:http";
import { handler } from "./handler.ts";

const DEFAULT_PORT = "8080";

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    if (!Buffer.isBuffer(chunk)) {
      throw new Error("request body chunk is not a Buffer");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function toFunctionUrlEvent(req: IncomingMessage, body: string) {
  if (req.url === undefined || req.method === undefined) {
    throw new Error("node:http server passed a request without url or method");
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) {
      headers[name] = Array.isArray(value) ? value.join(",") : value;
    }
  }
  return {
    rawPath: new URL(req.url, "http://localhost").pathname,
    headers,
    body,
    isBase64Encoded: false,
    requestContext: { http: { method: req.method } },
  };
}

const port = Number(process.env.PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port <= 0) {
  throw new Error(`PORT must be a positive integer: ${process.env.PORT}`);
}

createServer((req, res) => {
  readBody(req)
    .then((body) => handler(toFunctionUrlEvent(req, body)))
    .then((response) => {
      res.writeHead(response.statusCode, response.headers);
      res.end(response.body);
    })
    .catch((e: unknown) => {
      console.error(`[serve] request failed: ${e instanceof Error ? e.message : String(e)}`);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      }
      res.end("internal server error");
    });
}).listen(port, () => {
  console.log(`[serve] Function URL emulation listening on http://localhost:${port}/webhook`);
});
