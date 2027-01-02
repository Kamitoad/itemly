import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { AddressInfo } from "node:net";
import sharp from "sharp";
import { accessControl, digest, enrollmentMessage, scanMessage } from "../analysis-service/access.js";
import { listenLocally } from "../analysis-service/http.js";
import { simulation, type FakeProvider } from "../analysis-service/simulation.js";
import { maxBytes } from "../analysis-service/image.js";

const start = Date.UTC(2027, 0, 1);
let now = start;
const clock = () => now;
const owner = "owner-session";
const verified = (session: string) => {
  if (session === owner) return { subject: "owner", mfaAt: now };
  if (session === "other") return { subject: "other", mfaAt: now };
  if (session === "stale") return { subject: "owner", mfaAt: now - 300_000 };
};
const valid = { kind: "content", content: '{"totalMinor":0,"merchant":"synthetic receipt"}' } as const;
const fake = vi.fn<FakeProvider>();
const keyPair = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const keys = keyPair();
const signature = (message: string, signer = keys) =>
  sign("sha256", Buffer.from(message), signer.privateKey).toString("base64url");
const fixture = (width = 3, height = 4) =>
  sharp({ create: { width, height, channels: 3, background: "#aaaaaa" } });
let png: Buffer;
let access: ReturnType<typeof accessControl>;
let service: ReturnType<typeof simulation>;
let server: ReturnType<typeof listenLocally>;
let base: string;

beforeEach(async () => {
  now = start;
  png = await fixture().png().toBuffer();
  access = accessControl(clock, "owner", verified);
  fake.mockReset().mockResolvedValue(valid);
  service = simulation(access.service, fake, clock);
  server = listenLocally(service.service, clock);
  await once(server, "listening");
  const address = server.address() as AddressInfo;
  expect(address.address).toBe("127.0.0.1");
  base = "http://127.0.0.1:" + address.port;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  vi.restoreAllMocks();
});

function enroll(code: string, key = keys, signer = key) {
  const body = Buffer.from(code + "." + key.publicKey.export({ type: "spki", format: "der" }).toString("base64url"));
  return fetch(base + "/v1/pair", {
    method: "POST", body,
    headers: { "content-type": "application/octet-stream", "x-signature": signature(enrollmentMessage(body), signer) }
  });
}

async function paired() {
  access.admin.enable(owner, true);
  const response = await enroll(access.admin.issue(owner));
  expect(response.status).toBe(200);
  return (await response.json() as { device: string }).device;
}

function request(device: string, image = png, attempts = 1, type = "image/png") {
  const p = {
    device, attempts: String(attempts), type, digest: digest(image),
    scan: randomBytes(24).toString("base64url"), issued: String(now)
  };
  const headers = {
    "x-device": device, "x-scan": p.scan, "x-issued": p.issued, "x-attempts": p.attempts,
    "x-digest": p.digest, "content-type": type, "x-signature": signature(scanMessage(p))
  };
  return (signal?: AbortSignal, path = "/v1/scan", changes = {}, body = image, method = "POST") =>
    fetch(base + path, { method, headers: { ...headers, ...changes },
      body: method === "GET" ? undefined : new Uint8Array(body), signal });
}

function unused() {
  expect(fake).not.toHaveBeenCalled();
  expect(service.inspect()).toEqual({ records: [], totals: [] });
}

it("R1/R4 denies unauthenticated, unpaired, expired, tampered, revoked and disabled requests before charging", async () => {
  expect((await enroll(access.admin.issue(owner))).status).toBe(403);
  const device = await paired();
  const post = request(device);
  for (const change of [
    { "x-device": "" }, { "x-device": "unknown" }, { "x-signature": "" },
    { "x-attempts": "2" }, { "x-signature": signature("wrong", keyPair()) }
  ]) expect((await post(undefined, undefined, change)).status).toBe(403);
  expect((await post(undefined, undefined, {}, Buffer.from("other"))).status).toBe(403);
  expect((await request(device, png, 0)()).status).toBe(403);
  expect((await request(device, png, 3)()).status).toBe(403);
  now += 60_000;
  expect((await post()).status).toBe(403);
  const stale = request(device);
  access.admin.enable(owner, false);
  expect((await request(device)()).status).toBe(403);
  access.admin.enable(owner, true);
  now++;
  expect((await stale()).status).toBe(403);
  access.admin.revoke(owner, device);
  expect((await request(device)()).status).toBe(403);
  unused();
});

it("R2 denies even signed access to web, data, infrastructure and admin routes", async () => {
  const post = request(await paired());
  for (const path of ["/", "/api/receipts", "/api/receipts/1", "/api/uploads", "/api/images/1",
    "/api/extractions", "/api/imports/chatgpt", "/api/backup", "/admin/issue", "/admin/budget",
    "/firestore", "/secrets", "/v1/scan?key=x"]) {
    expect((await post(undefined, path)).status).toBe(404);
  }
  for (const path of ["/api/receipts", "/api/receipts/1/export.bundle.json", "/api/receipts/1/export.json",
    "/api/backup", "/uploads/receipt.jpg", "/api/config"]) {
    expect((await post(undefined, path, {}, png, "GET")).status).toBe(404);
  }
  expect((await post(undefined, "/api/receipts/1", {}, png, "PUT")).status).toBe(404);
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
    expect((await fetch(base + "/v1/scan", { method })).status).toBe(404);
  }
  unused();
});

it("R3/R5 processes a synthetic image once, never caches the response and releases image bytes", async () => {
  const post = request(await paired());
  const responses = await Promise.all([post(), post()]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  const result = responses.find(r => r.ok)!;
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toMatchObject({ kind: "review", draft: { totalMinor: 0 } });
  expect((await post()).status).toBe(409);
  expect(fake).toHaveBeenCalledTimes(1);
  expect(fake.mock.calls[0][0]).toEqual(Buffer.alloc(png.length));
  expect(service.inspect().records).toEqual([{ attempts: 1, outcome: "review", expires: start + 30 * 86400000 }]);
});

it("R3 sanitizes provider errors, clears memory and keeps receipt data out of diagnostics", async () => {
  const device = await paired();
  const log = vi.spyOn(console, "error");
  fake.mockRejectedValueOnce(new Error("test-secret synthetic receipt " + png.toString("base64")));
  const failure = await request(device, png, 2)();
  expect(failure.status).toBe(502);
  expect(await failure.json()).toEqual({ error: "unavailable" });
  expect(log).not.toHaveBeenCalled();
  expect(fake).toHaveBeenCalledTimes(1);
  expect(fake.mock.calls[0][0]).toEqual(Buffer.alloc(png.length));
  expect(JSON.stringify(service.inspect())).not.toMatch(/secret|receipt|PNG/);
});

it("R3 aborts on disconnect even if the provider ignores cancellation", async () => {
  const controller = new AbortController();
  fake.mockImplementationOnce(() => new Promise(() => {}));
  const post = request(await paired(), png, 2);
  const running = post(controller.signal);
  await vi.waitFor(() => expect(fake).toHaveBeenCalledOnce());
  controller.abort();
  await expect(running).rejects.toThrow();
  await vi.waitFor(() => expect(fake.mock.calls[0][0]).toEqual(Buffer.alloc(png.length)));
  expect(fake.mock.calls[0][1].aborted).toBe(true);
  expect((await post()).status).toBe(409);
  expect(fake).toHaveBeenCalledOnce();
});

it.each(["revoke", "disable"])("R4/R6 rechecks access before retry after %s", async action => {
  const device = await paired();
  fake.mockImplementationOnce(async () => {
    if (action === "revoke") access.admin.revoke(owner, device);
    else access.admin.enable(owner, false);
    return { kind: "content", content: "{" };
  });
  expect((await request(device, png, 2)()).status).toBe(403);
  expect(fake).toHaveBeenCalledOnce();
});

it("R2 only retries complete invalid content with explicit two-attempt consent", async () => {
  const device = await paired();
  const bad = { kind: "content", content: "{" } as const;
  fake.mockResolvedValueOnce(bad);
  expect((await request(device)()).status).toBe(422);
  fake.mockResolvedValueOnce(bad);
  expect((await request(device, png, 2)()).status).toBe(200);
  fake.mockResolvedValueOnce(bad).mockResolvedValueOnce(bad);
  expect((await request(device, png, 2)()).status).toBe(422);
  fake.mockResolvedValueOnce({ kind: "refused" });
  expect((await request(device, png, 2)()).status).toBe(422);
  expect(fake).toHaveBeenCalledTimes(6);
});

it("R6 separates verified owner sessions, throttles issuance and rejects invalid key proof and expired codes", async () => {
  for (const session of ["", "device", "other", "stale"]) {
    expect(() => access.admin.issue(session)).toThrow("Denied");
    expect(() => access.admin.enable(session, true)).toThrow("Denied");
    expect(() => access.admin.revoke(session, "id")).toThrow("Denied");
  }
  access.admin.enable(owner, true);
  const code = access.admin.issue(owner);
  expect((await enroll(code, keys, keyPair())).status).toBe(403);
  access.admin.issue(owner);
  const last = access.admin.issue(owner);
  expect(() => access.admin.issue(owner)).toThrow();
  now += 600_000;
  expect((await enroll(last)).status).toBe(403);
  unused();
});

it("R6 invalidates on five failures and limits redemption independently", async () => {
  access.admin.enable(owner, true);
  const code = access.admin.issue(owner);
  for (let i = 0; i < 5; i++) await enroll(code.split(".")[0] + ".wrong");
  expect((await enroll(code)).status).toBe(403);
  const second = access.admin.issue(owner);
  for (let i = 0; i < 6; i++) await enroll("unknown.code");
  expect((await enroll(second)).status).toBe(403);
  now += 60_000;
  expect((await enroll(second)).status).toBe(200);
  unused();
});

it("R6 consumes one invitation once and never allows a fourth device", async () => {
  access.admin.enable(owner, true);
  for (let seat = 0; seat < 3; seat++) {
    const code = access.admin.issue(owner);
    const race = await Promise.all([enroll(code, keyPair()), enroll(code, keyPair())]);
    expect(race.map(x => x.status).sort()).toEqual([200, 403]);
  }
  now += 60_000;
  expect(() => access.admin.issue(owner)).toThrow();
  unused();
});

it("R7 rejects over-limit, mismatched, corrupt and tagged images before dispatch", async () => {
  const device = await paired();
  const jpeg = await fixture().jpeg().toBuffer();
  for (const image of [jpeg, png.subarray(0, 25), Buffer.from("text"),
    await fixture(8193, 1).png().toBuffer(), await fixture(3000, 3000).png().toBuffer(),
    await fixture().withMetadata().png().toBuffer()]) {
    expect((await request(device, image)()).status).toBe(400);
  }
  // Send just the headers. The server must reject before reading a single
  // image byte, without racing the client writing a large body on a closed socket.
  const oversized = httpRequest(base + "/v1/scan", {
    method: "POST", headers: { "content-length": maxBytes + 1 }
  });
  const response = once(oversized, "response");
  oversized.flushHeaders();
  const [denied] = await response;
  denied.resume();
  expect(denied.statusCode).toBe(413);
  unused();
  expect((await request(device, jpeg, 1, "image/jpeg")()).status).toBe(200);
});

function insertSegment(jpeg: Buffer, segment: Buffer) {
  return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

const rejectedJpegs: [string, (jpeg: Buffer, other: Buffer) => Buffer][] = [
  ["a second JPEG", (jpeg, other) => Buffer.concat([jpeg, other])],
  ["trailing data", jpeg => Buffer.concat([jpeg, Buffer.from("extra")])],
  ["trailing data and a second end marker", jpeg => Buffer.concat([jpeg, Buffer.from("extra"), jpeg.subarray(-2)])],
  ["no end marker", jpeg => jpeg.subarray(0, -2)],
  ["an embedded application payload", (jpeg, other) => insertSegment(jpeg, Buffer.concat([
    Buffer.from([0xff, 0xef, (other.length + 2) >> 8, (other.length + 2) & 255]), other
  ]))],
  ["a JFIF thumbnail", jpeg => insertSegment(jpeg, Buffer.from("ffe000134a46494600010100000100010101ffffff", "hex"))],
  ["a malformed segment", jpeg => insertSegment(jpeg, Buffer.from([0xff, 0xdb, 0xff, 0xff]))]
];

it.each(rejectedJpegs)("R7 rejects JPEG with %s before charging", async (_, makeImage) => {
  const device = await paired();
  const image = makeImage(await fixture().jpeg().toBuffer(), await fixture(7, 2).jpeg().toBuffer());
  const response = await request(device, image, 2, "image/jpeg")();
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "unavailable" });
  unused();
});

it.each([false, true])("R7 sends exactly the approved JPEG bytes once (progressive=%s)", async progressive => {
  const raw = { width: 63, height: 65, channels: 3 } as const;
  const pixels = Buffer.from(Array.from({ length: raw.width * raw.height * raw.channels }, (_, i) => i * 47 % 251));
  const encoded = await sharp(pixels, { raw }).jpeg({ progressive }).toBuffer();
  // FF D9 inside a length-delimited JFIF density field is not an end marker.
  const jpeg = insertSegment(encoded, Buffer.from("ffe000104a46494600010100ffd900010000", "hex"));
  const device = await paired();
  let received: string | undefined;
  fake.mockImplementationOnce(async bytes => {
    received = digest(bytes);
    return valid;
  });
  const post = request(device, jpeg, 2, "image/jpeg");
  expect((await post()).status).toBe(200);
  expect(received).toBe(digest(jpeg));
  expect(fake).toHaveBeenCalledOnce();
  expect(fake.mock.calls[0][0]).toEqual(Buffer.alloc(jpeg.length));
});

it("R7 drops expired records independently from monthly totals and blocks expired signed replay", async () => {
  const post = request(await paired());
  expect((await post()).status).toBe(200);
  now += 30 * 86_400_000;
  expect((await post()).status).toBe(403);
  expect(service.inspect()).toEqual({ records: [], totals: [[2027 * 12, 10_000]] });
  now = Date.UTC(2028, 0, 1);
  expect(service.inspect().totals).toEqual([]);
  expect(fake).toHaveBeenCalledOnce();
});

it("R7 throttles even invalid routes and recovers after the window", async () => {
  for (let i = 0; i < 60; i++) await fetch(base + "/missing");
  expect((await fetch(base + "/missing")).status).toBe(429);
  now += 60_000;
  expect((await fetch(base + "/missing")).status).toBe(404);
  unused();
});

it("R2/R7 keeps the simulated monthly ceiling independent of scan expiry and UTC rollover", async () => {
  const device = await paired();
  for (let i = 0; i < 100; i++) {
    now += 2000;
    expect((await request(device)()).status).toBe(200);
  }
  now += 30 * 86400000;
  expect(service.inspect().records).toHaveLength(0);
  expect((await request(device)()).status).toBe(429);
  expect(fake).toHaveBeenCalledTimes(100);
  now = Date.UTC(2027, 1, 1);
  expect((await request(device)()).status).toBe(200);
  expect(service.inspect().totals.map(([, sum]) => sum)).toEqual([1_000_000, 10_000]);
});

it("R6 rejects a replacement key under an old id and requires fresh enrollment", async () => {
  const device = await paired();
  const replacement = keyPair();
  const p = {
    device, attempts: "1", type: "image/png", digest: digest(png),
    scan: randomBytes(24).toString("base64url"), issued: String(now)
  };
  const post = (id: string) => fetch(base + "/v1/scan", {
    method: "POST", body: new Uint8Array(png), headers: {
      "x-device": id, "x-scan": p.scan, "x-issued": p.issued, "x-attempts": p.attempts,
      "content-type": p.type, "x-digest": p.digest,
      "x-signature": signature(scanMessage({ ...p, device: id }), replacement)
    }
  });
  expect((await post(device)).status).toBe(403);
  unused();
  access.admin.revoke(owner, device);
  const enrollment = await enroll(access.admin.issue(owner), replacement);
  const newId = (await enrollment.json() as { device: string }).device;
  expect(newId).not.toBe(device);
  expect((await post(newId)).status).toBe(200);
});
