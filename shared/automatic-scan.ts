import { ZodError } from "zod";
import { isCurrencyPath, isKnownCurrency } from "./currency.js";
import { itemFieldPaths } from "./receipt-edit.js";
import { importedReceiptSchema, normalizeImportedReceipt } from "./receipt-import.js";
import { createEmptyDraft, extractionResponseSchema, type ExtractionResponse, type ReceiptDraft, type ScanFailure } from "./receipt.js";

type StopReason = Exclude<ScanFailure, "malformed" | "invalid">;
export type ScanInput = { kind: "content"; content: string } | { kind: StopReason };
export type FailedScan = { kind: StopReason; retryCandidate: false }
  | { kind: "malformed" | "invalid"; retryCandidate: true };
type ScanOutcome = FailedScan | { kind: "review"; draft: ReceiptDraft; rawResult: unknown; retryCandidate: false };

export const scanFailureMessages: Record<ScanFailure, string> = {
  malformed: "Die Antwort ist kein gültiges JSON.",
  invalid: "Die Antwort enthält keine verwertbaren Bondaten.",
  refused: "Der Dienst hat die Auswertung abgelehnt.",
  unreadable: "Der Bon ist nicht lesbar.",
  provider: "Der Dienst konnte den Bon nicht auswerten.",
  transport: "Die Verbindung zum Dienst ist fehlgeschlagen.",
  timeout: "Die Auswertung hat zu lange gedauert."
};

function hasEvidence(draft: ReceiptDraft): boolean {
  return draft.totalMinor !== null || draft.items.some((item) =>
    item.rawName?.trim() || item.normalizedName.trim() || item.lineTotalMinor !== null);
}

// Both boundaries call this on a fresh, schema-checked draft. Keep item IDs
// intact, but never import a user's decisions from an automatic result.
function initializeReview(draft: ReceiptDraft) {
  delete draft.taxConfirmation;
  delete draft.discountConfirmation;
  for (const [path, source] of Object.entries(draft.fieldSources)) {
    if (source === "user_entered") draft.fieldSources[path] = "uncertain";
  }
  if (!isKnownCurrency(draft.currency)) draft.fieldSources.currency = "uncertain";
  draft.items.forEach((item, index) => {
    item.verified = false;
    item.excluded = false;
    delete item.reviewOnClear;
    for (const key of ["unitPriceMinor", "lineTotalMinor"] as const) {
      const paths = itemFieldPaths(index, key);
      if (paths.some((path) => draft.uncertaintyFields.includes(path)
        || ["uncertain", "not_visible"].includes(draft.fieldSources[path]))) {
        if (!item.uncertainties.includes(key) && item.uncertainties.length < 20) item.uncertainties.push(key);
      }
    }
    item.source = item.uncertainties.length ? "uncertain" : "extracted";
  });
}

// Eligibility is not authorization. This function never schedules a request.
export function classifyScan(input: ScanInput): ScanOutcome {
  if (input.kind !== "content") return { kind: input.kind, retryCandidate: false };
  let rawResult: unknown;
  try {
    rawResult = JSON.parse(input.content);
  } catch {
    return { kind: "malformed", retryCandidate: true };
  }
  if (rawResult && typeof rawResult === "object" && "status" in rawResult) {
    if (rawResult.status === "unreadable" || rawResult.status === "refused") {
      return { kind: rawResult.status, retryCandidate: false };
    }
  }
  const parsed = importedReceiptSchema.safeParse(rawResult);
  if (!parsed.success) return { kind: "invalid", retryCandidate: true };
  // Free-form evidence is allowed on paste. An automatic source cannot
  // turn a guess or a claimed user decision into a recognized currency.
  for (const [path, source] of Object.entries(parsed.data.fieldSources)) {
    if (isCurrencyPath(path) && source !== "extracted") {
      parsed.data.fieldSources[path] = "uncertain";
    }
  }
  try {
    const draft = normalizeImportedReceipt(parsed.data);
    if (!hasEvidence(draft)) return { kind: "invalid", retryCandidate: true };
    initializeReview(draft);
    return { kind: "review", draft, rawResult, retryCandidate: false };
  } catch (error) {
    // Derived values (e.g. the sum of tax rows) must fit the draft schema too.
    if (!(error instanceof ZodError)) throw error;
    return { kind: "invalid", retryCandidate: true };
  }
}

export function readScanResponse(value: unknown): ExtractionResponse {
  const result = extractionResponseSchema.safeParse(value);
  if (!result.success) throw new Error("Die Antwort des Dienstes ist ungültig.");
  const { draft, extraction } = result.data;
  if (extraction.status !== "completed") return { ...result.data, draft: createEmptyDraft() };
  if (extraction.failure || !hasEvidence(draft)) throw new Error("Das Scanergebnis ist ungültig.");
  initializeReview(draft);
  return result.data;
}
