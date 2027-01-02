import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { digest, limiter } from "./access.js";
import { maxBytes } from "./image.js";
import type { Simulation } from "./simulation.js";

function reply(res: ServerResponse, status: number, value?: unknown) {
  if (res.destroyed || res.writableEnded) return;
  const body = status === 200 ? JSON.stringify(value) : '{"error":"unavailable"}';
  res.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json",
    "x-content-type-options": "nosniff",
    connection: "close"
  });
  res.end(body);
}

function header(req: IncomingMessage, name: string) {
  const values = req.headersDistinct[name];
  return values?.length === 1 ? values[0] : "";
}

async function handle(service: Simulation, req: IncomingMessage, res: ServerResponse) {
  const pair = req.url === "/v1/pair";
  if (req.method !== "POST" || (!pair && req.url !== "/v1/scan")) return reply(res, 404);
  const length = Number(header(req, "content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > (pair ? 512 : maxBytes) ||
      req.headers["content-encoding"] || req.headers["transfer-encoding"]) return reply(res, 413);
  const proof = {
    device: header(req, "x-device"), scan: header(req, "x-scan"),
    issued: header(req, "x-issued"), attempts: header(req, "x-attempts"),
    digest: header(req, "x-digest"), signature: header(req, "x-signature"),
    type: header(req, "content-type")
  };
  const authorized = pair ? undefined : service.authorize(proof);
  if (!pair && !authorized) return reply(res, 403);
  if (pair && proof.type !== "application/octet-stream") return reply(res, 400);

  const controller = new AbortController();
  res.once("close", () => controller.abort());
  const timer = setTimeout(() => {
    controller.abort();
    res.destroy();
  }, 60_000);
  const bytes = Buffer.alloc(length);
  try {
    let offset = 0;
    for await (const chunk of req) {
      offset += chunk.copy(bytes, offset);
      chunk.fill(0);
    }
    if (offset !== length || !req.complete || controller.signal.aborted) return reply(res, 400);
    if (!authorized) {
      const device = service.enroll(bytes, proof.signature);
      return device ? reply(res, 200, { device }) : reply(res, 403);
    }
    if (digest(bytes) !== proof.digest) return reply(res, 403);
    const result = await service.analyze(proof, bytes, authorized, controller.signal);
    reply(res, result.status, result.value);
  } finally {
    clearTimeout(timer);
    bytes.fill(0);
  }
}

// Intentionally no external bind option, credential loader or web application.
export function listenLocally(service: Simulation, clock = Date.now) {
  const accept = limiter(clock, 60);
  const server = createServer({
    maxHeaderSize: 4096, headersTimeout: 5000, requestTimeout: 15_000,
    connectionsCheckingInterval: 1000
  }, (req, res) => {
    if (!accept()) return reply(res, 429);
    void handle(service, req, res).catch(() => reply(res, 400));
  });
  server.maxConnections = 8;
  const cleanup = setInterval(service.sweep, 60_000);
  cleanup.unref();
  server.once("close", () => clearInterval(cleanup));
  server.maxRequestsPerSocket = 1;
  server.on("checkContinue", (_, res) => reply(res, 417));
  server.on("clientError", (_, socket) => socket.destroy());
  return server.listen(0, "127.0.0.1");
}
