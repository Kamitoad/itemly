import { createEmptyDraft, createEmptyItem, type ReceiptDraft } from "../shared/receipt.js";

const currencyError = "Bitte wähle oder bestätige die Währung. Der Bon kann bereits als Entwurf gespeichert werden.";
const balanceError = "Ein nicht ausgeglichener Bon kann nur als Entwurf gespeichert werden.";

// Build a legacy confirmed fixture by removing only the treatment from a
// formerly additive snapshot. Normal saves must reject that missing choice.
export const taxBackupCases = [
  { treatment: "included", total: 399, status: "confirmed" },
  { treatment: "additional", total: 418, status: "confirmed" },
  { treatment: "unknown", total: 418, status: "draft" },
  { treatment: "conflict", total: 399, status: "draft" },
  { treatment: "legacy", total: 418, status: "confirmed" }
] as const;

export function taxFixture(treatment: string, totalMinor: number) {
  return JSON.stringify({
    currency: "EUR", taxTotalMinor: 19, totalMinor,
    taxTreatment: treatment === "legacy" ? undefined : treatment === "conflict" ? "included" : treatment,
    ...(treatment === "conflict" ? { adjustments: [{ type: "tax", amountMinor: 17 }] } : {}),
    items: [{ rawName: "FIRST", lineTotalMinor: 149 }, { rawName: "SECOND", lineTotalMinor: 250 }]
  });
}

// Independent expected outcomes characterize both adapters before consolidation.
export const receiptValidationCases: {
  name: string;
  change: (draft: ReceiptDraft) => void;
  state: "incomplete" | "discrepancy" | "balanced";
  error: string | null;
}[] = [
  { name: "balanced unverified item", change: () => undefined, state: "balanced", error: null },
  { name: "zero tax contradicts a printed tax row", change: (draft) => {
    draft.taxTotalMinor = 0;
    draft.taxRowsMinor = 19;
  }, state: "incomplete", error: "Steuer" },
  { name: "confirmed zero tax over a printed tax row", change: (draft) => {
    draft.taxTotalMinor = 0;
    draft.taxRowsMinor = 19;
    draft.taxConfirmation = { receiptMinor: 0, adjustmentsMinor: 19 };
  }, state: "balanced", error: null },
  { name: "stale tax confirmation", change: (draft) => {
    draft.taxTotalMinor = 0;
    draft.taxRowsMinor = 20;
    draft.taxConfirmation = { receiptMinor: 0, adjustmentsMinor: 19 };
  }, state: "incomplete", error: "Steuer" },
  { name: "included tax", change: (draft) => { draft.taxTotalMinor = 19; draft.taxTreatment = "included"; }, state: "balanced", error: null },
  { name: "additional tax", change: (draft) => { draft.taxTotalMinor = 19; draft.taxTreatment = "additional"; draft.totalMinor = 119; }, state: "balanced", error: null },
  { name: "unknown tax despite matching total", change: (draft) => {
    draft.taxTotalMinor = 19;
    draft.totalMinor = 119;
  }, state: "incomplete", error: "Steuer" },
  { name: "missing legacy tax treatment on write", change: (draft) => {
    delete draft.taxTreatment;
    draft.taxTotalMinor = 19;
    draft.totalMinor = 119;
  }, state: "incomplete", error: "Steuer" },
  { name: "explicit but disputed tax treatment", change: (draft) => {
    draft.taxTotalMinor = 19;
    draft.taxTreatment = "included";
    draft.uncertaintyFields = ["/taxTreatment"];
  }, state: "incomplete", error: "Steuer" },
  { name: "conflicting discounts despite matching total", change: (draft) => {
    draft.receiptDiscountMinor = 50;
    draft.adjustments = [{ id: crypto.randomUUID(), type: "receipt_discount", amountMinor: 40, label: "Coupon", sourceLine: null }];
    draft.totalMinor = 50;
  }, state: "incomplete", error: "Rabatt" },
  { name: "confirmed receipt discount over conflicting rows", change: (draft) => {
    draft.receiptDiscountMinor = 50;
    draft.adjustments = [{ id: crypto.randomUUID(), type: "receipt_discount", amountMinor: 40, label: "Coupon", sourceLine: null }];
    draft.discountConfirmation = { receiptMinor: 50, adjustmentsMinor: 40 };
    draft.totalMinor = 50;
  }, state: "balanced", error: null },
  { name: "missing printed total", change: (draft) => { draft.totalMinor = null; }, state: "incomplete", error: balanceError },
  { name: "missing line price", change: (draft) => { draft.items[0].lineTotalMinor = null; }, state: "incomplete", error: balanceError },
  { name: "different printed total", change: (draft) => { draft.totalMinor = 101; }, state: "discrepancy", error: balanceError },
  { name: "unknown currency takes priority over imbalance", change: (draft) => { draft.currency = "XXX"; draft.totalMinor = 101; }, state: "incomplete", error: currencyError },
  { name: "unsupported code despite exact balance", change: (draft) => { draft.currency = "ZZZ"; }, state: "incomplete", error: currencyError },
  { name: "suggested currency", change: (draft) => { draft.fieldSources.currency = "uncertain"; }, state: "incomplete", error: currencyError },
  { name: "currency uncertainty path", change: (draft) => { draft.uncertaintyFields = ["/currency"]; }, state: "incomplete", error: currencyError },
  { name: "empty receipt with zero total", change: (draft) => { draft.items = []; draft.totalMinor = 0; }, state: "discrepancy", error: balanceError },
  { name: "excluded position without price", change: (draft) => { draft.items.push({ ...createEmptyItem(2), excluded: true }); }, state: "balanced", error: null },
  { name: "explicit zero price", change: (draft) => { draft.items[0].lineTotalMinor = 0; draft.totalMinor = 0; }, state: "balanced", error: null }
];

export function validationDraft(change: (draft: ReceiptDraft) => void): ReceiptDraft {
  const draft = createEmptyDraft("CAD");
  draft.merchantName = "Validation shop";
  draft.items = [{ ...createEmptyItem(1), rawName: "RAW ITEM", normalizedName: "Item", quantity: "1.000001", lineTotalMinor: 100, verified: false }];
  draft.totalMinor = 100;
  change(draft);
  return draft;
}
