// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateReceipt, createEmptyDraft, createEmptyItem, createUuid, type ExtractionResponse } from "../shared/receipt.js";
import "./dialog.js";
import App from "../src/App.js";
import type { AnalysisClient } from "../src/useReceiptCapture.js";
import { classifyScan, readScanResponse } from "../shared/automatic-scan.js";
import * as api from "../src/api.js";
import { selectNativeImage } from "../src/native/image-picker.js";

vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock("../src/native/image-picker.js", () => ({ selectNativeImage: vi.fn() }));
vi.mock("../src/BackupPanel.js", () => ({ default: () => null }));
vi.mock("../src/api.js", () => ({
  loadConfig: vi.fn(), loadHistory: vi.fn(), loadReceipt: vi.fn(), prepareReceiptImage: vi.fn(),
  extractReceipt: vi.fn(), importChatGptReceipt: vi.fn(), saveReceipt: vi.fn(), updateReceipt: vi.fn()
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function scan(name: "a" | "b") {
  const sha256 = name.repeat(64);
  return {
    draft: {
      ...createEmptyDraft("EUR"), merchantName: `Shop ${name}`, totalMinor: 149,
      items: [{ ...createEmptyItem(1), rawName: `Item ${name}`, lineTotalMinor: 149 }]
    },
    attachment: { token: `${sha256}.jpg`, sha256, mimeType: "image/jpeg", originalName: `${name}.jpg`, imageUrl: `/images/${name}.jpg` },
    extraction: { id: createUuid(), provider: "fixture", model: "test", status: "completed", disclosure: "", duplicateReceiptId: null }
  } satisfies ExtractionResponse;
}

function saved(result: Pick<ExtractionResponse, "draft" | "attachment">): api.StoredReceipt {
  return {
    id: createUuid(), revision: 3, deletedAt: null, status: "confirmed", validationState: "balanced",
    scannedAt: "2026-12-01T12:00:00Z", confirmedAt: "2026-12-01T12:00:00Z",
    draft: result.draft, attachment: result.attachment, calculations: calculateReceipt(result.draft)
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  vi.mocked(api.loadConfig).mockResolvedValue({ extractionMode: "external", provider: "fixture", recipient: "fixture.test", model: "test", disclosure: "Test" });
  vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [] });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function start(analyze?: AnalysisClient["analyze"]) {
  const user = userEvent.setup();
  render(<StrictMode><App analysisClient={analyze ? { analyze, loadConfig: api.loadConfig } : undefined} /></StrictMode>);
  return (name: string | RegExp) => user.click(screen.getByRole("button", { name }));
}

async function chooseImage(click: ReturnType<typeof start>, result: ReturnType<typeof scan>, button = "Bild aus Galerie wählen") {
  const name = result.attachment.originalName;
  vi.mocked(selectNativeImage).mockResolvedValueOnce(new File([name], name, { type: "image/jpeg" }));
  vi.mocked(api.prepareReceiptImage).mockResolvedValueOnce(result.attachment);
  await click(button);
}

async function pendingScan(click: ReturnType<typeof start>) {
  const pending = deferred<ExtractionResponse>();
  vi.mocked(api.extractReceipt).mockReturnValueOnce(pending.promise);
  await click("Neuen Bon hinzufügen");
  await chooseImage(click, scan("a"));
  await click("Mit fixture.test analysieren");
  expect(screen.getByRole("heading", { name: "Kassenbon wird analysiert" })).toBeTruthy();
  return pending;
}

async function pendingImport(click: ReturnType<typeof start>) {
  const pending = deferred<ExtractionResponse>();
  vi.mocked(api.importChatGptReceipt).mockReturnValueOnce(pending.promise);
  await click("Neuen Bon hinzufügen");
  await chooseImage(click, scan("a"));
  await click(/ChatGPT-JSON importieren/);
  fireEvent.change(screen.getByLabelText("Antwort aus ChatGPT"), { target: { value: "{}" } });
  await click(/JSON prüfen und übernehmen/);
  return pending;
}

function expectNoWrite() {
  expect(api.saveReceipt).not.toHaveBeenCalled();
  expect(api.updateReceipt).not.toHaveBeenCalled();
}

describe("receipt capture ownership", () => {
  it.each(["loading", "failed", "no recipient", "no disclosure"])("keeps the photo usable without analysis when config is %s", async (state) => {
    if (state === "loading") vi.mocked(api.loadConfig).mockReturnValue(deferred<api.AppConfig>().promise);
    else if (state === "failed") vi.mocked(api.loadConfig).mockRejectedValue(new Error("offline"));
    else vi.mocked(api.loadConfig).mockResolvedValue({
      extractionMode: "external", provider: "fixture", recipient: state === "no recipient" ? " " : "fixture.test", model: null,
      disclosure: state === "no disclosure" ? " " : "Test"
    });
    const client = vi.fn<AnalysisClient["analyze"]>();
    const click = start(client);
    await click("Neuen Bon hinzufügen");
    await chooseImage(click, scan("a"));
    window.dispatchEvent(new Event("online"));
    expect(screen.queryByRole("button", { name: /analysieren/i })).toBeNull();
    await click("Mit Bild manuell erfassen");
    await click("Originalbon");
    expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe("/images/a.jpg");
    expect(client).not.toHaveBeenCalled();
    expect(api.extractReceipt).not.toHaveBeenCalled();
    expectNoWrite();
  });

  it("keeps manual phone capture available without an analysis service", async () => {
    vi.mocked(api.loadConfig).mockResolvedValue({
      extractionMode: "manual", provider: "manual", model: null, disclosure: "Das Bild bleibt lokal."
    });
    const local = scan("a");
    vi.mocked(api.extractReceipt).mockResolvedValueOnce({
      ...local, draft: createEmptyDraft(), extraction: { ...local.extraction, provider: "manual", status: "manual" }
    });
    const client = vi.fn<AnalysisClient["analyze"]>();
    const click = start(client);
    await click("Neuen Bon hinzufügen");
    await chooseImage(click, local);
    await click("Bild übernehmen");
    await click("Originalbon");
    expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe(local.attachment.imageUrl);
    expect(client).not.toHaveBeenCalled();
    expectNoWrite();
  });

  it("rejects invalid client results without retries and keeps the photo", async () => {
    const client = vi.fn<AnalysisClient["analyze"]>().mockResolvedValueOnce({ ...scan("a"), draft: null });
    const click = start(client);
    await click("Neuen Bon hinzufügen");
    await chooseImage(click, scan("a"));
    await click("Mit fixture.test analysieren");
    window.dispatchEvent(new Event("online"));
    expect(screen.getByRole("alert").textContent).toContain("Auswertung ist fehlgeschlagen");
    expect(client).toHaveBeenCalledOnce();
    await click("Mit Bild manuell erfassen");
    await click("Originalbon");
    expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe("/images/a.jpg");
    expectNoWrite();
  });

  it("allows declining a disclosed analysis without uploading the selected image", async () => {
    const client = vi.fn<AnalysisClient["analyze"]>();
    const click = start(client);
    await click("Neuen Bon hinzufügen");
    await chooseImage(click, scan("a"), "Foto aufnehmen");
    expect(screen.getByText("Test")).toBeTruthy();
    expect(screen.getByText(/zweiter Versuch.*Kosten/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mit fixture.test analysieren" })).toBeTruthy();
    await click("Mit Bild manuell erfassen");
    window.dispatchEvent(new Event("online"));
    expect(client).not.toHaveBeenCalled();
    expect(api.extractReceipt).not.toHaveBeenCalled();
    expectNoWrite();
  });

  it.each(["success", "failure"])("cancels one scan and ignores its late %s during a new attempt", async (outcome) => {
    const first = deferred<ExtractionResponse>();
    const second = deferred<unknown>();
    const client = vi.fn<AnalysisClient["analyze"]>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const click = start(client);
    await click("Neuen Bon hinzufügen");
    const local = scan("a");
    await chooseImage(click, local);
    window.dispatchEvent(new Event("online"));
    expect(client).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Mit fixture.test analysieren" });
    act(() => { button.click(); button.click(); });
    expect(client).toHaveBeenCalledOnce();
    const request = client.mock.calls[0][0];
    expect(request.file.name).toBe("a.jpg");
    await click("Analyse abbrechen");
    expect(request.signal.aborted).toBe(true);
    await click("Mit fixture.test analysieren");
    const next = client.mock.calls[1][0];
    expect(next.file).toBe(request.file);
    expect(next.scanId).not.toBe(request.scanId);
    await act(async () => {
      if (outcome === "success") first.resolve(scan("a"));
      else first.reject(new Error("private"));
    });
    expect(screen.getByRole("button", { name: "Analyse abbrechen" })).toBeTruthy();
    const result = scan("b");
    await act(async () => second.resolve({ ...result, receiptId: "foreign", id: "foreign" }));
    fireEvent.change(screen.getByDisplayValue("Shop b"), { target: { value: "Corrected" } });
    await click("Originalbon");
    expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe("/images/a.jpg");
    await click("Weiter");
    await click("Zurück zur Prüfung");
    expect(screen.getByDisplayValue("Corrected")).toBeTruthy();
    expect(client).toHaveBeenCalledTimes(2);
    expectNoWrite();
    vi.mocked(api.saveReceipt).mockImplementationOnce(async (input) => {
      const receipt = saved(input);
      return { id: receipt.id, receipt };
    });
    await click("Als Entwurf");
    const input = vi.mocked(api.saveReceipt).mock.calls[0][0];
    expect(input).toMatchObject({ attachment: local.attachment, status: "draft" });
    expect(input.extractionId).toEqual(expect.any(String));
    expect(input.extractionId).not.toBe(result.extraction.id);
    expect(input.draft.merchantName).toBe("Corrected");
    expect(input.clientMutationId).not.toBe(next.scanId);
    expect(input).not.toHaveProperty("receiptId");
    expect(api.updateReceipt).not.toHaveBeenCalled();
  });

  it.each([
    ["totalMinor", "uncertain", "Gedruckter Gesamtbetrag"],
    ["totalMinor", "estimated", "Gedruckter Gesamtbetrag"],
    ["items[0].lineTotalMinor", "guessed", "Positionssumme"],
    ["items.0.lineTotalMinor", "USER_ENTERED", "Positionssumme"],
    ["items[0].lineTotalMinor", "UNCERTAIN", "Positionssumme"],
    ["items.0.lineTotalMinor", "uncertain", "Positionssumme"],
    ["/items/0/unitPriceMinor", " Not_Visible ", "Stückpreis"]
  ])("shows an amount warning from %s (%s) without changing save policy", async (path, source, label) => {
    const input = { currency: "EUR", totalMinor: 399, fieldSources: {
      totalMinor: "extracted", "items[0].unitPriceMinor": "extracted", "items[0].lineTotalMinor": "extracted", [path]: source },
      items: [{ rawName: "BREAD", unitPriceMinor: 399, lineTotalMinor: 399 }] };
    const result = classifyScan({ kind: "content", content: JSON.stringify(input) });
    if (result.kind !== "review") throw Error(result.kind);
    const click = start();
    const pending = await pendingScan(click);
    await act(async () => pending.resolve(readScanResponse({ ...scan("a"), draft: result.draft })));
    expect(screen.queryByText("Bereit zum Speichern")).toBeNull();
    expect(screen.getByText("1 unsicheres Feld")).toBeTruthy();
    const field = screen.getByRole("textbox", { name: new RegExp(label) });
    expect(field.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(field.getAttribute("aria-describedby")!)?.textContent).toContain("Bitte prüfen");
    expect((field as HTMLInputElement).value).toBe("3,99");
    await click("Weiter");
    expect((screen.getByRole("button", { name: /Einkauf speichern/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("1 unsicheres Feld")).toBeTruthy();
    expectNoWrite();
    expect(api.extractReceipt).toHaveBeenCalledOnce();
    expect(result.rawResult).toEqual(input);
  });

  it("keeps warnings on the right adjustment after folding tax and grouping discounts", async () => {
    const result = classifyScan({ kind: "content", content: JSON.stringify({
      currency: "EUR", totalMinor: 399, taxTotalMinor: 19, taxTreatment: "included",
      items: [{ rawName: "BREAD", lineTotalMinor: 399, discountMinor: 20 }],
      adjustments: [{ type: "tax", amountMinor: 19 }, { type: "receipt_discount", amountMinor: 25 },
        { type: "fee", amountMinor: 25 }],
      fieldSources: { totalMinor: "extracted", taxTotalMinor: "extracted", "items[0].lineTotalMinor": "extracted",
        "adjustments[0].amountMinor": "extracted", "adjustments[1].amountMinor": "estimated",
        "/adjustments/2/amountMinor": "guess" }
    }) });
    if (result.kind !== "review") throw Error(result.kind);
    const click = start();
    const pending = await pendingScan(click);
    await act(async () => pending.resolve(readScanResponse({ ...scan("a"), draft: result.draft })));
    expect(screen.getByText("3 unsichere Felder")).toBeTruthy();
    expect(screen.getByText(/Unsichere Erkennung · Rabatt/)).toBeTruthy();
    for (const label of ["Rabatt aus Bonzeilen", "Gebühr"]) {
      expect(screen.getByText(label).parentElement?.textContent).toContain("Bitte prüfen");
    }
    expect(screen.getByText("Steuern").parentElement?.textContent).not.toContain("Bitte prüfen");
    expectNoWrite();
  });

  it("requires a supported currency and keeps the original price warning until review", async () => {
    const click = start();
    const pending = await pendingScan(click);
    const result = scan("a");
    result.draft.currency = "ZZZ";
    result.draft.items[0].uncertainties = ["lineTotalMinor"];
    await act(async () => pending.resolve(result));
    expect(screen.getByText(/ZZZ wird nicht unterstützt/)).toBeTruthy();
    expect(screen.getByText(/Unsichere Erkennung · Positionssumme/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Item a.*Unsichere Erkennung/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Als geprüft markieren" })).toBeTruthy();
    await click("Weiter");
    await click("Einkauf speichern");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Währung muss noch/)).toBeTruthy();
    expect(dialog.getByRole("button", { name: "Trotzdem als Entwurf speichern" })).toBeTruthy();
    expectNoWrite();
    fireEvent.click(dialog.getByRole("button", { name: "Zurück zur Prüfung" }));
    expectNoWrite();
    fireEvent.change(screen.getByLabelText(/Währung/), { target: { value: "CHF" } });
    await click("Weiter");
    expect((screen.getByRole("button", { name: /Einkauf speichern/ }) as HTMLButtonElement).disabled).toBe(false);
    expectNoWrite();
    expect(api.extractReceipt).toHaveBeenCalledOnce();
  });

  it("shows the safe failure reason and retains the photo for manual entry", async () => {
    const click = start();
    const pending = await pendingScan(click);
    const result = scan("a");
    await act(async () => pending.resolve({ ...result, draft: createEmptyDraft(),
      extraction: { ...result.extraction, status: "failed", failure: "unreadable" } }));
    expect(screen.getByText(/Bon ist nicht lesbar/)).toBeTruthy();
    await click("Originalbon");
    expect(screen.getByRole("img", { name: /Originalbon|Kassenbon|Bonbild/ }).getAttribute("src")).toBe(result.attachment.imageUrl);
    expectNoWrite();
    expect(api.extractReceipt).toHaveBeenCalledOnce();
  });

  it.each(["success", "failure"])("keeps saved B's edit after navigating away from scan A and receiving late %s", async outcome => {
    const b = saved(scan("b"));
    vi.mocked(api.loadHistory).mockResolvedValue({ receipts: [{
      id: b.id, merchantName: "Shop b", purchasedDate: null, purchasedTime: null, scannedAt: b.scannedAt,
      totalMinor: 149, currency: "EUR", positionCount: 1, status: "confirmed", validationState: "balanced"
    }] });
    vi.mocked(api.loadReceipt).mockResolvedValue({ receipt: b });
    vi.mocked(api.updateReceipt).mockResolvedValue({ id: b.id, receipt: b });
    const click = start();
    const a = await pendingScan(click);
    await click("Einkäufe");
    await screen.findByRole("button", { name: /Shop b/ });
    await click(/Shop b/);
    await click("Beleg bearbeiten");
    fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Edited B" } });
    await act(async () => {
      if (outcome === "success") a.resolve(scan("a"));
      else a.reject(new Error("Late scan failure"));
    });

    expectNoWrite();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByDisplayValue("Edited B")).toBeTruthy();
    await click("Originalbon");
    expect.soft(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe("/images/b.jpg");
    await click("Als Entwurf");
    expect(api.saveReceipt).not.toHaveBeenCalled();
    expect(api.updateReceipt).toHaveBeenCalledExactlyOnceWith(b.id, {
      expectedRevision: 3, clientMutationId: expect.any(String), status: "draft",
      draft: { ...b.draft, merchantName: "Edited B", fieldSources: { merchantName: "user_entered" } }
    });
  });

  it.each(["success", "failure"])("keeps a new manual draft and its notice after late %s", async (outcome) => {
    const click = start();
    const a = await pendingScan(click);
    await click("Zur Übersicht");
    await click("Neuen Bon hinzufügen");
    await click("Ohne Bild manuell erfassen");
    fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Manual" } });
    await act(async () => {
      if (outcome === "success") a.resolve(scan("a"));
      else a.reject(new Error("Old scan failed"));
    });

    expect(screen.getByDisplayValue("Manual")).toBeTruthy();
    expect(screen.getByText(/Manuelle Erfassung:/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Originalbon" })).toBeNull();
    expectNoWrite();
    vi.mocked(api.saveReceipt).mockImplementationOnce(async ({ draft }) => {
      const receipt = saved({ draft, attachment: null });
      return { id: receipt.id, receipt: { ...receipt, status: "draft", confirmedAt: null, validationState: "incomplete" } };
    });
    await click("Als Entwurf");
    expect(api.saveReceipt).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      status: "draft", attachment: null, extractionId: null, draft: expect.objectContaining({ merchantName: "Manual" })
    }));
    expect(api.updateReceipt).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Manual" })).toBeTruthy();
  });

  it.each(["success", "failure"])("stays in history after leaving a scan and receiving late %s", async outcome => {
    const click = start();
    const a = await pendingScan(click);
    await click("Einkäufe");
    await act(async () => {
      if (outcome === "success") a.resolve(scan("a"));
      else a.reject(new Error("Late scan failure"));
    });
    expect(screen.getByRole("heading", { name: "Deine Bons" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Scan abgeschlossen/)).toBeNull();
    expectNoWrite();
  });

  it("reports a current failure and lets the user retry the same photo", async () => {
    const click = start();
    const a = await pendingScan(click);
    await act(async () => a.reject(new Error("Current scan failed")));
    expect(screen.getByRole("alert").textContent).toContain("Auswertung ist fehlgeschlagen");
    expect(screen.queryByText(/Current scan failed/)).toBeNull();
    expect(screen.getByAltText("Vorschau des ausgewählten Kassenbons").getAttribute("src")).toBe("/images/a.jpg");
    vi.mocked(api.extractReceipt).mockResolvedValueOnce(scan("a"));
    await click("Mit fixture.test analysieren");
    expect(screen.getByDisplayValue("Shop a")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expectNoWrite();
  });

  it("accepts only the replacement scan, keeps its photo and saves its source once", async () => {
    const click = start();
    const a = await pendingScan(click);
    await click("Einkäufe");
    await click("Neuen Bon hinzufügen");
    const b = scan("b");
    await chooseImage(click, b);
    const next = deferred<ExtractionResponse>();
    vi.mocked(api.extractReceipt).mockReturnValueOnce(next.promise);
    await click("Mit fixture.test analysieren");
    await act(async () => a.resolve(scan("a")));
    expect(screen.getByAltText("Kassenbon während der Analyse").getAttribute("src")).toBe("/images/b.jpg");
    await act(async () => next.resolve(b));
    await click("Originalbon");
    expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe("/images/b.jpg");
    await click("Weiter");
    expectNoWrite();
    const receipt = saved(b);
    vi.mocked(api.saveReceipt).mockResolvedValue({ id: receipt.id, receipt });
    await click(/Einkauf speichern/);
    expect(api.saveReceipt).toHaveBeenCalledExactlyOnceWith({
      clientMutationId: expect.any(String), status: "confirmed", draft: b.draft,
      attachment: b.attachment, extractionId: b.extraction.id
    });
    expect(api.updateReceipt).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Shop b" })).toBeTruthy();
  });

  it("does not reopen review when a cancelled import finishes after Back", async () => {
    const click = start();
    const pending = await pendingImport(click);
    await click(/Zurück/);
    await act(async () => pending.resolve(scan("a")));
    expect(screen.getByAltText("Vorschau des ausgewählten Kassenbons").getAttribute("src")).toBe("/images/a.jpg");
    expectNoWrite();
  });

  it.each(["success", "failure"])("ignores import %s when the image changes on the same screen", async (outcome) => {
    const click = start();
    const pending = await pendingImport(click);
    await chooseImage(click, scan("b"), "Anderes Bild wählen");
    await act(async () => {
      if (outcome === "success") pending.resolve(scan("a"));
      else pending.reject(new Error("Old import failed"));
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByAltText("Vorschau des Originalbons").getAttribute("src")).toBe("/images/b.jpg");
    expectNoWrite();
  });

  it.each(["success", "failure"])("starts import B while A is pending and ignores late A %s", async (outcome) => {
    const click = start();
    const a = await pendingImport(click);
    await chooseImage(click, scan("b"), "Anderes Bild wählen");
    const content = '{"merchantName":"B"}';
    fireEvent.change(screen.getByLabelText("Antwort aus ChatGPT"), { target: { value: content } });
    const b = deferred<ExtractionResponse>();
    vi.mocked(api.importChatGptReceipt).mockReturnValueOnce(b.promise);
    await click(/JSON prüfen und übernehmen/);
    expect(api.importChatGptReceipt).toHaveBeenLastCalledWith(content, expect.objectContaining({ name: "b.jpg" }));
    await act(async () => {
      if (outcome === "success") a.resolve(scan("a"));
      else a.reject(new Error("Old import failed"));
    });
    expect(screen.getByDisplayValue(content)).toBeTruthy();
    expect(screen.getByAltText("Vorschau des Originalbons").getAttribute("src")).toBe("/images/b.jpg");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/übernommen\. Bitte/)).toBeNull();
    const submit = screen.getByRole("button", { name: /JSON wird geprüft/ });
    expect(submit.hasAttribute("disabled")).toBe(true);
    await click(/JSON wird geprüft/);
    expect(api.importChatGptReceipt).toHaveBeenCalledTimes(2);
    await act(async () => b.resolve(scan("b")));
    expect(screen.getByDisplayValue("Shop b")).toBeTruthy();
    expectNoWrite();
  });

  it("ignores a native picker result returned after leaving capture", async () => {
    const click = start();
    const picker = deferred<File>();
    vi.mocked(selectNativeImage).mockReturnValueOnce(picker.promise);
    vi.mocked(api.prepareReceiptImage).mockResolvedValue(scan("a").attachment);
    await click("Neuen Bon hinzufügen");
    await click("Foto aufnehmen");
    await click("Einkäufe");
    await click("Neuen Bon hinzufügen");
    await act(async () => picker.resolve(new File(["a"], "a.jpg", { type: "image/jpeg" })));
    expect(screen.queryByRole("img")).toBeNull();
    expect(api.prepareReceiptImage).not.toHaveBeenCalled();
    expectNoWrite();
  });
});
