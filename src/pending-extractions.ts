import { createUuid, type ExtractionResponse } from "../shared/receipt.js";

// Keep a snapshot separate from the editable draft until the native save succeeds.
const pending = new Map<string, string>();

type Source = Pick<ExtractionResponse["extraction"], "provider"> &
  Partial<Pick<ExtractionResponse["extraction"], "model" | "status" | "failure">>;

export function stageExtraction({ provider, model, status, failure }: Source, rawResult: unknown): string {
  const id = createUuid();
  pending.set(id, JSON.stringify({
    provider, model, status, failure, rawResult, extractedAt: new Date().toISOString()
  }));
  return id;
}

export function extractionForSave(id: string): string {
  const evidence = pending.get(id);
  if (!evidence) throw new Error("Die ursprüngliche Auswertung fehlt. Der Bon wurde nicht gespeichert.");
  return evidence;
}

export function discardExtraction(id: string) {
  pending.delete(id);
}
