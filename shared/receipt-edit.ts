import { exactDecimalPattern, type ReceiptDraft, type ReceiptItem } from "./receipt.js";

// Imports and saved receipts can refer to the same item field in three ways.
export function decimalFieldPaths(index: number, key: "quantity" | "packageSize") {
  return [`items[${index}].${key}`, `items.${index}.${key}`, `/items/${index}/${key}`];
}

export function updateReceiptItem(draft: ReceiptDraft, item: ReceiptItem): ReceiptDraft {
  const index = draft.items.findIndex((current) => current.id === item.id);
  if (index < 0) return draft;
  const items = [...draft.items];
  items[index] = item;
  const corrected = (["quantity", "packageSize"] as const).filter((key) => {
    const value = item[key];
    return value !== draft.items[index][key] && value !== null && exactDecimalPattern.test(value);
  });
  if (!corrected.length) return { ...draft, items };

  const paths = corrected.flatMap((key) => decimalFieldPaths(index, key));
  const fieldSources = { ...draft.fieldSources };
  for (const path of paths) {
    if (Object.hasOwn(fieldSources, path)) fieldSources[path] = "user_entered";
  }
  const uncertaintyFields = draft.uncertaintyFields.filter((path) => !paths.includes(path));
  const uncertainties = item.uncertainties.filter((name) => !corrected.some((key) => key === name));
  items[index] = { ...item, uncertainties };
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
