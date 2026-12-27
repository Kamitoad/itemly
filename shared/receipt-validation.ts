import { calculateReceipt, type ReceiptDraft, type SaveReceiptRequest } from "./receipt.js";
import { needsCurrencyReview } from "./currency.js";
import type { ReceiptValidationState } from "./receipt-api.js";

// These rules operate on validated drafts only. Adapters retain their own
// schema parsing, conflict/error types, retry ordering, and transaction boundaries.
export function receiptValidationState(draft: ReceiptDraft, calculation = calculateReceipt(draft)): ReceiptValidationState {
  if (calculation.taxAmountNeedsReview || calculation.taxNeedsReview || calculation.discountNeedsReview) return "incomplete";
  if (draft.totalMinor === null || calculation.missingPriceCount > 0 || needsCurrencyReview(draft)) return "incomplete";
  return calculation.isBalanced ? "balanced" : "discrepancy";
}

export function confirmedReceiptError(status: SaveReceiptRequest["status"], draft: ReceiptDraft): string | null {
  if (status !== "confirmed") return null;
  if (needsCurrencyReview(draft)) {
    return "Bitte wähle oder bestätige die Währung. Der Bon kann bereits als Entwurf gespeichert werden.";
  }
  const calculation = calculateReceipt(draft);
  if (calculation.taxAmountNeedsReview) return "Bitte kläre zuerst die abweichenden Steuerbeträge.";
  if (calculation.taxNeedsReview) return "Bitte kläre zuerst, ob die Steuer im Preis enthalten ist.";
  if (calculation.discountNeedsReview) return "Bitte prüfe die abweichenden Rabatte vor dem Bestätigen.";
  if (!calculation.isBalanced) {
    return "Ein nicht ausgeglichener Bon kann nur als Entwurf gespeichert werden.";
  }
  return null;
}
