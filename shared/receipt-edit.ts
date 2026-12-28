import { exactDecimalPattern, type ReceiptDraft, type ReceiptItem } from "./receipt.js";

export function setTaxTreatment(draft: ReceiptDraft, taxTreatment: NonNullable<ReceiptDraft["taxTreatment"]>): ReceiptDraft {
  const fieldSources = { ...draft.fieldSources };
  delete fieldSources["/taxTreatment"];
  fieldSources.taxTreatment = taxTreatment === "unknown" ? "uncertain" : "user_entered";
  if (!draft.taxTotalMinor) delete fieldSources.taxTreatment;
  const uncertaintyFields = draft.uncertaintyFields.filter((path) => path !== "taxTreatment" && path !== "/taxTreatment");
  return { ...draft, taxTreatment, fieldSources, uncertaintyFields };
}

// Imports and saved receipts can refer to the same item field in three ways.
export function itemFieldPaths(index: number, key: "quantity" | "packageSize" | "unitPriceMinor" | "lineTotalMinor") {
  return [`items[${index}].${key}`, `items.${index}.${key}`, `/items/${index}/${key}`];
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

export function updateReceiptItem(draft: ReceiptDraft, item: ReceiptItem): ReceiptDraft {
  const index = draft.items.findIndex((current) => current.id === item.id);
  if (index < 0) return draft;
  const items = [...draft.items];
  items[index] = item;
  const previous = draft.items[index];
  if (previous.quantity === item.quantity && previous.packageSize === item.packageSize) return { ...draft, items };
  const reviewOnClear = new Set(previous.reviewOnClear);
  const fieldSources = { ...draft.fieldSources };
  let uncertaintyFields = [...draft.uncertaintyFields];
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
