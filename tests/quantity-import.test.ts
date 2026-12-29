import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../server/database.js";
import { OpenAICompatibleExtractor } from "../server/extraction.js";
import { getReceipt, saveReceipt, storePendingExtraction, updateReceipt } from "../server/repository.js";
import { updateReceiptItem } from "../shared/receipt-edit.js";
import { parsePastedReceiptJson } from "../shared/receipt-import.js";
import { calculateReceipt } from "../shared/receipt.js";

afterEach(() => vi.unstubAllGlobals());

const cases = [
  ["1.000001", "1.000001"],
  ["1,5", "1.5"],
  ["  001,5000  ", "001.5000"],
  ["9007199254740993.120000", "9007199254740993.120000"],
  ["0", "0"],
  [null, null],
  ["2 x 0.5", null],
  ["-1", null],
  ["1,234.56", null],
  ["1.234,56", null],
  ["1.0000001", null],
  ["2 500", null],
  ["1e3", null],
  ["1kg", null]
] as const;

const input = {
  currency: "EUR", totalMinor: 149 * cases.length,
  // Keep the price evidence explicit to isolate quantity and package warnings.
  fieldSources: { totalMinor: "extracted", ...Object.fromEntries(cases.flatMap((_, index) =>
    ["unitPriceMinor", "lineTotalMinor"].map((key) => [`items[${index}].${key}`, "extracted"]))) },
  items: cases.map(([value], i) => ({
    rawName: `PRINTED ${i}`, quantity: value, packageSize: value, unitPriceMinor: 149, lineTotalMinor: 149
  }))
};

async function importFixture(mode: string) {
  const content = JSON.stringify(input);
  const request = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
  vi.stubGlobal("fetch", request);
  const result = mode === "paste"
    ? { ...parsePastedReceiptJson(content), provider: "chatgpt-paste", model: null, status: "completed" }
    : await new OpenAICompatibleExtractor("fixture", "test", "https://provider.invalid").extract(Buffer.from("test"), "image/png");
  expect(request).toHaveBeenCalledTimes(mode === "paste" ? 0 : 1);
  expect(result.status).toBe("completed");
  expect(result.rawResult).toEqual(input);
  return result;
}

describe("exact quantities and package sizes", () => {
  it.each(["paste", "automatic"])("checks complete decimal strings on %s import", async (mode) => {
    const { draft } = await importFixture(mode);
    expect(draft.totalMinor).toBe(input.totalMinor);
    expect(calculateReceipt(draft).isBalanced).toBe(true);
    cases.forEach(([value, expected], index) => {
      const invalid = value !== null && expected === null;
      expect(draft.items[index], String(value)).toMatchObject({
        rawName: `PRINTED ${index}`, unitPriceMinor: 149, lineTotalMinor: 149, verified: false,
        quantity: expected, packageSize: expected,
        uncertainties: invalid ? ["quantity", "packageSize"] : [],
        source: invalid ? "uncertain" : "extracted"
      });
      for (const field of ["quantity", "packageSize"]) {
        const path = `items[${index}].${field}`;
        expect(draft.uncertaintyFields.includes(path)).toBe(invalid);
        if (invalid) expect(draft.fieldSources[path]).toBe("uncertain");
      }
    });
  });

  it.each(["paste", "automatic"])("preserves %s evidence through draft, correction and confirmed reopen", async (mode) => {
    const { draft, ...extraction } = await importFixture(mode);
    const db = openDatabase(":memory:");
    try {
      const extractionId = crypto.randomUUID();
      storePendingExtraction(db, { ...extraction, id: extractionId, uncertaintyFields: draft.uncertaintyFields, validationErrors: [] });
      const request = { clientMutationId: crypto.randomUUID(), status: "draft" as const, draft, attachment: null, extractionId };
      const id = saveReceipt(db, request);
      expect(saveReceipt(db, request)).toBe(id);
      const saved = getReceipt(db, id)!;
      expect(saved.draft).toEqual(draft);
      expect(saved.extractions).toMatchObject([{ id: extractionId, rawResult: input, uncertaintyFields: draft.uncertaintyFields }]);

      const index = input.items.findIndex((item) => item.quantity === "2 x 0.5");
      const item = saved.draft.items[index];
      const corrected = updateReceiptItem(saved.draft, { ...item, quantity: "2", packageSize: "0.5", source: "user_entered" });
      updateReceipt(db, id, { clientMutationId: crypto.randomUUID(), expectedRevision: 1, status: "confirmed", draft: corrected });
      const reopened = getReceipt(db, id)!;
      expect(reopened).toMatchObject({ id, revision: 2, status: "confirmed", validationState: "balanced" });
      expect(reopened.draft).toEqual(corrected);
      expect(reopened.draft.items[index]).toEqual({ ...item, quantity: "2", packageSize: "0.5", source: "user_entered", uncertainties: [], reviewOnClear: ["quantity", "packageSize"] });
      expect(reopened.draft.totalMinor).toBe(input.totalMinor);
      expect(reopened.extractions).toEqual(saved.extractions);
    } finally {
      db.close();
    }
  });

  it("keeps warning paths on the same item when SQLite returns a different line order", () => {
    const { draft, rawResult } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 300,
      items: [
        { rawName: "A", lineNumber: 2, quantity: "-1", packageSize: "2 x 0.5", lineTotalMinor: 100 },
        { rawName: "B", lineNumber: 1, quantity: "3", lineTotalMinor: 200, uncertainties: ["sku"] }
      ],
      uncertaintyFields: ["items.1.sku", "/items/0/packageSize"],
      fieldSources: { "items[1].quantity": "extracted" }
    }));
    const db = openDatabase(":memory:");
    try {
      const extractionId = crypto.randomUUID();
      storePendingExtraction(db, {
        id: extractionId, provider: "chatgpt-paste", model: null, status: "completed",
        rawResult, uncertaintyFields: draft.uncertaintyFields, validationErrors: []
      });
      const id = saveReceipt(db, { clientMutationId: crypto.randomUUID(), status: "draft", draft, attachment: null, extractionId });
      const saved = getReceipt(db, id)!;
      expect(saved.draft.items).toEqual([draft.items[1], draft.items[0]]);
      expect(saved.draft.uncertaintyFields).toEqual(["items.0.sku", "/items/1/packageSize", "items[1].quantity"]);
      expect(saved.draft.fieldSources).toMatchObject({
        "items[0].quantity": "extracted", "items[1].quantity": "uncertain", "/items/1/packageSize": "uncertain", "items.0.sku": "uncertain"
      });
      const corrected = updateReceiptItem(saved.draft, { ...saved.draft.items[1], quantity: "2", packageSize: "0.5", source: "user_entered" });
      updateReceipt(db, id, { clientMutationId: crypto.randomUUID(), status: "confirmed", draft: corrected, expectedRevision: 1 });
      const reopened = getReceipt(db, id)!;
      expect(reopened.draft.uncertaintyFields).toEqual(["items.0.sku"]);
      expect(reopened.draft.fieldSources).toMatchObject({
        "items[0].quantity": "extracted", "items[1].quantity": "user_entered", "/items/1/packageSize": "user_entered"
      });
      expect(reopened.draft.items[0]).toEqual(draft.items[1]);
      expect(reopened.draft.items[1]).toMatchObject({ id: draft.items[0].id, quantity: "2", packageSize: "0.5", uncertainties: [] });
      expect(reopened.extractions).toMatchObject([{ id: extractionId, rawResult, uncertaintyFields: draft.uncertaintyFields }]);
      const cleared = updateReceiptItem(reopened.draft, { ...reopened.draft.items[1], packageSize: null });
      updateReceipt(db, id, { clientMutationId: crypto.randomUUID(), status: "draft", draft: cleared, expectedRevision: 2 });
      const restored = getReceipt(db, id)!;
      expect(restored.draft.items[1]).toMatchObject({ id: draft.items[0].id, quantity: "2", packageSize: null, uncertainties: ["packageSize"] });
      expect(restored.draft.uncertaintyFields).toEqual(["items.0.sku", "/items/1/packageSize"]);
      expect(restored.draft.fieldSources["/items/1/packageSize"]).toBe("uncertain");
      expect(restored.extractions).toEqual(saved.extractions);
    } finally {
      db.close();
    }
  });

  it("keeps optional decimals optional when a manual value is cleared", () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({ currency: "EUR", items: [{ rawName: "A" }] }));
    const edited = updateReceiptItem(draft, { ...draft.items[0], quantity: "1" });
    expect(updateReceiptItem(edited, { ...edited.items[0], quantity: null })).toEqual(draft);
  });

  it("flags only the affected field and preserves existing warnings without duplicates", () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [
        { quantity: "2 x 0.5", packageSize: "0,5", uncertainties: ["sku", " quantity "] },
        { quantity: "2", packageSize: "-1" }
      ],
      fieldSources: { "items[1].packageSize": "extracted", "/items/0/quantity": "extracted" },
      uncertaintyFields: ["items[0].quantity", "items[0].sku"]
    }));
    expect(draft.items[0]).toMatchObject({ quantity: null, packageSize: "0.5" });
    expect(draft.items[0].uncertainties).toEqual(["quantity", "sku"]);
    expect(draft.items[1]).toMatchObject({ quantity: "2", packageSize: null, uncertainties: ["packageSize"] });
    expect(draft.uncertaintyFields).toEqual(["items[0].quantity", "items[0].sku", "items[1].packageSize"]);
    expect(draft.fieldSources["items[1].packageSize"]).toBe("uncertain");
    expect(draft.fieldSources["/items/0/quantity"]).toBe("uncertain");
  });

  it("keeps a usable draft and the original evidence when warning lists are full", () => {
    const input = {
      currency: "EUR", uncertaintyFields: Array.from({ length: 100 }, (_, i) => `items[${i}].sku`),
      items: [{ quantity: "-1", packageSize: "2 x 0.5", uncertainties: Array.from({ length: 20 }, (_, i) => `field${i}`) }]
    };
    const { draft, rawResult } = parsePastedReceiptJson(JSON.stringify(input));
    expect(rawResult).toEqual(input);
    expect(draft.uncertaintyFields).toEqual(input.uncertaintyFields);
    expect(draft.items[0].uncertainties).toEqual(expect.arrayContaining(["quantity", "packageSize"]));
    expect(draft.fieldSources["items[0].quantity"]).toBe("uncertain");
    expect(draft.fieldSources["items[0].packageSize"]).toBe("uncertain");
  });
});
