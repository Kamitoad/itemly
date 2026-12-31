import { classifyScan, type ScanInput } from "../shared/automatic-scan.js";
import { createUuid } from "../shared/receipt.js";
import type { AnalysisClient } from "../src/useReceiptCapture.js";

type Request = Parameters<AnalysisClient["analyze"]>[0];
type Reply = ScanInput | { kind: "credentials" };
type Limits = { perScan?: number; monthly?: number; retryAuthorized?: boolean };

// Each in-memory client represents one simulated month. One unit per provider
// attempt, independent of how many times the UI or a caller submits a scan.
export function offlineClient(script: (Reply | Promise<Reply>)[], limits: Limits = {}) {
  const { perScan = 2, monthly = 2, retryAuthorized = true } = limits;
  const scans = new Map<string, { file: File; result: Promise<unknown> }>();
  const attempts: Request[] = [];
  const outcomes: string[] = [];

  async function run(request: Request) {
    for (let index = 0; index < 2; index++) {
      request.signal.throwIfAborted();
      if (index >= perScan || attempts.length >= monthly) throw new Error("Budget exhausted");
      // Reserve synchronously, before a delayed response can let another scan spend this unit.
      const reply = script[attempts.length];
      attempts.push(request);
      if (!reply) throw new Error("Unexpected attempt");
      const input = await reply;
      if (input.kind === "credentials") throw new Error("Invalid credentials");
      const result = classifyScan(input);
      outcomes.push(result.kind);
      if (result.kind === "review") {
        return {
          draft: result.draft, rawResult: result.rawResult, attachment: null,
          extraction: {
            id: createUuid(), provider: "offline-fixture", model: "scripted", status: "completed",
            disclosure: "Lokale Simulation", duplicateReceiptId: null
          }
        };
      }
      if (!result.retryCandidate || !retryAuthorized || index === 1) throw new Error(result.kind);
    }
    throw new Error("Attempt limit exceeded");
  }

  const client: AnalysisClient = {
    async loadConfig() {
      return {
        extractionMode: "external", provider: "offline-fixture", recipient: "Testdienst", model: "scripted",
        disclosure: retryAuthorized
          ? "Nur Simulation. Bei ungültiger Antwort erlaubst du einen zweiten Versuch mit demselben Bild."
          : "Nur Simulation. Du erlaubst genau einen Versuch."
      };
    },
    analyze(request) {
      const prior = scans.get(request.scanId);
      if (prior) {
        if (prior.file !== request.file) return Promise.reject(new Error("Different photo"));
        return prior.result;
      }
      const result = run(request);
      scans.set(request.scanId, { file: request.file, result });
      return result;
    }
  };
  return { client, attempts, outcomes, scans };
}
