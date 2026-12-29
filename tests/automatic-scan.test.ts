import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenAICompatibleExtractor } from "../server/extraction.js";
import { classifyScan, readScanResponse } from "../shared/automatic-scan.js";
import { applyCurrencyPreference, confirmCurrency, needsCurrencyReview } from "../shared/currency.js";
import { calculateReceipt, createEmptyDraft, createUuid } from "../shared/receipt.js";
import { parsePastedReceiptJson } from "../shared/receipt-import.js";
import { confirmedReceiptError } from "../shared/receipt-validation.js";
import { replaceReceiptItems, reviewWarnings, setTaxTreatment, updateReceiptItem } from "../shared/receipt-edit.js";
import { openDatabase } from "../server/database.js";
import { getReceipt, saveReceipt, storePendingExtraction } from "../server/repository.js";

afterEach(() => vi.unstubAllGlobals());

const item = { rawName: "PRINTED", lineTotalMinor: 399 };
const receipt = { currency: "EUR", totalMinor: 399, items: [item] };
const content = (value: unknown) => classifyScan({ kind: "content", content: JSON.stringify(value) });
const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
const extract = () => extractor.extract(Buffer.from("test"), "image/png");

describe("automatic scans (V1–V2)", () => {
  it.each(["{", JSON.stringify(receipt)])("rejects multiple choices regardless of order with %s", async (body) => {
    const first = { message: { content: body } };
    for (const other of [
      { message: { refusal: "private" } },
      { message: { status: "unreadable" } },
      { finish_reason: "content_filter" },
      { message: { content: JSON.stringify(receipt) } }
    ]) {
      for (const choices of [[first, other], [other, first]]) {
        const request = vi.fn(async () => Response.json({ choices }));
        vi.stubGlobal("fetch", request);
        await expect(extract()).rejects.toMatchObject({ failure: { kind: "provider", retryCandidate: false } });
        expect(request).toHaveBeenCalledOnce();
      }
    }
  });

  it.each([
    [" REFUSED ", "refused"],
    ["\tUnReAdAbLe\n", "unreadable"]
  ])("honors %j in both the provider message and model output", async (status, kind) => {
    for (const body of ["{", "{}", JSON.stringify(receipt)]) {
      const request = vi.fn(async () => Response.json({ choices: [{ message: { status, content: body } }] }));
      vi.stubGlobal("fetch", request);
      const failure = { kind, retryCandidate: false };
      expect(content({ ...receipt, status })).toEqual(failure);
      await expect(extract()).rejects.toMatchObject({ failure });
      expect(request).toHaveBeenCalledOnce();
    }
  });

  it("keeps a provider refusal ahead of unreadable input and ignores status-like receipt text", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { refusal: "private", status: " UNREADABLE " } }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { status: "ok",
        content: JSON.stringify({ ...receipt, merchantName: "REFUSED" }) } }] }));
    vi.stubGlobal("fetch", request);
    await expect(extract()).rejects.toMatchObject({ failure: { kind: "refused", retryCandidate: false } });
    await expect(extract()).resolves.toMatchObject({ draft: { merchantName: "REFUSED" } });
    expect(request).toHaveBeenCalledTimes(2);
  });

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
    ["provider", {}], ["provider", { choices: [] }], ["provider", { choices: [{ message: {} }] }],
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
  const envelope = { attachment: null, extraction: { id: createUuid(), model: null, provider: "fake",
    status: "completed", disclosure: "", duplicateReceiptId: null } };

  const taxed = { ...receipt, taxTotalMinor: 19, taxTreatment: "included" };
  it.each([
    { fieldSources: { taxTreatment: "extracted", "/TaxTreatment": "uncertain" } },
    { fieldSources: { " /TAXTREATMENT ": "user_entered", taxTreatment: "extracted" } },
    { fieldSources: { " TaxTreatment ": "estimated" } },
    { uncertaintyFields: [" /TaxTreatment "] }
  ])("requires a local tax choice for %j on both boundaries", (evidence) => {
    const raw = { ...taxed, ...evidence };
    const result = content(raw);
    const clean = content(taxed);
    if (result.kind !== "review" || clean.kind !== "review") throw Error("Expected review");
    const direct = { ...clean.draft, ...evidence };
    const original = structuredClone(direct);
    for (const draft of [result.draft, readScanResponse({ ...envelope, draft: result.draft }).draft,
      readScanResponse({ ...envelope, draft: direct }).draft]) {
      expect(draft).toMatchObject({ taxTreatment: "unknown", totalMinor: 399, taxTotalMinor: 19 });
      expect(calculateReceipt(draft).calculatedTotalMinor).toBeNull();
      expect(confirmedReceiptError("confirmed", draft)).toContain("Steuer");
      expect(confirmedReceiptError("draft", draft)).toBeNull();
      const corrected = setTaxTreatment(draft, "included");
      expect(confirmedReceiptError("confirmed", corrected)).toBeNull();
      expect(corrected.uncertaintyFields).toEqual([]);
      expect(Object.keys(corrected.fieldSources).filter((key) => /taxTreatment/i.test(key))).toEqual(["taxTreatment"]);
    }
    expect(direct).toEqual(original);
    expect(result.rawResult).toEqual(raw);
  });

  it("accepts matching printed tax claims without changing a balanced receipt", () => {
    const fieldSources = { " /TAXTREATMENT ": " EXTRACTED ", taxTreatment: "extracted" };
    const result = content({ ...taxed, fieldSources });
    if (result.kind !== "review") throw Error(result.kind);
    const direct = readScanResponse({ ...envelope, draft: { ...result.draft, fieldSources } });
    for (const draft of [result.draft, direct.draft]) {
      expect(draft.taxTreatment).toBe("included");
      expect(confirmedReceiptError("confirmed", draft)).toBeNull();
    }
  });

  it("retains a disputed treatment through draft save and reopen until a local choice", () => {
    const result = content(taxed);
    if (result.kind !== "review") throw Error(result.kind);
    const { draft } = readScanResponse({ ...envelope, draft: { ...result.draft, uncertaintyFields: [" /TaxTreatment "] } });
    const db = openDatabase(":memory:");
    try {
      const input = { draft, attachment: null, extractionId: null, clientMutationId: createUuid() };
      expect(() => saveReceipt(db, { ...input, status: "confirmed" })).toThrow(/Steuer/);
      const id = saveReceipt(db, { ...input, status: "draft" });
      const reopened = getReceipt(db, id)!;
      expect(reopened.draft.taxTreatment).toBe("unknown");
      expect(confirmedReceiptError("confirmed", reopened.draft)).toContain("Steuer");
      expect(confirmedReceiptError("confirmed", setTaxTreatment(reopened.draft, "included"))).toBeNull();
    } finally {
      db.close();
    }
  });

  it.each(["items", "adjustments"] as const)("rejects duplicate %s IDs before review, preserving distinct rows", (group) => {
    const id = "abcdefab-1234-4123-8123-abcdefabcdef";
    const result = content({ ...receipt, items: [{ ...item, id }, { ...item, id, lineTotalMinor: 0 }],
      adjustments: [{ type: "fee", amountMinor: 0, id }, { type: "fee", amountMinor: 0, id }] });
    if (result.kind !== "review") throw Error(result.kind);
    const draft = result.draft;
    const rows = draft[group];
    expect(rows[0].id).not.toBe(rows[1].id);
    for (const second of [id, id.toUpperCase()]) {
      const duplicate = { ...draft, [group]: [{ ...rows[0], id }, { ...rows[1], id: second }] };
      expect(() => readScanResponse({ ...envelope, draft: duplicate })).toThrow(/ungültig/);
    }
    const valid = readScanResponse({ ...envelope, draft }).draft;
    expect(valid).toEqual(draft);
    const changed = updateReceiptItem(valid, { ...valid.items[1], rawName: "Edited" });
    expect(changed.items.map((row) => row.rawName)).toEqual(["PRINTED", "Edited"]);
    const db = openDatabase(":memory:");
    try {
      const saved = saveReceipt(db, { draft: changed, attachment: null, extractionId: null,
        clientMutationId: createUuid(), status: "confirmed" });
      const reopened = getReceipt(db, saved)!;
      expect(reopened.draft[group].map((row) => row.id)).toEqual(rows.map((row) => row.id));
    } finally {
      db.close();
    }
  });

  it.each(["estimated", "guessed", "USER_ENTERED", "user_entered", "derived", "not_applicable",
    "future-source-39", "", null, undefined])("requires review for untrusted amount source %j", (source) => {
    const input = { ...receipt, fieldSources: { totalMinor: source, "items[0].lineTotalMinor": source } };
    const result = content(input);
    if (result.kind !== "review") throw Error(result.kind);
    expect(result.retryCandidate).toBe(false);
    expect(result.rawResult).toEqual(JSON.parse(JSON.stringify(input)));
    const direct = readScanResponse({ ...envelope, draft: { ...result.draft,
      fieldSources: source === undefined ? {} : input.fieldSources,
      items: [{ ...result.draft.items[0], uncertainties: [] }] } });
    for (const draft of [result.draft, readScanResponse({ ...envelope, draft: result.draft }).draft, direct.draft]) {
      expect(reviewWarnings(draft)).toEqual(new Set(["totalMinor", "items[0].lineTotalMinor"]));
      expect(draft.fieldSources).toMatchObject({ totalMinor: "uncertain", "items[0].lineTotalMinor": "uncertain" });
      expect(draft.totalMinor).toBe(399);
      expect(draft.items[0]).toMatchObject({ ...item, verified: false, source: "uncertain" });
      expect(confirmedReceiptError("confirmed", draft)).toBeNull();
    }
  });

  it.each([true, false])("lets conflicting source aliases override a printed claim in either order (reverse=%s)", (reverse) => {
    const pairs = [["totalMinor", "extracted"], [" /TOTALMINOR ", "estimated"],
      ["items[0].lineTotalMinor", "guessed"], ["/items/0/lineTotalMinor", "extracted"]];
    const result = content({ ...receipt, fieldSources: Object.fromEntries(reverse ? pairs.reverse() : pairs) });
    if (result.kind !== "review") throw Error(result.kind);
    expect(reviewWarnings(result.draft)).toEqual(new Set(["totalMinor", "items[0].lineTotalMinor"]));
  });

  it("accepts explicit printed amounts, including zero, and leaves free-form clipboard evidence alone", () => {
    const input = { ...receipt, receiptDiscountMinor: 0, fieldSources: { "/totalMinor": " EXTRACTED ",
      receiptDiscountMinor: "extracted", "items.0.lineTotalMinor": "extracted" } };
    const result = content(input);
    if (result.kind !== "review") throw Error(result.kind);
    expect(reviewWarnings(result.draft).size).toBe(0);
    expect(reviewWarnings(readScanResponse({ ...envelope, draft: result.draft }).draft).size).toBe(0);
    const pasted = parsePastedReceiptJson(JSON.stringify({ ...receipt, fieldSources: { totalMinor: "TOTAL 3,99" } }));
    expect(pasted.draft.fieldSources.totalMinor).toBe("extracted");
    expect(reviewWarnings(pasted.draft).size).toBe(0);
  });

  it("keeps explicit warnings over printed claims, even when normalization fills the item warning list", () => {
    const result = content({ ...receipt, items: [{ ...item, quantity: "-1", uncertainties: [
      ...Array.from({ length: 19 }, (_, i) => "note" + i), "LineTotalMinor"
    ] }], fieldSources: { totalMinor: "extracted", "items[0].lineTotalMinor": "extracted" },
      uncertaintyFields: ["/totalMinor"] });
    if (result.kind !== "review") throw Error(result.kind);
    expect(result.draft.fieldSources).toMatchObject({ totalMinor: "uncertain", "items[0].lineTotalMinor": "uncertain" });
    expect(reviewWarnings(result.draft).has("items[0].lineTotalMinor")).toBe(true);
  });

  it("tracks all present amounts including tax rows, fees and informational item discounts", () => {
    const result = content({ ...receipt, subtotalMinor: 399, receiptDiscountMinor: 0,
      items: [{ ...item, unitPriceMinor: 399, discountMinor: 0, taxMinor: 19 }],
      adjustments: [{ type: "tax", amountMinor: 19 }, { type: "fee", amountMinor: 3 }],
      fieldSources: { totalMinor: "extracted", "items[0].lineTotalMinor": "extracted",
        "adjustments[0].amountMinor": "guessed", "adjustments[1].amountMinor": "extracted" } });
    if (result.kind !== "review") throw Error(result.kind);
    const warnings = new Set(["subtotalMinor", "receiptDiscountMinor", "taxTotalMinor",
      "items[0].unitPriceMinor", "items[0].discountMinor", "items[0].taxMinor"]);
    expect(reviewWarnings(result.draft)).toEqual(warnings);
    expect(reviewWarnings(readScanResponse({ ...envelope, draft: result.draft }).draft)).toEqual(warnings);
  });

  it("keeps amount warnings with the printed line through removal, undo, sorted reopen and correction", () => {
    const input = { ...receipt, items: [
      { rawName: "A", lineNumber: 2, lineTotalMinor: 100 }, { rawName: "B", lineNumber: 1, lineTotalMinor: 299 }
    ], fieldSources: { " items[0].LineTotalMinor ": " UNCERTAIN ", "items[0].lineTotalMinor": "extracted",
      " /TotalMinor ": "uncertain", "items[1].lineTotalMinor": "extracted" } };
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

  it("accepts a trimmed mixed-case ASCII currency without changing the raw evidence", () => {
    const input = { ...receipt, currency: " eUr " };
    expect(content(input)).toMatchObject({ kind: "review", draft: { currency: "EUR" }, rawResult: input });
    expect(parsePastedReceiptJson(JSON.stringify(input))).toMatchObject({ draft: { currency: "EUR" }, rawResult: input });
  });

  it.each(["ßP", "uſd", "ınr"])("checks ASCII before uppercasing %s on both import paths", (currency) => {
    const input = { ...receipt, currency };
    const result = content(input);
    if (result.kind !== "review") throw Error(result.kind);
    for (const imported of [result, parsePastedReceiptJson(JSON.stringify(input))]) {
      expect(imported.rawResult).toEqual(input);
      expect(imported.draft.currency).toBe("XXX");
      const suggested = applyCurrencyPreference(imported.draft, "EUR");
      expect(confirmedReceiptError("draft", suggested)).toBeNull();
      expect(confirmedReceiptError("confirmed", suggested)).toContain("Währung");
      expect(confirmedReceiptError("confirmed", confirmCurrency(suggested, "EUR"))).toBeNull();
    }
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
