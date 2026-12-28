import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleExtractor } from "../server/extraction.js";
import { classifyScan, readScanResponse } from "../shared/automatic-scan.js";
import { applyCurrencyPreference, confirmCurrency, needsCurrencyReview } from "../shared/currency.js";
import { calculateReceipt, createEmptyDraft, createUuid } from "../shared/receipt.js";
import { parsePastedReceiptJson } from "../shared/receipt-import.js";
import { confirmedReceiptError } from "../shared/receipt-validation.js";
import { replaceReceiptItems, reviewWarnings, updateReceiptItem } from "../shared/receipt-edit.js";
import { openDatabase } from "../server/database.js";
import { getReceipt, saveReceipt, storePendingExtraction } from "../server/repository.js";

afterEach(() => vi.unstubAllGlobals());

const item = { rawName: "PRINTED", lineTotalMinor: 399 };
const receipt = { currency: "EUR", totalMinor: 399, items: [item] };
const content = (value: unknown) => classifyScan({ kind: "content", content: JSON.stringify(value) });
const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
const extract = () => extractor.extract(Buffer.from("test"), "image/png");

describe("automatic scans (V1–V2)", () => {
  it.each([{}, { weather: "sunny" }, { merchantName: "Shop" }, { items: [{ rawName: "  " }] },
    { ...receipt, totalMinor: "399" }, { ...receipt, items: [null] }, [], null,
    { totalMinor: 0, adjustments: [1, 2].map(() => ({ type: "tax", amountMinor: Number.MAX_SAFE_INTEGER })) }
  ])("rejects invalid or empty content %j", (value) => {
    expect(content(value)).toEqual({ kind: "invalid", retryCandidate: true });
  });

  it.each([{ totalMinor: 0 }, { items: [{ rawName: "A", normalizedName: null }] }, { items: [{ normalizedName: "Tea" }] },
    { items: [{ lineTotalMinor: 0 }] }, receipt
  ])("requires review even for valid content %j", (value) => {
    expect(content(value)).toMatchObject({ kind: "review", retryCandidate: false, rawResult: value });
  });

  it("does not repair model content or make calls while classifying", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const repaired = '```json\n{&#x20;"totalMinor":0}\n```';
    expect(parsePastedReceiptJson(repaired).draft.totalMinor).toBe(0);
    expect(parsePastedReceiptJson("{}").draft.items).toEqual([]);
    for (const value of ["", "{", repaired]) {
      expect(classifyScan({ kind: "content", content: value })).toEqual({ kind: "malformed", retryCandidate: true });
    }
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["refused", { choices: [{ message: { refusal: "private", content: "{" } }] }],
    ["refused", { choices: [{ finish_reason: "content_filter", message: { content: "{}" } }] }],
    ["unreadable", { choices: [{ message: { status: "unreadable", content: "{" } }] }],
    ["unreadable", { choices: [{ message: { content: '{"status":"unreadable","totalMinor":10}' } }] }],
    ["provider", { error: "private", choices: [{ message: { content: "{" } }] }],
    ["provider", { choices: [{ finish_reason: "error", message: { content: "{" } }] }],
    ["provider", {}], ["provider", { choices: [{ message: {} }] }],
    ["malformed", { choices: [{ message: { content: "private" } }] }],
    ["invalid", { choices: [{ message: { content: "{}" } }] }]
  ] as const)("classifies %s with exactly one fake request", async (kind, payload) => {
    const request = vi.fn(async () => Response.json(payload));
    vi.stubGlobal("fetch", request);
    await expect(extract()).rejects.toMatchObject({ failure: { kind,
      retryCandidate: kind === "malformed" || kind === "invalid" }, message: expect.not.stringContaining("private") });
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([
    ["timeout", () => { throw new DOMException("private", "TimeoutError"); }],
    ["transport", () => { throw new TypeError("private"); }],
    ["provider", () => new Response("private", { status: 401 })],
    ["provider", () => new Response("private")]
  ] as const)("never retries or exposes a %s error", async (kind, respond) => {
    const request = vi.fn(async () => respond());
    vi.stubGlobal("fetch", request);
    await expect(extract()).rejects.toMatchObject({ failure: { kind, retryCandidate: false },
      message: expect.not.stringContaining("private") });
    expect(request).toHaveBeenCalledOnce();
  });
});

describe("review and device checks (V3–V4)", () => {
  it("keeps amount warnings with the printed line through removal, undo, sorted reopen and correction", () => {
    const input = { ...receipt, items: [
      { rawName: "A", lineNumber: 2, lineTotalMinor: 100 }, { rawName: "B", lineNumber: 1, lineTotalMinor: 299 }
    ], fieldSources: { " items[0].LineTotalMinor ": " UNCERTAIN ", "items[0].lineTotalMinor": "extracted",
      " /TotalMinor ": "uncertain" } };
    const result = content(input);
    if (result.kind !== "review") throw Error(result.kind);
    const { draft } = result;
    const removed = replaceReceiptItems(draft, [draft.items[1]]);
    expect(reviewWarnings(removed)).toEqual(new Set(["totalMinor"]));
    const restored = replaceReceiptItems(removed, draft.items, draft);
    expect(reviewWarnings(restored)).toEqual(new Set(["totalMinor", "items[0].lineTotalMinor"]));
    const db = openDatabase(":memory:");
    try {
      const extractionId = createUuid();
      storePendingExtraction(db, { id: extractionId, provider: "fixture", model: "fake", status: "completed",
        rawResult: result.rawResult, uncertaintyFields: draft.uncertaintyFields, validationErrors: [] });
      const id = saveReceipt(db, { draft: restored, attachment: null, clientMutationId: createUuid(), status: "draft", extractionId });
      const reopened = getReceipt(db, id)!;
      expect(reopened.extractions[0].rawResult).toEqual(input);
      expect(reopened.draft.items[1].id).toBe(draft.items[0].id);
      expect(reviewWarnings(reopened.draft)).toEqual(new Set(["totalMinor", "items[1].lineTotalMinor"]));
      const corrected = updateReceiptItem(reopened.draft, { ...reopened.draft.items[1], lineTotalMinor: 101 });
      expect(reviewWarnings(corrected)).toEqual(new Set(["totalMinor"]));
      expect(corrected.totalMinor).toBe(399);
      expect(corrected.items[0]).toEqual(draft.items[1]);
    } finally {
      db.close();
    }
  });

  it("keeps amount warnings visible even when both stored warning lists are full", () => {
    const result = content({ ...receipt, items: [{ ...item, uncertainties: Array.from({ length: 20 }, (_, i) => "note" + i) }],
      uncertaintyFields: Array.from({ length: 100 }, (_, i) => "field" + i),
      fieldSources: { "items[0].lineTotalMinor": "uncertain", totalMinor: "uncertain" } });
    if (result.kind !== "review") throw Error(result.kind);
    const warnings = reviewWarnings(result.draft);
    expect(warnings.size).toBe(102);
    expect(warnings.has("items[0].lineTotalMinor")).toBe(true);
    expect(warnings.has("totalMinor")).toBe(true);
  });

  it.each([undefined, "ZZZ", "XXX", "JPY", "KWD", "EURx"])("withholds confirmation for %j", (currency) => {
    const result = content({ ...receipt, currency });
    if (result.kind !== "review") throw Error(result.kind);
    expect(result.retryCandidate).toBe(false);
    expect(confirmedReceiptError("draft", result.draft)).toBeNull();
    expect(confirmedReceiptError("confirmed", result.draft)).toContain("Währung");
    if (currency === "ZZZ") expect(applyCurrencyPreference(result.draft, "CAD").currency).toBe("ZZZ");
    expect(confirmedReceiptError("confirmed", confirmCurrency(result.draft, "CHF"))).toBeNull();
  });

  it.each(["user_entered", "guessed", "UNCERTAIN"])("never trusts a currency claim of %s", (source) => {
    const result = content({ ...receipt, fieldSources: { currency: source } });
    if (result.kind !== "review") throw Error(result.kind);
    expect(needsCurrencyReview(result.draft)).toBe(true);
    expect(result.rawResult).toMatchObject({ fieldSources: { currency: source } });
  });

  it("surfaces uncertain prices and preserves the printed one-cent discrepancy", () => {
    const result = content({ ...receipt, totalMinor: 400, uncertaintyFields: ["/items/0/lineTotalMinor"],
      fieldSources: { "/currency": "uncertain", currency: "user_entered", "items.0.unitPriceMinor": "uncertain" },
      items: [{ ...item, unitPriceMinor: 399, verified: true, excluded: true }] });
    if (result.kind !== "review") throw Error(result.kind);
    expect(result.draft.items[0]).toMatchObject({ ...item, verified: false, excluded: false,
      uncertainties: expect.arrayContaining(["unitPriceMinor", "lineTotalMinor"]) });
    expect(result.draft.totalMinor).toBe(400);
    expect(needsCurrencyReview(result.draft)).toBe(true);
    const reviewed = confirmCurrency(result.draft, "EUR");
    expect(needsCurrencyReview(reviewed)).toBe(false);
    expect(calculateReceipt(reviewed)).toMatchObject({ calculatedTotalMinor: 399, isBalanced: false });
    expect(confirmedReceiptError("confirmed", reviewed)).toContain("Entwurf");
    expect(result.retryCandidate).toBe(false);
  });

  it.each([50, 40])("counts the net item, discount, deposit and fee once, coupon %i", (coupon) => {
    const input = { ...receipt, totalMinor: 379, items: [{ ...item, discountMinor: 20, verified: true }],
      receiptDiscountMinor: 50, discountConfirmation: { receiptMinor: 50, adjustmentsMinor: coupon },
      adjustments: [{ type: "receipt_discount", amountMinor: coupon }, { type: "deposit", amountMinor: 25 },
        { type: "fee", amountMinor: 5 }] };
    const result = content(input);
    if (result.kind !== "review") throw Error(result.kind);
    expect(result.rawResult).toEqual(input);
    expect(result.draft.items[0].verified).toBe(false);
    expect(calculateReceipt(result.draft)).toMatchObject({ isBalanced: coupon === 50, discountNeedsReview: coupon !== 50 });
    expect(calculateReceipt(result.draft).calculatedTotalMinor).toBe(coupon === 50 ? 379 : null);
  });

  it("validates the service draft on the device without losing IDs or accepting review decisions", () => {
    const result = content(receipt);
    if (result.kind !== "review") throw Error(result.kind);
    const envelope = { attachment: null, extraction: { id: createUuid(), model: null, provider: "fake",
      status: "completed", disclosure: "", duplicateReceiptId: null } };
    for (const draft of [createEmptyDraft(), { ...result.draft, totalMinor: "0" }]) {
      expect(() => readScanResponse({ ...envelope, draft })).toThrow(/ungültig/);
    }
    const forged = { ...result.draft, items: [{ ...result.draft.items[0], verified: true, excluded: true }],
      taxConfirmation: { receiptMinor: 0, adjustmentsMinor: 1 } };
    expect(readScanResponse({ ...envelope, draft: forged }).draft).toEqual(result.draft);
    const failed = { ...envelope.extraction, status: "failed", failure: "refused" };
    expect(readScanResponse({ ...envelope, extraction: failed, draft: forged }).draft).toEqual(createEmptyDraft());
  });
});
