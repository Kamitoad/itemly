// @vitest-environment jsdom
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../src/App.js";
import * as api from "../src/api.js";
import { parsePastedReceiptJson } from "../shared/receipt-import.js";
import { calculateReceipt, calculateStoredReceipt, createEmptyDraft, createEmptyItem, createUuid, type ReceiptDraft } from "../shared/receipt.js";
import type { StoredReceipt } from "../src/api.js";
import { receiptValidationState } from "../shared/receipt-validation.js";

import "./dialog.js";

// Only persistence/platform boundaries are mocked. App navigation, parent state,
// review controls, money inputs, and the save-screen guard are real React UI.
vi.mock("../src/api.js", () => ({
  loadConfig: vi.fn(), loadHistory: vi.fn(), loadReceipt: vi.fn(),
  importChatGptReceipt: vi.fn(), saveReceipt: vi.fn(), updateReceipt: vi.fn(),
  changeReceiptDeleted: vi.fn(), prepareReceiptImage: vi.fn(), extractReceipt: vi.fn()
}));
vi.mock("../src/BackupPanel.js", () => ({ default: () => null }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock("../src/native/image-picker.js", () => ({ selectNativeImage: vi.fn() }));

function exampleDraft(): ReceiptDraft {
  const item = { ...createEmptyItem(1), normalizedName: "Kaffee", rawName: "COFFEE RAW", quantity: "1.000001", unitPriceMinor: 129, lineTotalMinor: 129, source: "extracted" as const };
  return { ...createEmptyDraft("CAD"), merchantName: "Testmarkt", items: [item], subtotalMinor: 129, receiptDiscountMinor: 0, taxTotalMinor: 0, totalMinor: 129, fieldSources: { totalMinor: "extracted" } };
}

function stored(draft: ReceiptDraft, id = createUuid(), revision = 1, status: StoredReceipt["status"] = "confirmed"): StoredReceipt {
  return { id, revision, deletedAt: null, status, validationState: receiptValidationState(draft), scannedAt: "2026-10-08T12:00:00Z", confirmedAt: status === "confirmed" ? "2026-10-08T12:00:00Z" : null, draft, attachment: null, calculations: calculateReceipt(draft) };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  document.documentElement.dataset.theme = "dark";
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  vi.mocked(api.loadConfig).mockResolvedValue({ extractionMode: "manual", provider: "manual", model: null, disclosure: "" });
  vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [] });
  vi.mocked(api.saveReceipt).mockImplementation(async (input) => ({ id: "new-receipt", receipt: stored(input.draft, "new-receipt", 1, input.status) }));
  vi.mocked(api.updateReceipt).mockImplementation(async (id, input) => ({ id, receipt: stored(input.draft, id, input.expectedRevision + 1, input.status) }));
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

type User = ReturnType<typeof userEvent.setup>;

function startApp() {
  const user = userEvent.setup();
  render(<StrictMode><App /></StrictMode>);
  return user;
}

async function openImportedReview(draft = exampleDraft()) {
  const extractionId = createUuid();
  vi.mocked(api.importChatGptReceipt).mockResolvedValue({ draft, attachment: null, extraction: { id: extractionId, provider: "chatgpt-paste", model: null, status: "completed", disclosure: "", duplicateReceiptId: null } });
  const user = startApp();
  await user.click(screen.getByRole("button", { name: "Neuen Bon hinzufügen" }));
  await user.click(screen.getByRole("button", { name: /ChatGPT-JSON importieren/ }));
  await user.type(screen.getByRole("textbox", { name: "Antwort aus ChatGPT" }), "fixture");
  await user.click(screen.getByRole("button", { name: /JSON prüfen und übernehmen/ }));
  await screen.findByRole("heading", { name: "Einkauf prüfen" });
  return { user, extractionId };
}

function money(name: string): HTMLInputElement {
  return screen.getByRole("textbox", { name: (label) => label === name || label.startsWith(`${name} `) }) as HTMLInputElement;
}

async function replace(user: User, input: HTMLInputElement, text: string) {
  await user.clear(input);
  await user.type(input, text);
}

async function checkDraftWarning(user: User, reason: RegExp) {
  expect(screen.getByRole("button", { name: "Als Entwurf speichern" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(reason)).toBeTruthy();
  expect(dialog.getByRole("button", { name: "Trotzdem als Entwurf speichern" })).toBeTruthy();
  expect(api.saveReceipt).not.toHaveBeenCalled();
  expect(api.updateReceipt).not.toHaveBeenCalled();
  await user.click(dialog.getByRole("button", { name: "Zurück zur Prüfung" }));
  expect(api.saveReceipt).not.toHaveBeenCalled();
  expect(api.updateReceipt).not.toHaveBeenCalled();
}

describe("rendered receipt review", () => {
  it("deduplicates amount warnings and clears only corrected fields on pasted receipts", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 399, items: [{ rawName: "RAW", lineTotalMinor: 399, uncertainties: ["lineTotalMinor"] }],
      uncertaintyFields: ["/totalMinor", "items.0.lineTotalMinor", "/items/0/lineTotalMinor", "merchantName"],
      fieldSources: { totalMinor: " UNCERTAIN ", "items[0].lineTotalMinor": "uncertain" }
    }));
    const { user } = await openImportedReview(draft);
    expect(screen.getByText("3 unsichere Felder")).toBeTruthy();
    const total = money("Gedruckter Gesamtbetrag");
    await user.clear(total);
    expect(screen.getByText("3 unsichere Felder")).toBeTruthy();
    await user.type(total, "4,00");
    expect(screen.getByText("3 unsichere Felder")).toBeTruthy();
    await user.tab();
    expect(screen.getByText("2 unsichere Felder")).toBeTruthy();
    await replace(user, money("Positionssumme"), "4,00");
    await user.tab();
    expect(screen.getByText("1 unsicheres Feld")).toBeTruthy();
    expect(screen.queryByText(/Unsichere Erkennung/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    expect(saved.uncertaintyFields).toEqual(["merchantName"]);
    expect(saved.items[0]).toMatchObject({ rawName: "RAW", lineTotalMinor: 400, uncertainties: [] });
    expect(saved.fieldSources).toMatchObject({ totalMinor: "user_entered", "/totalMinor": "user_entered",
      "items[0].lineTotalMinor": "user_entered", "items.0.lineTotalMinor": "user_entered" });
  });

  async function openDetail(receipt: StoredReceipt, trash = false) {
    const entry = { id: receipt.id, merchantName: receipt.draft.merchantName, purchasedDate: null, purchasedTime: null, scannedAt: receipt.scannedAt, totalMinor: receipt.draft.totalMinor, currency: "CAD", positionCount: 1, status: receipt.status, validationState: receipt.validationState };
    vi.mocked(api.loadHistory).mockImplementation(async (_search, requestedTrash = false) => ({ receipts: requestedTrash === trash ? [entry] : [] }));
    vi.mocked(api.loadReceipt).mockResolvedValue({ receipt });
    const user = startApp();
    if (trash) await user.click(screen.getByRole("button", { name: "Papierkorb" }));
    await user.click(await screen.findByRole("button", { name: /Testmarkt/ }));
    await screen.findByRole("heading", { name: "Bonangaben" });
    return user;
  }

  function imageReceipt(): StoredReceipt {
    return { ...stored(exampleDraft()), attachment: { token: `${"a".repeat(64)}.jpg`, sha256: "a".repeat(64), mimeType: "image/jpeg", originalName: "receipt.jpg", imageUrl: `/uploads/${"a".repeat(64)}.jpg` } };
  }

  it.each([false, true])("shows receipt data and a German placeholder for native read failure (trash=%s)", async (trash) => {
    const receipt: StoredReceipt = { ...imageReceipt(), deletedAt: trash ? "2026-10-11T12:00:00Z" : null, attachmentWarning: "unavailable" };
    receipt.attachment!.imageUrl = "";
    const original = structuredClone(receipt);
    await openDetail(receipt, trash);
    expect(screen.getByRole("heading", { name: "Originalbild nicht verfügbar" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Gespeicherter Originalbon" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Testmarkt" })).toBeTruthy();
    expect(screen.getByText("Kaffee")).toBeTruthy();
    expect(screen.getAllByText(/1,29/).length).toBeGreaterThan(0);
    expect(screen.getByText("Bestätigt")).toBeTruthy();
    expect(screen.getByText(/gespeicherte Bildzuordnung bleibt erhalten/)).toBeTruthy();
    expect(screen.getByRole("button", { name: trash ? "Beleg wiederherstellen" : "Beleg bearbeiten" })).toBeTruthy();
    expect(receipt).toEqual(original);
  });

  it("handles web HTTP/decode image errors without losing receipt data or leaking warning state to a reopened image", async () => {
    const receipt = imageReceipt();
    const original = structuredClone(receipt);
    const user = await openDetail(receipt);
    fireEvent.error(screen.getByRole("img", { name: "Gespeicherter Originalbon" }));
    expect(screen.getByRole("heading", { name: "Originalbild nicht verfügbar" })).toBeTruthy();
    expect(screen.getByText("Kaffee")).toBeTruthy();
    expect(receipt).toEqual(original);
    await user.click(screen.getByRole("button", { name: /Zum Verlauf/ }));
    await user.click(await screen.findByRole("button", { name: /Testmarkt/ }));
    expect(await screen.findByRole("img", { name: "Gespeicherter Originalbon" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Originalbild nicht verfügbar" })).toBeNull();
  });

  it.each([false, true])("displays normal details without a warning (hasImage=%s)", async (hasImage) => {
    await openDetail(hasImage ? imageReceipt() : stored(exampleDraft()));
    expect(Boolean(screen.queryByRole("img", { name: "Gespeicherter Originalbon" }))).toBe(hasImage);
    expect(screen.queryByRole("heading", { name: "Originalbild nicht verfügbar" })).toBeNull();
    expect(screen.getByText("Kaffee")).toBeTruthy();
  });

  it("allows editing receipt data while retaining unavailable-image evidence in the returned detail", async () => {
    const receipt: StoredReceipt = { ...imageReceipt(), attachmentWarning: "unavailable" };
    receipt.attachment!.imageUrl = "";
    vi.mocked(api.updateReceipt).mockImplementation(async (id, input) => ({ id, receipt: { ...receipt, draft: input.draft, revision: 2 } }));
    const user = await openDetail(receipt);
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    await user.type(screen.getByRole("textbox", { name: "Weitere Informationen" }), "Bild fehlt, Daten geprüft");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await screen.findByRole("heading", { name: "Originalbild nicht verfügbar" });
    expect(screen.getByText("Bild fehlt, Daten geprüft")).toBeTruthy();
    expect(vi.mocked(api.updateReceipt).mock.calls[0][0]).toBe(receipt.id);
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(receipt.attachment!.sha256).toBe("a".repeat(64));
  });

  it("reports receipt-load errors rather than turning them into an image placeholder", async () => {
    const receipt = stored(exampleDraft());
    vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [{ id: receipt.id, merchantName: "Testmarkt", purchasedDate: null, purchasedTime: null, scannedAt: receipt.scannedAt, totalMinor: 129, currency: "CAD", positionCount: 1, status: "confirmed", validationState: "balanced" }] });
    vi.mocked(api.loadReceipt).mockRejectedValue(new Error("Datenbank nicht verfügbar"));
    const user = startApp();
    await user.click(await screen.findByRole("button", { name: /Testmarkt/ }));
    expect(await screen.findByText("Datenbank nicht verfügbar")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Originalbild nicht verfügbar" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Deine Bons" })).toBeTruthy();
  });

  it("keeps invalid decimal keystrokes visible and blocks saving until the full input is valid", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 149,
      items: [{ rawName: "TEE", quantity: "-1", packageSize: "2 x 0.5", lineTotalMinor: 149 }]
    }));
    const { user, extractionId } = await openImportedReview(draft);
    const quantity = screen.getByLabelText("Menge") as HTMLInputElement;
    const size = screen.getByLabelText("Packungsgröße") as HTMLInputElement;
    await user.type(quantity, "-1");
    await user.type(size, "2 x 0.5");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect.soft(quantity.value).toBe("-1");
    expect.soft(size.value).toBe("2 x 0.5");
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(screen.getByText("2 unsichere Felder")).toBeTruthy();
    expect(quantity.checkValidity()).toBe(false);
    expect(size.checkValidity()).toBe(false);
    await user.click(screen.getByRole("button", { name: "Fertig" }));
    await user.click(screen.getByRole("button", { name: /Weiter/ }));
    expect(screen.getByLabelText("Menge")).toBe(quantity);
    await replace(user, quantity, "2");
    await replace(user, size, "0,500001");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).toHaveBeenCalledOnce();
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0];
    expect(saved.extractionId).toBe(extractionId);
    expect(saved.draft.uncertaintyFields).toEqual([]);
    expect(saved.draft.items[0]).toMatchObject({ quantity: "2", packageSize: "0.500001", uncertainties: [], rawName: "TEE", lineTotalMinor: 149 });
  });

  it.each([["Menge", "2\n0.5"], ["Packungsgröße", "2\r\n0.5"]])("blocks multiline paste in %s before the browser joins digits", async (label, text) => {
    const { user } = await openImportedReview();
    const input = screen.getByLabelText(label) as HTMLInputElement;
    await user.click(input);
    await user.keyboard("{Control>}a{/Control}");
    await user.paste(text);
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(input.checkValidity()).toBe(false);
    expect(input.value).not.toBe("20.5");
    await user.clear(input);
    await user.paste("0,500001");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0].draft.items[0][label === "Menge" ? "quantity" : "packageSize"]).toBe("0.500001");
  });

  it("restores the original warning after clearing a committed correction", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 100, items: [{ rawName: "RAW", quantity: "-1", lineTotalMinor: 100 }]
    }));
    const { user } = await openImportedReview(draft);
    const quantity = screen.getByLabelText("Menge");
    await user.type(quantity, "2");
    await user.tab();
    expect(quantity.getAttribute("placeholder")).toBe("Unbekannt");
    await user.clear(quantity);
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    expect(saved.items[0]).toMatchObject({ quantity: null, uncertainties: ["quantity"] });
    expect(saved.uncertaintyFields).toEqual(["items[0].quantity"]);
    expect(saved.fieldSources["items[0].quantity"]).toBe("uncertain");
  });

  it("allows clearing an invalid paste without resolving the original warning", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 100, items: [{ rawName: "RAW", quantity: "-1", lineTotalMinor: 100 }]
    }));
    const { user } = await openImportedReview(draft);
    const quantity = screen.getByLabelText("Menge") as HTMLInputElement;
    await user.click(quantity);
    await user.paste("1.234,56");
    await user.tab();
    expect(quantity.value).toBe("1.234,56");
    expect(screen.getByRole("alert").textContent).toContain("höchstens sechs Nachkommastellen");
    await user.clear(quantity);
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    expect(saved.items[0]).toMatchObject({ quantity: null, uncertainties: ["quantity"], source: "uncertain" });
    expect(saved.uncertaintyFields).toEqual(["items[0].quantity"]);
    expect(saved.fieldSources["items[0].quantity"]).toBe("uncertain");
  });

  it("does not commit a valid prefix, a stale value or a truncated decimal when switching items", async () => {
    const { user } = await openImportedReview();
    const quantity = screen.getByLabelText("Menge") as HTMLInputElement;
    await replace(user, quantity, "1,");
    expect(quantity.value).toBe("1,");
    await user.type(quantity, "0000001");
    await user.click(screen.getByRole("button", { name: /＋ Artikel/ }));
    expect(screen.getByLabelText("Menge")).toBe(quantity);
    expect(quantity.value).toBe("1,0000001");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.clear(quantity);
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0].draft.items[0].quantity).toBeNull();
  });

  it("resolves only the corrected decimal warning and keeps the source extraction", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 298, uncertaintyFields: ["items.0.quantity", "/items/0/packageSize", "items[0].sku"],
      items: [{ rawName: "TEA RAW", quantity: "2 x 0.5", packageSize: "-1", unitPriceMinor: 149, lineTotalMinor: 298, uncertainties: ["sku"] }]
    }));
    const { user, extractionId } = await openImportedReview(draft);
    expect(screen.getByText("3 unsichere Felder")).toBeTruthy();
    expect(screen.getByLabelText("Menge").getAttribute("placeholder")).toBe("Bitte prüfen");
    await user.type(screen.getByLabelText("Menge"), "2");
    await user.tab();
    expect(screen.getByText("2 unsichere Felder")).toBeTruthy();
    expect(screen.getByLabelText("Packungsgröße").getAttribute("placeholder")).toBe("Bitte prüfen");
    await user.type(screen.getByLabelText("Packungsgröße"), "0,500001");
    await user.tab();
    expect(screen.getByText("1 unsicheres Feld")).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      extractionId, status: "draft", draft: expect.objectContaining({
        totalMinor: 298, uncertaintyFields: ["items[0].sku"],
        fieldSources: expect.objectContaining({ "items.0.quantity": "user_entered", "/items/0/packageSize": "user_entered" }),
        items: [expect.objectContaining({
          rawName: "TEA RAW", quantity: "2", packageSize: "0.500001", unitPriceMinor: 149, lineTotalMinor: 298,
          source: "user_entered", verified: false, uncertainties: ["sku"]
        })]
      })
    }));
  });

  it("keeps disputed tax provenance unresolved until a manual choice", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], totalMinor: 418, taxTotalMinor: 19,
      taxTreatment: "additional", fieldSources: { "/taxTreatment": " UNCERTAIN " }
    }));
    const { user } = await openImportedReview(draft);
    const tax = screen.getByLabelText("Wie wird die Steuer berechnet?") as HTMLSelectElement;
    expect(tax.value).toBe("unknown");
    await user.selectOptions(tax, "additional");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    expect(saved.fieldSources.taxTreatment).toBe("user_entered");
    expect(saved.fieldSources["/taxTreatment"]).toBeUndefined();
  });

  it("requires an explicit amount choice for zero tax against nonzero rows and invalidates a stale choice", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], totalMinor: 399, taxTotalMinor: 0,
      adjustments: [{ type: "tax", amountMinor: 19 }]
    }));
    const { user } = await openImportedReview(draft);
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await checkDraftWarning(user, /abweichenden Steuerbeträge/);
    const confirm = () => screen.getByRole("button", { name: /Steuerbetrag von/ });
    await user.click(confirm());
    expect(screen.getByText("Stimmt überein")).toBeTruthy();
    await replace(user, money("Steuern"), "0,00");
    expect(confirm()).toBeTruthy();
    await user.clear(money("Steuern"));
    await user.click(screen.getByRole("button", { name: /aus Steuerzeilen übernehmen/ }));
    expect(money("Steuern").value).toBe("0,19");
    expect(screen.queryByText("Stimmt überein")).toBeNull();
    await user.selectOptions(screen.getByLabelText("Wie wird die Steuer berechnet?"), "included");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0].status).toBe("confirmed");
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0].draft).toMatchObject({
      taxTotalMinor: 19, taxTreatment: "included", taxRowsMinor: 19, totalMinor: 399
    });
  });

  it("requires an explicit tax choice even when the printed total matches one possible result", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 149 }, { lineTotalMinor: 250 }],
      taxTotalMinor: 19, totalMinor: 399, uncertaintyFields: ["/taxTreatment", "items[0].sku"]
    }));
    const { user, extractionId } = await openImportedReview(draft);
    const tax = () => screen.getByLabelText("Wie wird die Steuer berechnet?");
    expect((tax() as HTMLSelectElement).value).toBe("unknown");
    const next = () => user.click(screen.getByRole("button", { name: "Weiter" }));
    const save = () => screen.getByRole("button", { name: "Einkauf speichern" }) as HTMLButtonElement;
    await next();
    await checkDraftWarning(user, /ob die Steuer enthalten ist/);
    await user.selectOptions(tax(), "additional");
    await next();
    await checkDraftWarning(user, /Differenz/);
    await user.selectOptions(tax(), "included");
    await next();
    await user.click(save());
    expect(api.saveReceipt).toHaveBeenCalledOnce();
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({
      status: "confirmed", extractionId, draft: { taxTreatment: "included", taxTotalMinor: 19,
        totalMinor: 399, uncertaintyFields: ["items[0].sku"], fieldSources: { taxTreatment: "user_entered" } }
    });
  });

  it("preserves historical totals on cancel and asks again on re-entry", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const draft = { ...exampleDraft(), taxTotalMinor: 19, totalMinor: 148 };
    delete draft.taxTreatment;
    const user = await openDetail({ ...stored(draft), calculations: calculateStoredReceipt(draft, "confirmed") });
    for (let i = 0; i < 2; i++) {
      expect(screen.getByText("Steuern (bisher zusätzlich)")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
      const tax = screen.getByLabelText("Wie wird die Steuer berechnet?") as HTMLSelectElement;
      expect(tax.value).toBe("unknown");
      await user.selectOptions(tax, "additional");
      if (!i) await user.click(screen.getByRole("button", { name: "Bearbeitung abbrechen" }));
    }
    expect(api.updateReceipt).not.toHaveBeenCalled();
    await user.clear(money("Steuern"));
    expect(screen.queryByLabelText("Wie wird die Steuer berechnet?")).toBeNull();
    await user.type(money("Steuern"), "0,19");
    expect((screen.getByLabelText("Wie wird die Steuer berechnet?") as HTMLSelectElement).value).toBe("unknown");
  });

  it("requires discount resolution and resets the decision when the amount changes", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], receiptDiscountMinor: 50, totalMinor: 379,
      adjustments: [{ type: "receipt_discount", amountMinor: 40 }, { type: "deposit", amountMinor: 25 }, { type: "fee", amountMinor: 5 }]
    }));
    const { user } = await openImportedReview(draft);
    const confirm = () => screen.getByRole("button", { name: /Bonrabatt von/ });
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await checkDraftWarning(user, /prüfe den Bonrabatt/);
    expect(screen.getByText("Pfand")).toBeTruthy();
    expect(screen.getByText("Gebühr")).toBeTruthy();
    expect(screen.queryByLabelText("Wie wird die Steuer berechnet?")).toBeNull();
    await user.click(confirm());
    expect(screen.getByText("Stimmt überein")).toBeTruthy();
    await replace(user, money("Rabatte auf den Gesamtbon"), "0,50");
    expect(confirm()).toBeTruthy();
    await user.clear(money("Rabatte auf den Gesamtbon"));
    expect(screen.getByText("Rabatt aus Bonzeilen")).toBeTruthy();
    expect(screen.getByText("Differenz")).toBeTruthy();
  });

  it.each(["Stückpreis", "Positionssumme", "Gedruckte Zwischensumme", "Rabatte auf den Gesamtbon", "Steuern", "Gedruckter Gesamtbetrag"])("preserves partial input and caret in %s through parent updates", async (label) => {
    const { user } = await openImportedReview();
    // Use the exact label rather than parsing punctuation in a regular expression.
    const input = screen.getByRole("textbox", { name: (name) => name.startsWith(label) }) as HTMLInputElement;
    await replace(user, input, "1,29");
    await user.keyboard("{End}{Backspace}{Backspace}");
    expect(input.value).toBe("1,");
    expect(input.selectionStart).toBe(2);
    await user.keyboard("3");
    expect(input.value).toBe("1,3");
    expect(input.selectionStart).toBe(3);
    await user.keyboard("2");
    expect(input.value).toBe("1,32");
    expect(input.selectionStart).toBe(4);
    await user.tab();
    expect(input.value).toBe("1,32");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    const value = label === "Stückpreis" ? saved.items[0].unitPriceMinor : label === "Positionssumme" ? saved.items[0].lineTotalMinor : label === "Gedruckte Zwischensumme" ? saved.subtotalMinor : label === "Rabatte auf den Gesamtbon" ? saved.receiptDiscountMinor : label === "Steuern" ? saved.taxTotalMinor : saved.totalMinor;
    expect(value).toBe(132);
    expect(saved.items[0].rawName).toBe("COFFEE RAW");
    expect(saved.items[0].quantity).toBe("1.000001");
  });

  it.each(["Stückpreis", "Gedruckter Gesamtbetrag"])("allows clearing, replacement and decimal-point formatting on blur in %s", async (label) => {
    const { user } = await openImportedReview();
    const input = money(label);
    await user.clear(input);
    expect(input.value).toBe("");
    await user.tab();
    expect(input.value).toBe("");
    await user.type(input, "1.");
    expect(input.value).toBe("1.");
    await user.keyboard("3");
    expect(input.value).toBe("1.3");
    await user.tab();
    expect(input.value).toBe("1,30");
    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0].draft;
    expect(label === "Stückpreis" ? saved.items[0].unitPriceMinor : saved.totalMinor).toBeNull();
  });

  it.each(["Positionssumme", "Gedruckter Gesamtbetrag"])("blocks proceeding or saving invalid %s and accepts a corrected amount", async (label) => {
    const { user } = await openImportedReview();
    const input = money(label);
    await replace(user, input, "1,302");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.validity.customError).toBe(true);
    await user.tab();
    expect(input.value).toBe("1,302");
    expect(screen.getByRole("alert").textContent).toContain("höchstens zwei Nachkommastellen");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    expect(screen.getByRole("heading", { name: "Einkauf prüfen" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await replace(user, input, "1,29");
    await user.tab();
    expect(input.validity.valid).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    expect(screen.getByRole("button", { name: "Einkauf speichern" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps an invalid unit price visible through item navigation and commits only the final correction", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", totalMinor: 399, items: [
        { rawName: "TEE", unitPriceMinor: 149, lineTotalMinor: 149, uncertainties: ["unitPriceMinor"] },
        { rawName: "MILCH", lineTotalMinor: 250 }
      ],
      fieldSources: { "/items/0/unitPriceMinor": "uncertain" }, uncertaintyFields: ["items.0.unitPriceMinor"]
    }));
    const original = structuredClone(draft);
    const { user, extractionId } = await openImportedReview(draft);
    const price = money("Stückpreis");
    await replace(user, price, "1,499");
    for (const name of ["Weiter", "Als Entwurf", /MILCH/, /TEE/, "Fertig", /＋ Artikel/, "Artikel entfernen"]) {
      await user.click(screen.getByRole("button", { name }));
      expect(money("Stückpreis")).toBe(price);
      expect(price.value).toBe("1,499");
      expect(price.validity.customError).toBe(true);
    }
    expect(price.getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByText("1 unsicheres Feld")).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await replace(user, price, "1,39");
    await user.click(screen.getByRole("button", { name: /MILCH/ }));
    expect(screen.queryByText("1 unsicheres Feld")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const saved = vi.mocked(api.saveReceipt).mock.calls[0][0];
    expect(saved).toMatchObject({ extractionId, status: "confirmed", draft: { totalMinor: 399,
      items: [{ unitPriceMinor: 139, lineTotalMinor: 149, source: "user_entered", uncertainties: [] }, original.items[1]],
      uncertaintyFields: [], fieldSources: { "/items/0/unitPriceMinor": "user_entered" }
    } });
    expect(saved.draft.items[1]).toEqual(original.items[1]);
    expect(draft).toEqual(original);
  });

  it.each(["clear", "backspace"])("records cleared prices as user edits via %s without rewriting the import", async (method) => {
    const draft = exampleDraft();
    draft.fieldSources["items[0].unitPriceMinor"] = "extracted";
    draft.fieldSources["/items/0/unitPriceMinor"] = "extracted";
    const original = structuredClone(draft);
    const { user, extractionId } = await openImportedReview(draft);
    for (const label of ["Stückpreis", "Positionssumme"]) {
      const input = money(label);
      if (method === "clear") await user.clear(input);
      else {
        await user.click(input);
        await user.keyboard("{End}{Backspace>4/}");
      }
      expect(input.value).toBe("");
    }
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).toHaveBeenCalledOnce();
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({
      extractionId, status: "draft", draft: {
        totalMinor: 129, items: [{ id: original.items[0].id, unitPriceMinor: null, lineTotalMinor: null, source: "user_entered" }],
        fieldSources: { totalMinor: "extracted", "items[0].unitPriceMinor": "user_entered",
          "/items/0/unitPriceMinor": "user_entered", "items[0].lineTotalMinor": "user_entered" }
      }
    });
    expect(draft).toEqual(original);
  });

  it("keeps the warning when a partial correction is deliberately cleared", async () => {
    const draft = exampleDraft();
    draft.fieldSources["items[0].unitPriceMinor"] = "uncertain";
    draft.fieldSources["/items/0/unitPriceMinor"] = "extracted";
    draft.fieldSources["items.0.unitPriceMinor"] = "not_visible";
    draft.items[0].uncertainties = ["unitPriceMinor"];
    draft.uncertaintyFields = ["items[0].unitPriceMinor"];
    const { user } = await openImportedReview(draft);
    const price = money("Stückpreis");
    await replace(user, price, "1,2");
    expect(price.getAttribute("aria-describedby")).toBeTruthy();
    await user.clear(price);
    await user.click(screen.getByRole("button", { name: "Fertig" }));
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({ status: "draft", draft: {
      items: [{ unitPriceMinor: null, lineTotalMinor: 129, uncertainties: ["unitPriceMinor"] }],
      uncertaintyFields: ["items[0].unitPriceMinor"],
      fieldSources: { "items[0].unitPriceMinor": "uncertain", "/items/0/unitPriceMinor": "user_entered",
        "items.0.unitPriceMinor": "not_visible" }
    } });
  });

  it("requires confirmation to discard an invalid imported price from either history shortcut", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { user } = await openImportedReview();
    const price = money("Stückpreis");
    await replace(user, price, "1,499");
    for (const name of ["Einkäufe", "Zur Übersicht"]) {
      await user.click(screen.getByRole("button", { name }));
      expect(money("Stückpreis")).toBe(price);
      expect(price.value).toBe("1,499");
      expect(price.validity.customError).toBe(true);
    }
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockReturnValue(true);
    await user.click(screen.getByRole("button", { name: "Einkäufe" }));
    expect(await screen.findByRole("heading", { name: "Deine Bons" })).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(api.updateReceipt).not.toHaveBeenCalled();
  });

  it("retains the correction and extraction after declining to discard the save preview", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { user, extractionId } = await openImportedReview();
    await replace(user, money("Stückpreis"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Zur Übersicht" }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    expect(api.saveReceipt).toHaveBeenCalledOnce();
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({
      extractionId, status: "confirmed", draft: { totalMinor: 129, items: [{ unitPriceMinor: 132, lineTotalMinor: 129 }] }
    });
    await user.click(screen.getByRole("button", { name: "Einkäufe" }));
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("blocks an invalid pasted line price on an existing receipt and allows explicit cancellation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const receipt = stored(exampleDraft());
    const user = await openDetail(receipt);
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    const line = money("Positionssumme");
    await user.clear(line);
    await user.paste("1,299");
    await user.click(screen.getByRole("button", { name: "Fertig" }));
    expect(money("Positionssumme").value).toBe("1,299");
    await user.click(screen.getByRole("button", { name: "Zur Übersicht" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Bearbeitung abbrechen"));
    expect(money("Positionssumme").value).toBe("1,299");
    await user.click(screen.getByRole("button", { name: "Bearbeitung abbrechen" }));
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    expect(money("Positionssumme").value).toBe("1,29");
    expect(api.updateReceipt).not.toHaveBeenCalled();
    expect(api.saveReceipt).not.toHaveBeenCalled();
  });

  it("updates calculated totals without overwriting the printed amount or extraction link", async () => {
    const { user, extractionId } = await openImportedReview();
    await replace(user, money("Positionssumme"), "1,32");
    expect(money("Gedruckter Gesamtbetrag").value).toBe("1,29");
    expect(screen.getByText("Prüfung erforderlich")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    expect(screen.getByRole("button", { name: "Einkauf speichern" }).hasAttribute("disabled")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Zurück zur Prüfung" }));
    await replace(user, money("Gedruckter Gesamtbetrag"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({ status: "confirmed", extractionId, draft: { totalMinor: 132, items: [{ rawName: "COFFEE RAW", lineTotalMinor: 132, verified: false }] } });
  });

  it("warns before saving different item totals and lets cancellation retain the correction", async () => {
    const original = exampleDraft();
    const snapshot = structuredClone(original);
    const { user } = await openImportedReview(original);
    await replace(user, money("Positionssumme"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const dialog = screen.getByRole("dialog", { name: "Beleg mit Prüfbedarf speichern?" });
    expect(within(dialog).getByText(/als Entwurf gespeichert/)).toBeTruthy();
    expect(within(dialog).getByText(/1,29/)).toBeTruthy();
    expect(within(dialog).getByText(/1,32/)).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Zurück zur Prüfung" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(money("Positionssumme").value).toBe("1,32");
    expect(money("Gedruckter Gesamtbetrag").value).toBe("1,29");
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(original).toEqual(snapshot);
  });

  it("saves and reopens a corrected unbalanced import as a draft without rewriting printed evidence", async () => {
    const original = exampleDraft();
    const { user, extractionId } = await openImportedReview(original);
    await replace(user, money("Positionssumme"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    const input = vi.mocked(api.saveReceipt).mock.calls[0][0];
    expect(input).toMatchObject({ status: "draft", extractionId, draft: { totalMinor: 129, subtotalMinor: 129, fieldSources: { totalMinor: "extracted" }, items: [{ id: original.items[0].id, rawName: "COFFEE RAW", quantity: "1.000001", lineTotalMinor: 132, source: "user_entered", verified: false }] } });
    expect(screen.getByText("Entwurf wurde gespeichert.")).toBeTruthy();
    const receipt = stored(input.draft, "new-receipt", 1, "draft");
    vi.mocked(api.loadReceipt).mockResolvedValue({ receipt });
    vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [{ id: receipt.id, merchantName: "Testmarkt", purchasedDate: null, purchasedTime: null, scannedAt: receipt.scannedAt, totalMinor: 129, currency: "CAD", positionCount: 1, status: "draft", validationState: "discrepancy" }] });
    await user.click(screen.getByRole("button", { name: /Zum Verlauf/ }));
    await user.click(await screen.findByRole("button", { name: /Testmarkt/ }));
    expect(screen.getByText("Entwurf")).toBeTruthy();
    expect(screen.getByText("Prüfung erforderlich")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    expect(money("Positionssumme").value).toBe("1,32");
    expect(money("Gedruckter Gesamtbetrag").value).toBe("1,29");
    expect(original.items[0].lineTotalMinor).toBe(129);
    expect(input.draft.fieldSources["items[0].lineTotalMinor"]).toBe("user_entered");
  });

  it("updates an existing receipt as a draft after acknowledging the warning without creating another receipt", async () => {
    const original = stored(exampleDraft());
    const snapshot = structuredClone(original);
    const user = await openDetail(original);
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    await replace(user, money("Positionssumme"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/bestehenden Beleg/)).toBeTruthy();
    expect(api.updateReceipt).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.updateReceipt).mock.calls[0]).toMatchObject([original.id, { expectedRevision: 1, status: "draft", draft: { totalMinor: 129, items: [{ id: original.draft.items[0].id, lineTotalMinor: 132 }] } }]);
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(original).toEqual(snapshot);
    expect(screen.getByText("Entwurf")).toBeTruthy();
    expect(screen.getByText("Prüfung erforderlich")).toBeTruthy();
  });

  it("dismisses the warning without saving and restores focus to the save button", async () => {
    const { user } = await openImportedReview({ ...exampleDraft(), totalMinor: 130 });
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    const trigger = screen.getByRole("button", { name: "Einkauf speichern" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Zurück zur Prüfung" }));
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("offers a draft warning for an unresolved currency instead of silently confirming it", async () => {
    const draft = exampleDraft();
    draft.fieldSources.currency = "uncertain";
    const { user } = await openImportedReview(draft);
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Währung muss noch/)).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({ status: "draft", draft: { currency: "CAD", fieldSources: { currency: "uncertain" } } });
  });

  it("persists disputed tax and discount amounts only as an explicit draft", async () => {
    const { draft } = parsePastedReceiptJson(JSON.stringify({
      currency: "EUR", items: [{ lineTotalMinor: 399 }], totalMinor: 349, taxTotalMinor: 0, receiptDiscountMinor: 50,
      adjustments: [{ type: "tax", amountMinor: 19 }, { type: "receipt_discount", amountMinor: 40 }]
    }));
    const { user } = await openImportedReview(draft);
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Steuerbeträge.*Bonrabatt/)).toBeTruthy();
    expect(api.saveReceipt).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    expect(api.saveReceipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ status: "draft", draft }));
  });

  it("reports a missing line price even when the known lines match the printed total", async () => {
    const draft = exampleDraft();
    draft.items.push(createEmptyItem(2));
    const { user } = await openImportedReview(draft);
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await checkDraftWarning(user, /Angaben unvollständig/);
  });

  it("retains missing printed totals when explicitly saving an incomplete draft", async () => {
    const { user } = await openImportedReview({ ...exampleDraft(), totalMinor: null });
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Angaben unvollständig")).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({ status: "draft", draft: { totalMinor: null } });
  });

  it("retains corrected data and the mutation identity after a failed warned draft save", async () => {
    const { user } = await openImportedReview();
    await replace(user, money("Positionssumme"), "1,32");
    vi.mocked(api.saveReceipt).mockRejectedValueOnce(new Error("Speicher nicht verfügbar"));
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await screen.findByText("Speicher nicht verfügbar");
    const firstInput = vi.mocked(api.saveReceipt).mock.calls[0][0];
    expect(firstInput.status).toBe("draft");
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.saveReceipt).mock.calls[1][0]).toEqual(firstInput);
    expect(firstInput.draft).toMatchObject({ totalMinor: 129, items: [{ lineTotalMinor: 132 }] });
  });

  it.each(["abc", "-", "9007199254740992"])("rejects invalid final input %s without falling back to a previous price", async (text) => {
    const { user } = await openImportedReview();
    const input = money("Positionssumme");
    await replace(user, input, text);
    await user.tab();
    expect(input.value).toBe(text);
    expect(input.validity.customError).toBe(true);
    expect(screen.getByText("Unvollständige Daten")).toBeTruthy();
    expect(money("Gedruckter Gesamtbetrag").value).toBe("1,29");
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    expect(api.saveReceipt).not.toHaveBeenCalled();
  });

  it("removes and undoes an item without changing its identity, quantity or raw text", async () => {
    const draft = exampleDraft();
    const { user } = await openImportedReview(draft);
    await user.click(screen.getByRole("button", { name: "Artikel entfernen" }));
    expect(screen.getByText("Noch keine Artikel")).toBeTruthy();
    expect(money("Gedruckter Gesamtbetrag").value).toBe("1,29");
    await user.click(screen.getByRole("button", { name: "Rückgängig" }));
    await user.click(screen.getByRole("button", { name: "Als Entwurf" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0].draft.items).toEqual(draft.items);
  });

  it("adds a manually created item and persists exact amounts and quantities", async () => {
    const user = startApp();
    await user.click(screen.getByRole("button", { name: "Neuen Bon hinzufügen" }));
    await user.click(screen.getByRole("button", { name: /Ohne Bild manuell erfassen/ }));
    await user.selectOptions(screen.getByRole("combobox", { name: /Währung/ }), "CAD");
    await user.click(screen.getByRole("button", { name: "Artikel hinzufügen" }));
    await user.type(screen.getByRole("textbox", { name: "Produktname" }), "Äpfel");
    await replace(user, money("Menge"), "0,405001");
    await user.type(money("Positionssumme"), "1,32");
    await user.type(money("Gedruckter Gesamtbetrag"), "1,32");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Einkauf speichern" }));
    await waitFor(() => expect(api.saveReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.saveReceipt).mock.calls[0][0]).toMatchObject({ status: "confirmed", draft: { totalMinor: 132, items: [{ normalizedName: "Äpfel", quantity: "0.405001", lineTotalMinor: 132, verified: false }] } });
    expect(api.updateReceipt).not.toHaveBeenCalled();
  });

  it("adds an item to a saved receipt without creating a second receipt", async () => {
    const original = stored(exampleDraft());
    vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [{ id: original.id, merchantName: "Testmarkt", purchasedDate: null, purchasedTime: null, scannedAt: original.scannedAt, totalMinor: 129, currency: "CAD", positionCount: 1, status: "confirmed", validationState: "balanced" }] });
    vi.mocked(api.loadReceipt).mockResolvedValue({ receipt: original });
    const user = startApp();
    await user.click(await screen.findByRole("button", { name: /Testmarkt/ }));
    await user.click(screen.getByRole("button", { name: "Beleg bearbeiten" }));
    await user.click(screen.getByRole("button", { name: /＋ Artikel/ }));
    await user.type(screen.getByRole("textbox", { name: "Produktname" }), "Milch");
    await user.type(money("Positionssumme"), "2,00");
    await replace(user, money("Gedruckter Gesamtbetrag"), "3,29");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await user.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() => expect(api.updateReceipt).toHaveBeenCalledOnce());
    expect(vi.mocked(api.updateReceipt).mock.calls[0]).toMatchObject([original.id, { expectedRevision: 1, status: "confirmed", draft: { totalMinor: 329, items: [{ id: original.draft.items[0].id, rawName: "COFFEE RAW", quantity: "1.000001", lineTotalMinor: 129 }, { normalizedName: "Milch", lineTotalMinor: 200 }] } }]);
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(original.draft.items).toHaveLength(1);
  });
});
