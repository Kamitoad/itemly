import { z, ZodError } from "zod";
import { isCurrencyPath, isKnownCurrency } from "./currency.js";
import { itemAmounts, normalizeAmountPath, receiptAmounts, reviewWarnings } from "./receipt-edit.js";
import {
  importedReceiptSchema, isTaxTreatmentPath, normalizeImportedReceipt, printedSource,
  resolveImportedTaxTreatment, type ImportedReceipt
} from "./receipt-import.js";
import { createEmptyDraft, extractionResponseSchema, receiptDraftSchema, type ExtractionResponse, type ReceiptDraft, type ScanFailure } from "./receipt.js";
import { parseScanJson } from "./scan-json.js";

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

function uniqueIds(rows: { id: string }[]): boolean {
  return new Set(rows.map((row) => row.id.toLowerCase())).size === rows.length;
}

function isReviewable(draft: ReceiptDraft): boolean {
  // Editing and storage both rely on stable IDs within each collection.
  if (!uniqueIds(draft.items) || !uniqueIds(draft.adjustments)) return false;
  return draft.totalMinor !== null || draft.items.some((item) =>
    item.rawName?.trim() || item.normalizedName.trim() || item.lineTotalMinor !== null);
}

// Resolve aliases before the clipboard normalizer can turn free-form evidence
// into "extracted". Only explicit, unanimous printed evidence is trusted.
function automaticEvidencePath(path: string): string | undefined {
  if (isTaxTreatmentPath(path)) return "taxTreatment";
  const normalized = path.trim().replace(/^\//, "");
  const total = receiptAmounts.find((key) => key.toLowerCase() === normalized.toLowerCase());
  if (total) return total;
  const row = /^(items|adjustments)(?:\[(\d+)\]\.|\.(\d+)\.|\/(\d+)\/)([a-z]+)$/i.exec(normalized);
  if (!row) return;
  const group = row[1].toLowerCase();
  const keys = group === "items" ? itemAmounts : ["amountMinor"];
  const key = keys.find((name) => name.toLowerCase() === row[5].toLowerCase());
  const index = (row[2] ?? row[3] ?? row[4]).replace(/^0+(?=\d)/, "");
  if (key) return `${group}[${index}].${key}`;
}

const automaticSources = z.record(z.string(), z.unknown()).transform((sources) => {
  const result: Record<string, unknown> = Object.create(null);
  for (const [path, source] of Object.entries(sources)) {
    const key = automaticEvidencePath(path);
    if (!key) result[path] = source;
    else if (result[key] !== "uncertain") {
      result[key] = printedSource(source);
    }
  }
  return result;
});

const modelReceipt = importedReceiptSchema.extend({
  fieldSources: automaticSources.optional().pipe(importedReceiptSchema.shape.fieldSources)
});
const serviceResponse = extractionResponseSchema.extend({
  draft: receiptDraftSchema.extend({ fieldSources: automaticSources.pipe(receiptDraftSchema.shape.fieldSources) })
});

function checkFieldSources(receipt: ImportedReceipt | ReceiptDraft) {
  const sources = receipt.fieldSources;
  function check(path: string, value: number | null) {
    if (value !== null && sources[path] !== "extracted") sources[path] = "uncertain";
  }
  for (const key of receiptAmounts) check(key, receipt[key]);
  receipt.items.forEach((item, index) => {
    const warnings = item.uncertainties.map(normalizeAmountPath);
    for (const key of itemAmounts) {
      const path = `items[${index}].${key}`;
      check(path, item[key]);
      if (warnings.includes(key)) sources[path] = "uncertain";
    }
  });
  receipt.adjustments.forEach((row, index) => check(`adjustments[${index}].amountMinor`, row.amountMinor));
  receipt.uncertaintyFields = receipt.uncertaintyFields.map((path) => {
    const key = automaticEvidencePath(path);
    if (key) sources[key] = "uncertain";
    return key ?? path;
  });
}

// Normalization folds tax rows into the tax total. Move their warnings with
// them and shift the remaining source indices to match the resulting draft.
function remapTaxSources(receipt: ImportedReceipt) {
  let index = 0;
  const paths = new Map<string, string>();
  receipt.adjustments.forEach((row, original) => {
    const from = `adjustments[${original}].amountMinor`;
    const to = row.type.toLowerCase() === "tax" ? "taxTotalMinor" : `adjustments[${index++}].amountMinor`;
    if (from === to) return;
    paths.set(from, to);
    if (to !== "taxTotalMinor" || receipt.fieldSources[from] === "uncertain") {
      receipt.fieldSources[to] = receipt.fieldSources[from];
    }
    delete receipt.fieldSources[from];
  });
  receipt.uncertaintyFields = receipt.uncertaintyFields.map((path) => paths.get(path) ?? path);
}

// Both boundaries call this on a fresh, schema-checked draft. Keep item IDs
// intact, but never import a user's decisions from an automatic result.
function initializeReview(draft: ReceiptDraft) {
  checkFieldSources(draft);
  draft.taxTreatment = resolveImportedTaxTreatment(draft);
  delete draft.taxConfirmation;
  delete draft.discountConfirmation;
  for (const [path, source] of Object.entries(draft.fieldSources)) {
    if (source === "user_entered") draft.fieldSources[path] = "uncertain";
  }
  if (!isKnownCurrency(draft.currency)) draft.fieldSources.currency = "uncertain";
  const warnings = reviewWarnings(draft);
  draft.items.forEach((item, index) => {
    item.verified = false;
    item.excluded = false;
    delete item.reviewOnClear;
    for (const key of itemAmounts) {
      if (warnings.has(`items[${index}].${key}`) && !item.uncertainties.includes(key)
        && item.uncertainties.length < 20) item.uncertainties.push(key);
    }
    item.source = item.uncertainties.length ? "uncertain" : "extracted";
  });
}

// Eligibility is not authorization. This function never schedules a request.
export function classifyScan(input: ScanInput): ScanOutcome {
  if (input.kind !== "content") return { kind: input.kind, retryCandidate: false };
  const decoded = parseScanJson(input.content, "model");
  if (decoded.kind === "refused" || decoded.kind === "unreadable") {
    return { kind: decoded.kind, retryCandidate: false };
  }
  if (decoded.kind !== "json") return { kind: decoded.kind, retryCandidate: true };
  const rawResult = decoded.value;
  const parsed = modelReceipt.safeParse(rawResult);
  if (!parsed.success) return { kind: "invalid", retryCandidate: true };
  checkFieldSources(parsed.data);
  remapTaxSources(parsed.data);
  // Free-form evidence is allowed on paste. An automatic source cannot
  // turn a guess or a claimed user decision into a recognized currency.
  for (const [path, source] of Object.entries(parsed.data.fieldSources)) {
    if (isCurrencyPath(path) && source !== "extracted") {
      parsed.data.fieldSources[path] = "uncertain";
    }
  }
  try {
    const draft = normalizeImportedReceipt(parsed.data);
    if (!isReviewable(draft)) return { kind: "invalid", retryCandidate: true };
    initializeReview(draft);
    return { kind: "review", draft, rawResult, retryCandidate: false };
  } catch (error) {
    // Derived values (e.g. the sum of tax rows) must fit the draft schema too.
    if (!(error instanceof ZodError)) throw error;
    return { kind: "invalid", retryCandidate: true };
  }
}

export function readScanResponse(value: unknown): ExtractionResponse {
  const result = serviceResponse.safeParse(value);
  if (!result.success) throw new Error("Die Antwort des Dienstes ist ungültig.");
  const { draft, extraction } = result.data;
  if (extraction.status !== "completed") return { ...result.data, draft: createEmptyDraft() };
  if (extraction.failure || !isReviewable(draft)) throw new Error("Das Scanergebnis ist ungültig.");
  initializeReview(draft);
  return result.data;
}
