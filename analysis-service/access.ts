import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify, type KeyObject } from "node:crypto";

const minute = 60_000;
const random = () => randomBytes(24).toString("base64url");
const hash = (input: string | Buffer) => createHash("sha256").update(input).digest();

export function digest(input: Buffer) {
  return hash(input).toString("base64url");
}

export interface ScanProof {
  device: string;
  scan: string;
  issued: string;
  attempts: string;
  type: string;
  digest: string;
  signature: string;
}

// Fixed audience, method and policy. Changing the destination, model or disclosure
// requires a different audience and new consent. Only ASCII fields pass validation.
export function scanMessage(p: Omit<ScanProof, "signature">) {
  return ["itemly-simulation-v1", "POST /v1/scan", p.device, p.scan, p.issued,
    p.attempts, p.type, p.digest].join("\n");
}

export function enrollmentMessage(body: Buffer) {
  return "itemly-simulation-v1\nPOST /v1/pair\n" + digest(body);
}

function signed(key: KeyObject, message: string, signature: string) {
  if (!/^[\w-]{90,96}$/.test(signature)) return false;
  return verify("sha256", Buffer.from(message), key, Buffer.from(signature, "base64url"));
}

export function limiter(clock: () => number, limit: number) {
  let until = 0, count = 0;
  return () => {
    const now = clock();
    if (now >= until) {
      until = now + minute;
      count = 0;
    }
    return ++count <= limit;
  };
}

type Identity = { subject: string; mfaAt: number };
type Invitation = { id: string; verifier: Buffer; expires: number; failures: number };

// A single-process simulation. The identity verifier belongs to the separate
// admin host. No identity claims or admin commands are accepted over scan HTTP.
export function accessControl(clock: () => number, owner: string,
  verifyAdmin: (session: string) => Identity | undefined) {
  const devices = new Map<string, KeyObject>();
  const issueAllowed = limiter(clock, 3);
  const redeemAllowed = limiter(clock, 12);
  let pending: Invitation | undefined;
  let enabled = false;
  let generation = 0;
  let disabledAt = 0;

  function requireAdmin(session: string) {
    const identity = verifyAdmin(session);
    const age = identity && clock() - identity.mfaAt;
    if (!identity || !owner || identity.subject !== owner || typeof age !== "number" ||
        !Number.isFinite(identity.mfaAt) || age < 0 || age >= 5 * minute) throw new Error("Denied");
  }

  const admin = {
    issue(session: string) {
      requireAdmin(session);
      if (!issueAllowed() || devices.size >= 3) throw new Error("Denied");
      const secret = random();
      pending = { id: random(), verifier: hash(secret), expires: clock() + 10 * minute, failures: 0 };
      return pending.id + "." + secret;
    },
    revoke(session: string, device: string) {
      requireAdmin(session);
      devices.delete(device);
    },
    enable(session: string, value: boolean) {
      requireAdmin(session);
      enabled = value;
      if (!value) {
        pending = undefined;
        disabledAt = clock();
        generation++;
      }
    }
  };

  function enroll(body: Buffer, signature: string) {
    if (!enabled || !redeemAllowed() || !pending) return;
    if (clock() >= pending.expires) {
      pending = undefined;
      return;
    }
    // One invite at a time. Anyone knowing its public id gets at most five tries.
    const [id, secret, spki, ...extra] = body.toString("utf8").split(".");
    if (id !== pending.id) return;
    const invitation = pending;
    if (++invitation.failures >= 5) pending = undefined;
    if (extra.length || !secret || !spki || !timingSafeEqual(hash(secret), invitation.verifier)) return;
    const der = Buffer.from(spki, "base64url");
    const key = createPublicKey({ key: der, format: "der", type: "spki" });
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1" ||
        key.export({ type: "spki", format: "der" }).toString("base64url") !== spki ||
        !signed(key, enrollmentMessage(body), signature)) return;
    // Synchronous consume and seat claim. Replace together in one transaction
    // before supporting multiple processes.
    if (devices.size >= 3 || [...devices.values()].some(existing => existing.equals(key))) return;
    pending = undefined;
    const device = random();
    devices.set(device, key);
    return device;
  }

  function authorize(p: ScanProof) {
    const key = devices.get(p.device);
    if (!enabled || !key || !/^[\w-]{32}$/.test(p.scan) || !/^\d{13}$/.test(p.issued) ||
        !["1", "2"].includes(p.attempts) || !["image/jpeg", "image/png"].includes(p.type) ||
        !/^[\w-]{43}$/.test(p.digest) || !signed(key, scanMessage(p), p.signature)) return;
    const epoch = generation;
    const active = () => {
      const age = clock() - Number(p.issued);
      return enabled && epoch === generation && devices.get(p.device) === key &&
        Number(p.issued) > disabledAt && age >= 0 && age < minute;
    };
    return active() ? active : undefined;
  }
  return { admin, service: { enroll, authorize } };
}

export type Access = ReturnType<typeof accessControl>["service"];
