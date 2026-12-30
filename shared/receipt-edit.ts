import { exactDecimalPattern, type Provenance, type ReceiptDraft, type ReceiptItem } from "./receipt.js";

export function setTaxTreatment(draft: ReceiptDraft, taxTreatment: NonNullable<ReceiptDraft["taxTreatment"]>): ReceiptDraft {
  const fieldSources = { ...draft.fieldSources };
  delete fieldSources["/taxTreatment"];
  fieldSources.taxTreatment = taxTreatment === "unknown" ? "uncertain" : "user_entered";
  if (!draft.taxTotalMinor) delete fieldSources.taxTreatment;
  const uncertaintyFields = draft.uncertaintyFields.filter((path) => path !== "taxTreatment" && path !== "/taxTreatment");
  return { ...draft, taxTreatment, fieldSources, uncertaintyFields };
}

// Imports and saved receipts can refer to the same item field in three ways.
export function itemFieldPaths(index: number, key: "quantity" | "packageSize" | typeof itemAmounts[number]) {
  return [`items[${index}].${key}`, `items.${index}.${key}`, `/items/${index}/${key}`];
}

export const receiptAmounts = ["totalMinor", "subtotalMinor", "taxTotalMinor", "receiptDiscountMinor"] as const;
export const itemAmounts = ["unitPriceMinor", "lineTotalMinor", "discountMinor", "taxMinor"] as const;

// Keep free-form evidence intact. Only normalize recognized money field names.
export function normalizeAmountPath(path: string): string {
  const match = /^(\/?|items\[\d+\]\.|items\.\d+\.|\/items\/\d+\/)([a-z]+)$/i.exec(path.trim());
  if (!match) return path;
  const prefix = match[1].toLowerCase();
  const keys = prefix.length > 1 ? itemAmounts : [...receiptAmounts, ...itemAmounts];
  const key = keys.find((name) => name.toLowerCase() === match[2].toLowerCase());
  return key ? prefix + key : path;
}

function isAmountWarning(source: Provenance | undefined) {
  return source === "uncertain" || source === "not_visible";
}

// Use the same key for the summary and the field, without rewriting stored paths.
export function reviewWarnings(draft: ReceiptDraft): Set<string> {
  const warnings = new Set(draft.uncertaintyFields);
  function include(paths: string[], local = false) {
    const uncertain = paths.some((path) => warnings.has(path) || isAmountWarning(draft.fieldSources[path]));
    if (!local && !uncertain) return;
    for (const alias of paths.slice(1)) warnings.delete(alias);
    warnings.add(paths[0]);
  }
  for (const key of receiptAmounts) include([key, "/" + key]);
  draft.items.forEach((item, index) => {
    for (const key of itemAmounts) include(itemFieldPaths(index, key), item.uncertainties.includes(key));
  });
  draft.adjustments.forEach((_, index) => include([`adjustments[${index}].amountMinor`]));
  return warnings;
}

// Only change the new draft's metadata. Keep the original extraction intact.
function resolvePaths(draft: ReceiptDraft, paths: string[]) {
  for (const path of paths) {
    if (Object.hasOwn(draft.fieldSources, path)) draft.fieldSources[path] = "user_entered";
  }
  draft.uncertaintyFields = draft.uncertaintyFields.filter((path) => !paths.includes(path));
}

export function editReceiptField<K extends keyof ReceiptDraft>(draft: ReceiptDraft, key: K, value: ReceiptDraft[K], preview = false): ReceiptDraft {
  const next = { ...draft, [key]: value, fieldSources: { ...draft.fieldSources } };
  if (receiptAmounts.some((name) => key === name)) {
    if (preview || (value === null && reviewWarnings(draft).has(key))) return next;
    resolvePaths(next, [key, "/" + key]);
  }
  next.fieldSources[key] = "user_entered";
  return next;
}

// Both import and clearing a correction must respect existing path aliases and limits.
export function flagDecimalField(paths: string[], fieldSources: ReceiptDraft["fieldSources"], uncertaintyFields: string[]) {
  const known = paths.filter((path) => Object.hasOwn(fieldSources, path));
  if (!known.length) known.push(paths[0]);
  for (const path of known) fieldSources[path] = "uncertain";
  if (uncertaintyFields.length < 100 && !paths.some((path) => uncertaintyFields.includes(path))) {
    uncertaintyFields.push(known[0]);
  }
}

export type PriceEdit = { key: "unitPriceMinor" | "lineTotalMinor"; preview: boolean };

export function updateReceiptItem(draft: ReceiptDraft, item: ReceiptItem, edit?: PriceEdit): ReceiptDraft {
  const index = draft.items.findIndex((current) => current.id === item.id);
  if (index < 0) return draft;
  const items = [...draft.items];
  const previous = draft.items[index];
  const changedPrices = itemAmounts.filter((key) =>
    edit?.key === key ? !edit.preview : item[key] !== null && item[key] !== previous[key]);
  const next = { ...draft, items, fieldSources: { ...draft.fieldSources } };
  for (const key of changedPrices) {
    const paths = itemFieldPaths(index, key);
    if (item[key] === null) {
      // Clearing a value is a manual edit, but it cannot resolve a warning.
      for (const path of paths) {
        const source = next.fieldSources[path];
        if (source && !isAmountWarning(source)) next.fieldSources[path] = "user_entered";
      }
    } else {
      resolvePaths(next, paths);
      item = { ...item, uncertainties: item.uncertainties.filter((name) => name !== key) };
    }
    if (!paths.some((path) => Object.hasOwn(next.fieldSources, path))) next.fieldSources[paths[0]] = "user_entered";
  }
  items[index] = item;
  if (previous.quantity === item.quantity && previous.packageSize === item.packageSize) return next;
  const reviewOnClear = new Set(previous.reviewOnClear);
  const fieldSources = next.fieldSources;
  let uncertaintyFields = [...next.uncertaintyFields];
  let uncertainties = item.uncertainties;
  for (const key of ["quantity", "packageSize"] as const) {
    const value = item[key];
    if (value === previous[key]) continue;
    const paths = itemFieldPaths(index, key);
    if (value !== null && exactDecimalPattern.test(value)) {
      if (previous.uncertainties.includes(key) || paths.some((path) => uncertaintyFields.includes(path) || fieldSources[path] === "uncertain")) {
        reviewOnClear.add(key);
      }
      for (const path of paths) {
        if (Object.hasOwn(fieldSources, path)) fieldSources[path] = "user_entered";
      }
      uncertaintyFields = uncertaintyFields.filter((path) => !paths.includes(path));
      uncertainties = uncertainties.filter((name) => name !== key);
    } else if (value === null && reviewOnClear.has(key)) {
      flagDecimalField(paths, fieldSources, uncertaintyFields);
      uncertainties = [key, ...uncertainties.filter((name) => name !== key)].slice(0, 20);
    }
  }
  items[index] = { ...item, uncertainties, ...(reviewOnClear.size ? { reviewOnClear: [...reviewOnClear] } : {}) };
  return { ...draft, items, fieldSources, uncertaintyFields };
}

// Provenance paths refer to array indices, while edits identify items by UUID.
// Keep warnings attached to the same item when removing or restoring a row.
export function replaceReceiptItems(draft: ReceiptDraft, items: ReceiptItem[], restoredFrom?: ReceiptDraft): ReceiptDraft {
  function remap(path: string, source: ReceiptDraft, restoring: boolean): string | null {
    const match = /^(items\[(\d+)\]|items\.(\d+)|\/items\/(\d+))(?=\.|\/|$)/.exec(path);
    if (!match) return restoring ? null : path;
    const oldIndex = Number(match[2] ?? match[3] ?? match[4]);
    const id = source.items[oldIndex]?.id;
    if (!id || (restoring && draft.items.some((item) => item.id === id))) return null;
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const prefix = match[2] !== undefined ? `items[${index}]` : match[3] !== undefined ? `items.${index}` : `/items/${index}`;
    return prefix + path.slice(match[0].length);
  }
  const sources = [{ draft, restoring: false }, ...(restoredFrom ? [{ draft: restoredFrom, restoring: true }] : [])];
  const fieldSources: ReceiptDraft["fieldSources"] = {};
  const uncertaintyFields = new Set<string>();
  for (const source of sources) {
    for (const [path, value] of Object.entries(source.draft.fieldSources)) {
      const mapped = remap(path, source.draft, source.restoring);
      if (mapped !== null) fieldSources[mapped] = value;
    }
    for (const path of source.draft.uncertaintyFields) {
      const mapped = remap(path, source.draft, source.restoring);
      if (mapped !== null) uncertaintyFields.add(mapped);
    }
  }
  return { ...draft, items, fieldSources, uncertaintyFields: [...uncertaintyFields].slice(0, 100) };
}
