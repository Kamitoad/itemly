import type { ReceiptDraft } from "./receipt.js";

// ISO 4217's "no currency" code keeps existing string-based storage compatible.
export const UNKNOWN_CURRENCY = "XXX";

// Itemly currently enters and displays hundredths. Pin the supported subset
// so a phone's ICU version cannot change what the service will confirm.
export const supportedCurrencies = [
  "CAD", "EUR", "USD", "GBP",
  ...`AED AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD
     CDF CHF CNY CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB FJD FKP GEL GHS GIP GMD
     GTQ GYD HKD HNL HTG ILS INR JMD KES KGS KHR KYD KZT LKR LRD LSL MAD MDL MKD
     MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP
     PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SRD SSP STN SZL THB TJS
     TMT TOP TRY TTD TWD TZS UAH UYU UZS VES WST XCD XCG ZAR ZMW ZWG`.split(/\s+/)
] as const;

export function normalizeCurrency(value: unknown): string {
  if (typeof value !== "string") return UNKNOWN_CURRENCY;
  // Unicode case conversion can turn unrelated input such as "ßP" into "SSP".
  const code = value.trim();
  return /^[A-Za-z]{3}$/.test(code) ? code.toUpperCase() : UNKNOWN_CURRENCY;
}

export function isKnownCurrency(value: unknown): value is string {
  return typeof value === "string" && supportedCurrencies.includes(value);
}

export function isCurrencyPath(path: string): boolean {
  return /^\/?currency$/i.test(path.trim());
}

export function needsCurrencyReview(draft: ReceiptDraft): boolean {
  return !isKnownCurrency(draft.currency)
    || Object.entries(draft.fieldSources).some(([path, source]) =>
      isCurrencyPath(path) && source !== "extracted" && source !== "user_entered")
    || draft.uncertaintyFields.some(isCurrencyPath);
}

export function applyCurrencyPreference(draft: ReceiptDraft, previous: string | null): ReceiptDraft {
  if (draft.currency !== UNKNOWN_CURRENCY || !isKnownCurrency(previous)) return draft;
  return {
    ...draft,
    currency: previous,
    fieldSources: { ...draft.fieldSources, currency: "uncertain" },
    uncertaintyFields: draft.uncertaintyFields.includes("currency") || draft.uncertaintyFields.length >= 100
      ? draft.uncertaintyFields : [...draft.uncertaintyFields, "currency"]
  };
}

export function confirmCurrency(draft: ReceiptDraft, currency: string): ReceiptDraft {
  return {
    ...draft,
    currency,
    fieldSources: {
      ...Object.fromEntries(Object.entries(draft.fieldSources).filter(([path]) => !isCurrencyPath(path))),
      currency: "user_entered"
    },
    uncertaintyFields: draft.uncertaintyFields.filter((path) => !isCurrencyPath(path))
  };
}
