import { z } from "zod";
import { isKnownCurrency, UNKNOWN_CURRENCY } from "./currency.js";

export const provenanceSchema = z.enum([
  "extracted",
  "derived",
  "user_entered",
  "uncertain",
  "not_visible",
  "not_applicable"
]);

const nullableText = z.string().trim().max(500).nullable();
const nullableMoney = z.number().int().safe().nullable();
export const exactDecimalPattern = /^\d+(?:\.\d{1,6})?$/;
const nullableDecimal = z.string().regex(exactDecimalPattern).nullable();

// Validate the whole string. Stripping signs or units can invent a different quantity.
export function normalizeDecimal(value: string | null): string | null {
  if (value === null) return null;
  const normalized = value.trim().replace(",", ".");
  return exactDecimalPattern.test(normalized) ? normalized : null;
}

export const receiptItemSchema = z.object({
  id: z.string().uuid(),
  lineNumber: z.number().int().positive().nullable(),
  rawName: nullableText,
  normalizedName: z.string().trim().max(200),
  description: nullableText,
  brand: nullableText,
  sku: nullableText,
  plu: nullableText,
  quantity: nullableDecimal,
  quantityUnit: nullableText,
  packageSize: nullableDecimal,
  packageUnit: nullableText,
  unitPriceMinor: nullableMoney,
  lineTotalMinor: nullableMoney,
  discountMinor: nullableMoney,
  category: nullableText,
  taxCode: nullableText,
  taxMinor: nullableMoney,
  notes: nullableText,
  verified: z.boolean(),
  uncertainties: z.array(z.string().max(100)).max(20),
  // Remember resolved warnings when the user saves and later clears a correction.
  reviewOnClear: z.array(z.enum(["quantity", "packageSize"])).max(2).optional(),
  source: provenanceSchema,
  excluded: z.boolean()
});

export const adjustmentSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(["receipt_discount", "deposit", "fee", "other"]),
  label: z.string().trim().min(1).max(120),
  amountMinor: z.number().int().safe(),
  sourceLine: nullableText
});

export const taxTreatmentSchema = z.enum(["included", "additional", "unknown"]);
const amountConfirmation = z.object({
  receiptMinor: z.number().int().safe(),
  adjustmentsMinor: z.number().int().safe()
});

export const receiptDraftSchema = z.object({
  schemaVersion: z.literal("1.0"),
  merchantName: nullableText,
  storeName: nullableText,
  addressText: nullableText,
  purchasedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  purchasedTime: z.string().regex(/^\d{2}:\d{2}(?::\d{2})?$/).nullable(),
  timezone: nullableText,
  receiptNumber: nullableText,
  transactionId: nullableText,
  currency: z.string().regex(/^[A-Z]{3}$/),
  paymentMethod: nullableText,
  cardBrand: nullableText,
  displayedLast4: z.string().regex(/^\d{4}$/).nullable(),
  subtotalMinor: nullableMoney,
  receiptDiscountMinor: nullableMoney,
  discountConfirmation: amountConfirmation.optional(),
  taxTotalMinor: nullableMoney,
  taxRowsMinor: z.number().int().safe().optional(),
  taxConfirmation: amountConfirmation.optional(),
  // Absent only on older drafts. Never default it when parsing a stored receipt.
  taxTreatment: taxTreatmentSchema.optional(),
  totalMinor: nullableMoney,
  notes: z.string().max(5000),
  items: z.array(receiptItemSchema).max(500),
  adjustments: z.array(adjustmentSchema).max(100),
  fieldSources: z.record(z.string(), provenanceSchema),
  uncertaintyFields: z.array(z.string().max(200)).max(100)
});

export const attachmentTokenSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}\.[a-z0-9]+$/),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  originalName: z.string().max(255),
  imageUrl: z.string()
});

export const scanFailureSchema = z.enum(["malformed", "invalid", "refused", "unreadable", "provider", "transport", "timeout"]);
export type ScanFailure = z.infer<typeof scanFailureSchema>;

export const extractionResponseSchema = z.object({
  draft: receiptDraftSchema,
  attachment: attachmentTokenSchema.nullable(),
  extraction: z.object({
    id: z.string().uuid(),
    provider: z.string(),
    model: z.string().nullable(),
    status: z.enum(["completed", "manual", "failed"]),
    failure: scanFailureSchema.optional(),
    disclosure: z.string(),
    duplicateReceiptId: z.string().uuid().nullable()
  })
});

export const saveReceiptSchema = z.object({
  clientMutationId: z.string().uuid(),
  status: z.enum(["draft", "confirmed"]),
  draft: receiptDraftSchema,
  attachment: attachmentTokenSchema.nullable(),
  extractionId: z.string().uuid().nullable()
});

export const receiptMutationSchema = z.object({
  clientMutationId: z.string().uuid(),
  expectedRevision: z.number().int().positive().safe()
});

export const updateReceiptSchema = receiptMutationSchema.extend({
  status: z.enum(["draft", "confirmed"]),
  draft: receiptDraftSchema
});

export type Provenance = z.infer<typeof provenanceSchema>;
export type ReceiptItem = z.infer<typeof receiptItemSchema>;
export type ReceiptDraft = z.infer<typeof receiptDraftSchema>;
export type AttachmentToken = z.infer<typeof attachmentTokenSchema>;
export type ExtractionResponse = z.infer<typeof extractionResponseSchema>;
export type SaveReceiptRequest = z.infer<typeof saveReceiptSchema>;
export type ReceiptMutationRequest = z.infer<typeof receiptMutationSchema>;
export type UpdateReceiptRequest = z.infer<typeof updateReceiptSchema>;

export interface ReceiptCalculations {
  positionCount: number;
  itemCount: number | null;
  itemsTotalMinor: number;
  adjustmentsTotalMinor: number;
  calculatedTotalMinor: number | null;
  taxNeedsReview: boolean;
  taxAmountNeedsReview: boolean;
  discountNeedsReview: boolean;
  discountRowsMinor: number | null;
  differenceMinor: number | null;
  isBalanced: boolean;
  missingPriceCount: number;
}

type CryptoLike = {
  randomUUID?: () => string;
  getRandomValues?: (values: Uint8Array) => Uint8Array;
};

export function createUuid(cryptoApi: CryptoLike | undefined = globalThis.crypto as CryptoLike | undefined): string {
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();

  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === "function") {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

export function hasDisputedTaxTreatment({ uncertaintyFields, fieldSources }: Pick<ReceiptDraft, "uncertaintyFields" | "fieldSources">) {
  return ["taxTreatment", "/taxTreatment"].some((path) => {
    const source = fieldSources[path];
    return uncertaintyFields.includes(path) || (source !== undefined && source !== "extracted" && source !== "user_entered");
  });
}

export function calculateReceipt(draft: ReceiptDraft): ReceiptCalculations {
  return reconcile(draft, false);
}

// Only an already confirmed snapshot can use the old additive rule. Editing
// and both write guards always call calculateReceipt, even for legacy records.
export function calculateStoredReceipt(draft: ReceiptDraft, status: SaveReceiptRequest["status"]): ReceiptCalculations {
  return reconcile(draft, status === "confirmed" && draft.taxTreatment === undefined && draft.taxRowsMinor === undefined);
}

function reconcile(draft: ReceiptDraft, legacy: boolean): ReceiptCalculations {
  const included = draft.items.filter((item) => !item.excluded);
  const knownLines = included.filter((item) => item.lineTotalMinor !== null);
  const itemsTotalMinor = knownLines.reduce((sum, item) => sum + (item.lineTotalMinor ?? 0), 0);
  // Printed line totals are already net of item discounts. A receipt discount
  // and its breakdown are two representations of one deduction.
  let discountRowsMinor: number | null = null;
  let otherMinor = 0;
  for (const row of draft.adjustments) {
    if (row.type === "receipt_discount") discountRowsMinor = (discountRowsMinor ?? 0) + Math.abs(row.amountMinor);
    else otherMinor += row.amountMinor;
  }
  const discount = Math.abs(draft.receiptDiscountMinor ?? discountRowsMinor ?? 0);
  const confirmed = draft.discountConfirmation;
  const discountNeedsReview = !legacy && draft.receiptDiscountMinor !== null && discountRowsMinor !== null
    && discount !== discountRowsMinor
    && !(confirmed?.receiptMinor === draft.receiptDiscountMinor && confirmed.adjustmentsMinor === discountRowsMinor);
  const adjustmentsTotalMinor = otherMinor - discount;
  const tax = draft.taxTotalMinor ?? 0;
  // A blanked field must not erase conflicting tax rows. An explicit choice
  // applies only while both amounts still match what the user reviewed.
  const taxAmountNeedsReview = draft.taxRowsMinor !== undefined && tax !== draft.taxRowsMinor
    && !(draft.taxConfirmation?.receiptMinor === draft.taxTotalMinor
      && draft.taxConfirmation.adjustmentsMinor === draft.taxRowsMinor);
  const taxNeedsReview = !legacy && tax !== 0
    && (!draft.taxTreatment || draft.taxTreatment === "unknown" || hasDisputedTaxTreatment(draft));
  const calculatedTotalMinor = taxAmountNeedsReview || taxNeedsReview || discountNeedsReview
    ? null
    : itemsTotalMinor + adjustmentsTotalMinor + (draft.taxTreatment === "included" ? 0 : tax);
  const differenceMinor = draft.totalMinor === null || calculatedTotalMinor === null ? null : draft.totalMinor - calculatedTotalMinor;
  const quantities = included.map((item) => item.quantity).filter((value): value is string => value !== null);
  const itemCount = quantities.length === included.length
    ? quantities.reduce((sum, quantity) => sum + Number(quantity), 0)
    : null;

  return {
    positionCount: included.length,
    itemCount,
    itemsTotalMinor,
    adjustmentsTotalMinor,
    taxAmountNeedsReview,
    taxNeedsReview,
    discountNeedsReview,
    discountRowsMinor,
    calculatedTotalMinor,
    differenceMinor,
    isBalanced: differenceMinor === 0 && included.length > 0 && knownLines.length === included.length && draft.totalMinor !== null,
    missingPriceCount: included.length - knownLines.length
  };
}

export function createEmptyDraft(currency = UNKNOWN_CURRENCY): ReceiptDraft {
  return {
    schemaVersion: "1.0",
    merchantName: null,
    storeName: null,
    addressText: null,
    purchasedDate: null,
    purchasedTime: null,
    timezone: null,
    receiptNumber: null,
    transactionId: null,
    currency,
    paymentMethod: null,
    cardBrand: null,
    displayedLast4: null,
    subtotalMinor: null,
    receiptDiscountMinor: null,
    taxTotalMinor: null,
    taxTreatment: "unknown",
    totalMinor: null,
    notes: "",
    items: [],
    adjustments: [],
    fieldSources: {},
    uncertaintyFields: []
  };
}

export function createEmptyItem(lineNumber: number): ReceiptItem {
  return {
    id: createUuid(),
    lineNumber,
    rawName: null,
    normalizedName: "",
    description: null,
    brand: null,
    sku: null,
    plu: null,
    quantity: "1",
    quantityUnit: "Stück",
    packageSize: null,
    packageUnit: null,
    unitPriceMinor: null,
    lineTotalMinor: null,
    discountMinor: null,
    category: null,
    taxCode: null,
    taxMinor: null,
    notes: null,
    verified: false,
    uncertainties: [],
    source: "user_entered",
    excluded: false
  };
}

export function formatMoney(minor: number | null, currency: string, locale = "de-DE"): string {
  if (minor === null) return "Unbekannt";
  if (!isKnownCurrency(currency)) {
    const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
    return currency === UNKNOWN_CURRENCY ? amount : `${amount} ${currency}`;
  }
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}

export function calculatePricePerReferenceUnit(
  lineTotalMinor: number | null,
  quantity: string | null,
  unitsPerReferenceUnit = 1
): number | null {
  if (lineTotalMinor === null || quantity === null || unitsPerReferenceUnit <= 0) return null;
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(quantity);
  if (!match) return null;
  const decimals = match[2]?.length ?? 0;
  const denominator = Number(match[1]) * 10 ** decimals + Number(match[2] ?? 0);
  if (denominator === 0) return null;
  return Math.round((lineTotalMinor * unitsPerReferenceUnit * 10 ** decimals) / denominator);
}
