import { afterEach, describe, expect, it, vi } from "vitest";
import { ManualExtractor, OpenAICompatibleExtractor } from "../server/extraction.js";
import { parsePastedReceiptJson, ReceiptImportError } from "../shared/receipt-import.js";
import { calculateReceipt } from "../shared/receipt.js";
import { setTaxTreatment } from "../shared/receipt-edit.js";
import { confirmedReceiptError } from "../shared/receipt-validation.js";
import { needsCurrencyReview, UNKNOWN_CURRENCY } from "../shared/currency.js";

afterEach(() => vi.unstubAllGlobals());

describe("extraction adapters", () => {
  it("discloses only the configured recipient and fails closed on invalid endpoints", () => {
    expect(new OpenAICompatibleExtractor("fixture", "test", "https://user:pass@provider.invalid:8443/v1?key=private").recipient)
      .toBe("provider.invalid:8443");
    expect(new OpenAICompatibleExtractor("fixture", "test", "invalid").recipient).toBe("");
  });

  it.each(["UNCERTAIN", "derived ", "estimated", "user_entered", ""])("requires review of tax provenance %j on both imports", async (source) => {
    const content = JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], totalMinor: 418, taxTotalMinor: 19,
      taxTreatment: "additional", fieldSources: { taxTreatment: source }
    });
    const request = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
    vi.stubGlobal("fetch", request);
    const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
    for (const { draft, rawResult } of [parsePastedReceiptJson(content), await extractor.extract(Buffer.from("test"), "image/png")]) {
      expect(rawResult).toEqual(JSON.parse(content));
      expect(draft.taxTreatment).toBe("unknown");
      expect(confirmedReceiptError("confirmed", draft)).toContain("Steuer");
      expect(confirmedReceiptError("draft", draft)).toBeNull();
      expect(confirmedReceiptError("confirmed", setTaxTreatment(draft, "additional"))).toBeNull();
    }
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "error" }));
  });

  it.each([0, 17])("blocks conflicting tax rows despite a matching printed total and tax of %i", async (taxTotalMinor) => {
    const content = JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], totalMinor: 399, taxTotalMinor, taxTreatment: "included",
      adjustments: [{ type: "tax", amountMinor: 10 }, { type: "TAX", amountMinor: 9 }],
      taxConfirmation: { receiptMinor: taxTotalMinor, adjustmentsMinor: 19 }
    });
    const request = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
    vi.stubGlobal("fetch", request);
    const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
    for (const { draft, rawResult } of [parsePastedReceiptJson(content), await extractor.extract(Buffer.from("test"), "image/png")]) {
      expect(rawResult).toEqual(JSON.parse(content));
      expect(confirmedReceiptError("confirmed", draft)).toContain("Steuer");
      expect(confirmedReceiptError("draft", draft)).toBeNull();
      expect(draft).toMatchObject({ taxTotalMinor, taxRowsMinor: 19 });
      expect(calculateReceipt(draft).calculatedTotalMinor).toBeNull();
      expect(confirmedReceiptError("confirmed", { ...draft, taxTotalMinor: null })).toContain("Steuer");
    }
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([
    ["included", 399, 399],
    ["additional", 418, 418],
    ["included", 418, 399],
    ["unknown", 418, null],
    ["ambiguous", 399, null],
    [null, 399, null],
    [undefined, 418, null]
  ] as const)("preserves %s tax evidence with printed total %i on both imports", async (taxTreatment, totalMinor, expected) => {
    const content = JSON.stringify({
      currency: "EUR", taxTreatment, taxTotalMinor: 19, totalMinor,
      items: [{ rawName: "A", lineTotalMinor: 149 }, { rawName: "B", lineTotalMinor: 250 }]
    });
    const request = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
    vi.stubGlobal("fetch", request);
    const extractor = new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid");
    for (const { draft, rawResult } of [parsePastedReceiptJson(content), await extractor.extract(Buffer.from("test"), "image/png")]) {
      expect(rawResult).toEqual(JSON.parse(content));
      expect(draft).toMatchObject({ taxTotalMinor: 19, totalMinor, taxTreatment: expected === null ? "unknown" : taxTreatment });
      expect(calculateReceipt(draft)).toMatchObject({ calculatedTotalMinor: expected, isBalanced: expected === totalMinor });
    }
    expect(request).toHaveBeenCalledOnce();
  });

  it("does not trust a treatment marked uncertain or infer one from tax rows", () => {
    for (const extra of [{ taxTreatment: "included", uncertaintyFields: ["/taxTreatment"] },
      { taxTreatment: "additional", fieldSources: { " /TaxTreatment ": "estimated", taxTreatment: "extracted" } },
      { taxTreatment: "additional", uncertaintyFields: [" taxTreatment "] },
      { taxTreatment: "additional", fieldSources: { taxTreatment: "derived" } }, {}]) {
      const { draft } = parsePastedReceiptJson(JSON.stringify({
        currency: "EUR", items: [{ lineTotalMinor: 100 }], totalMinor: 119,
        adjustments: [{ type: "tax", amountMinor: 19 }], ...extra
      }));
      expect(draft).toMatchObject({ taxTotalMinor: 19, taxTreatment: "unknown" });
      expect(calculateReceipt(draft).isBalanced).toBe(false);
    }
  });

  it("keeps the application usable without an API key", async () => {
    const result = await new ManualExtractor().extract();
    expect(result.status).toBe("manual");
    expect(result.draft.items).toEqual([]);
    expect(result.draft.merchantName).toBeNull();
  });

  it("surfaces provider failure instead of fabricating receipt data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("provider unavailable", { status: 503 })));
    const extractor = new OpenAICompatibleExtractor("secret", "vision-model", "https://provider.invalid/v1");
    await expect(extractor.extract(Buffer.from("image"), "image/jpeg")).rejects.toThrow("503");
  });
});

describe("pasted ChatGPT receipt JSON", () => {
  it.each([null, "", "not visible", 123, {}, undefined])("imports a missing or malformed currency (%j) as an incomplete draft", (currency) => {
    const content = JSON.stringify({ currency, totalMinor: 525, items: [{ lineTotalMinor: 525 }] });
    const { draft, rawResult } = parsePastedReceiptJson(content);
    expect(rawResult).toEqual(JSON.parse(content));
    expect(draft.currency).toBe(UNKNOWN_CURRENCY);
    expect(draft.totalMinor).toBe(525);
    expect(draft.uncertaintyFields).toContain("currency");
    expect(needsCurrencyReview(draft)).toBe(true);
  });

  it("normalizes lowercase currency codes without rewriting raw AI output", () => {
    const { draft, rawResult } = parsePastedReceiptJson('{"currency":" cad "}');
    expect(draft.currency).toBe("CAD");
    expect(rawResult).toEqual({ currency: " cad " });
    expect(needsCurrencyReview(draft)).toBe(false);
  });

  it("accepts a missing currency alongside the maximum number of uncertainty paths", () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: null,
      uncertaintyFields: Array.from({ length: 100 }, (_, index) => `items[${index}].sku`)
    }));
    expect(draft.uncertaintyFields).toHaveLength(100);
    expect(needsCurrencyReview(draft)).toBe(true);
  });

  it("accepts a fenced JSON object and normalizes it into an unverified draft", () => {
    const content = `\`\`\`json
      {
        "merchantName": "Markt",
        "purchasedDate": "2026-09-19",
        "currency": "EUR",
        "taxTotalMinor": 19,
        "totalMinor": 119,
        "items": [{
          "lineNumber": 1,
          "rawName": "MILCH 1,5L",
          "normalizedName": "Milch",
          "quantity": "1,5",
          "lineTotalMinor": 100,
          "uncertainties": []
        }]
      }
    \`\`\``;

    const { draft, rawResult } = parsePastedReceiptJson(content);

    expect(rawResult).toMatchObject({ merchantName: "Markt", totalMinor: 119 });
    expect(draft).toMatchObject({ merchantName: "Markt", currency: "EUR", totalMinor: 119 });
    expect(draft.items[0]).toMatchObject({
      rawName: "MILCH 1,5L",
      quantity: "1.5",
      lineTotalMinor: 100,
      verified: false,
      source: "extracted"
    });
    expect(draft.items[0].id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("rejects decimal money values instead of silently rounding them", () => {
    const content = JSON.stringify({ currency: "EUR", totalMinor: 4.99, items: [] });
    expect(() => parsePastedReceiptJson(content)).toThrow(ReceiptImportError);
  });

  it("rejects surrounding prose so that only explicit JSON is imported", () => {
    const content = `Hier ist das Ergebnis: ${JSON.stringify({ currency: "EUR", items: [] })}`;
    expect(() => parsePastedReceiptJson(content)).toThrow("kein gültiges JSON");
  });

  it("normalizes ChatGPT tax rows and human-readable source evidence without double counting", () => {
    const content = JSON.stringify({
      merchantName: "Walmart",
      currency: "CAD",
      taxTotalMinor: 129,
      taxTreatment: "additional",
      totalMinor: 1806,
      items: [
        { rawName: "ITEM A", normalizedName: "Item A", quantity: "1", lineTotalMinor: 1677, uncertainties: [] }
      ],
      adjustments: [
        { type: "tax", name: "GST", rate: "5.0000", amountMinor: 59 },
        { type: "tax", name: "PST", rate: "7.0000", amountMinor: 70 }
      ],
      uncertaintyFields: ["items[0].sku"],
      fieldSources: { merchantName: "Walmart logo", totalMinor: "TOTAL $18.06" }
    });

    const { draft, rawResult } = parsePastedReceiptJson(content);

    expect(rawResult).toMatchObject({ fieldSources: { merchantName: "Walmart logo" } });
    expect(draft.adjustments).toEqual([]);
    expect(draft.taxTotalMinor).toBe(129);
    expect(draft.fieldSources).toMatchObject({ merchantName: "extracted", "items[0].sku": "uncertain" });
    expect(calculateReceipt(draft)).toMatchObject({ calculatedTotalMinor: 1806, isBalanced: true });
  });

  it("repairs common Markdown escapes added while copying JSON", () => {
    const content = String.raw`{"currency":"EUR","items":\[\],"adjustments":\[\]}`;
    expect(parsePastedReceiptJson(content).draft.items).toEqual([]);
  });

  it("accepts a numeric adjustment sourceLine and preserves it as text", () => {
    const content = JSON.stringify({
      currency: "CAD",
      items: [],
      adjustments: [{ type: "fee", label: "Container fee", amountMinor: 7, sourceLine: 17 }]
    });

    expect(parsePastedReceiptJson(content).draft.adjustments[0]?.sourceLine).toBe("17");
  });

  it("repairs HTML spaces and escaped underscores introduced while copying", () => {
    const content = String.raw`{
      &#x20;"merchantName": "Walmart",
      &#x20;"currency": "CAD",
      &#x20;"items": [],
      &#x20;"adjustments": [],
      &#x20;"uncertaintyFields": ["timezone"],
      &#x20;"fieldSources": { "timezone": "not\_visible" }
    }`;

    const { draft } = parsePastedReceiptJson(content);

    expect(draft.merchantName).toBe("Walmart");
    expect(draft.fieldSources.timezone).toBe("uncertain");
  });

  it("normalizes an overlong item uncertainty without rejecting the receipt", () => {
    const longUncertainty = `The printed product identifier cannot be read with certainty because ${"the image is blurry ".repeat(8)}`;
    const content = JSON.stringify({
      currency: "EUR",
      items: [{
        normalizedName: "Artikel",
        uncertainties: [longUncertainty, " quantity ", "quantity", ""]
      }]
    });

    const { draft, rawResult } = parsePastedReceiptJson(content);

    expect(draft.items[0]?.uncertainties).toHaveLength(2);
    expect(draft.items[0]?.uncertainties[0]).toHaveLength(100);
    expect(draft.items[0]?.uncertainties[0]).toMatch(/\.\.\.$/);
    expect(draft.items[0]?.uncertainties[1]).toBe("quantity");
    expect(draft.items[0]?.source).toBe("uncertain");
    expect((rawResult as { items: Array<{ uncertainties: string[] }> }).items[0]?.uncertainties[0]).toBe(longUncertainty);
  });
});
