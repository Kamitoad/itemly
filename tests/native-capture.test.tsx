// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { StrictMode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { state } from "./native-storage.js";
import "./dialog.js";
import { classifyScan } from "../shared/automatic-scan.js";
import { createUuid } from "../shared/receipt.js";
import App from "../src/App.js";
import * as nativeApi from "../src/native/api.js";
import { selectNativeImage } from "../src/native/image-picker.js";
import type { AnalysisClient } from "../src/useReceiptCapture.js";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("../src/native/image-picker.js", () => ({ selectNativeImage: vi.fn() }));
vi.mock("../src/BackupPanel.js", () => ({ default: () => null }));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = vi.fn(() => "blob:prepared");
    static revokeObjectURL = vi.fn();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function photo(name: string) {
  const bytes = new TextEncoder().encode(name);
  return { name, type: "image/jpeg", size: bytes.length, arrayBuffer: async () => bytes.buffer } as File;
}

async function click(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}

async function capture(client?: AnalysisClient) {
  render(<StrictMode><App analysisClient={client} /></StrictMode>);
  vi.mocked(selectNativeImage).mockResolvedValueOnce(photo("a.jpg"));
  await click("Neuen Bon hinzufügen");
  await click("Foto aufnehmen");
  await screen.findByAltText("Vorschau des ausgewählten Kassenbons");
}

async function saveAndReopen() {
  expect(state.records).toHaveLength(0);
  await click("Als Entwurf");
  await waitFor(() => expect(state.records).toHaveLength(1));
  const { receipt } = await nativeApi.loadReceipt(state.records[0].id);
  expect(receipt.attachment?.originalName).toBe("a.jpg");
  expect(receipt.attachment?.imageUrl).toBe("data:image/jpeg;base64," + btoa("a.jpg"));
  return receipt;
}

it.each(["picker", "copy", "cancel"])("retains the original when replacement does not complete (%s)", async (failure) => {
  await capture();
  if (failure === "picker") vi.mocked(selectNativeImage).mockRejectedValueOnce(new Error("Bildauswahl fehlgeschlagen"));
  if (failure === "cancel") vi.mocked(selectNativeImage).mockResolvedValueOnce(null);
  if (failure === "copy") {
    state.failImageWrite = true;
    vi.mocked(selectNativeImage).mockResolvedValueOnce(photo("b.jpg"));
  }
  await click("Bild aus Galerie wählen");
  if (failure !== "cancel") await screen.findByRole("alert");
  await waitFor(() => expect(screen.getByRole("button", { name: "Foto aufnehmen" }).hasAttribute("disabled")).toBe(false));
  expect(screen.queryByAltText("Vorschau des ausgewählten Kassenbons")?.getAttribute("src")).toBe("blob:prepared");
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  await click("Bild übernehmen");
  await screen.findByRole("button", { name: "Originalbon" });
  await saveAndReopen();
});

it.each(["analysis", "draft only", "paste"])("keeps %s evidence through correction, native save, reopen and backup", async (source) => {
  const raw = { merchantName: "Original", currency: "EUR", totalMinor: 149, items: [{ rawName: "Tea", lineTotalMinor: 149 }] };
  const content = JSON.stringify(raw);
  const result = classifyScan({ kind: "content", content });
  if (result.kind !== "review") throw new Error(result.kind);
  const remoteId = createUuid();
  const analyze = vi.fn(async () => ({
    draft: result.draft, rawResult: source === "draft only" ? undefined : result.rawResult, attachment: null, receiptId: remoteId,
    extraction: { id: remoteId, status: "completed", provider: "fixture", model: "test", disclosure: "Test", duplicateReceiptId: null }
  }));
  await capture({
    loadConfig: async () => ({ extractionMode: "external", provider: "fixture", recipient: "fixture.test", model: "test", disclosure: "Test" }),
    analyze
  });
  if (source !== "paste") {
    await click("Mit fixture.test analysieren");
  } else {
    await click(/ChatGPT-JSON importieren/);
    fireEvent.change(screen.getByLabelText("Antwort aus ChatGPT"), { target: { value: content } });
    await click(/JSON prüfen und übernehmen/);
  }
  fireEvent.change(await screen.findByDisplayValue("Original"), { target: { value: "Edited" } });
  expect(analyze).toHaveBeenCalledTimes(source !== "paste" ? 1 : 0);
  if (source === "analysis") Object.assign(result.rawResult as object, { merchantName: "Changed after review" });
  const receipt = await saveAndReopen();
  expect(receipt.id).not.toBe(remoteId);
  expect(receipt.draft.merchantName).toBe("Edited");
  const backup = await nativeApi.createNativeBackup({ lastCurrency: "EUR", theme: "dark" });
  expect(backup.receipts[0].id).toBe(receipt.id);
  const evidence = JSON.parse(backup.receipts[0].extraction_json!);
  expect(evidence.provider).toBe(source === "paste" ? "chatgpt-paste" : "fixture");
  expect(evidence.rawResult).toEqual(source === "draft only" ? result.draft : raw);
});
