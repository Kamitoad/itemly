// @vitest-environment jsdom
import { click } from "./native-capture-setup.js";
import { File as NodeFile } from "node:buffer";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import App from "../src/App.js";
import * as native from "../src/native/api.js";
import { selectNativeImage } from "../src/native/image-picker.js";
import { state } from "./native-storage.js";

async function importReceipt(source: unknown, image?: File) {
  render(<StrictMode><App /></StrictMode>);
  await click("Neuen Bon hinzufügen");
  if (image) {
    vi.mocked(selectNativeImage).mockResolvedValueOnce(image);
    await click("Bild aus Galerie wählen");
    await screen.findByText(image.name);
  }
  await click("ChatGPT-JSON importieren");
  fireEvent.change(screen.getByLabelText("Antwort aus ChatGPT"), { target: { value: JSON.stringify(source) } });
  await click("JSON prüfen und übernehmen");
  await screen.findByRole("button", { name: "Weiter" });
}

async function reopen(merchant: RegExp) {
  await click(/Zum Verlauf/);
  await click(merchant);
  await screen.findByRole("button", { name: "Beleg bearbeiten" });
  const { receipts } = await native.loadHistory();
  expect(receipts).toHaveLength(1);
  return (await native.loadReceipt(receipts[0].id)).receipt;
}

async function snapshot() {
  const { receipts, images, mutations, auditEvents } = await native.createNativeBackup({ lastCurrency: "EUR", theme: "dark" });
  return { receipts, images, mutations, auditEvents };
}

function amount(name: RegExp) {
  return screen.getByRole<HTMLInputElement>("textbox", { name });
}

it("T1: adds an omitted line before save, discards an edit and audits only the explicit update", async () => {
  vi.stubGlobal("File", NodeFile);
  const bytes = readFileSync("tests/fixtures/receipt-399.png");
  const source = {
    merchantName: "TESTMARKT 42", currency: "EUR", totalMinor: 399,
    items: [{ rawName: "TEE", quantity: "1.000", quantityUnit: "Stk", unitPriceMinor: 149, lineTotalMinor: 149 }]
  };
  await importReceipt(source, new File([new Uint8Array(bytes)], "receipt-399.png", { type: "image/png" }));
  await click(/＋ Artikel/);
  fireEvent.change(screen.getByLabelText("Produktname"), { target: { value: "Birnen" } });
  fireEvent.change(amount(/^Positionssumme/), { target: { value: "2,50" } });
  fireEvent.blur(amount(/^Positionssumme/));
  await click("Weiter");
  expect(state.records).toHaveLength(0);
  await click("Einkauf speichern");
  const first = await reopen(/TESTMARKT 42/);
  const before = await snapshot();
  const row = before.receipts[0];
  expect(first).toMatchObject({
    revision: 1, status: "confirmed", validationState: "balanced",
    draft: { totalMinor: 399, items: [source.items[0], { normalizedName: "Birnen", lineTotalMinor: 250 }] }
  });
  expect(row.id).toBe(first.id);
  expect(JSON.parse(row.extraction_json!).rawResult).toEqual(source);
  expect(before.images).toMatchObject([{ dataBase64: bytes.toString("base64") }]);
  expect(before.mutations).toEqual([]);
  expect(before.auditEvents).toEqual([]);

  async function rename() {
    await click("Artikel Birnen bearbeiten");
    const input = screen.getByLabelText<HTMLInputElement>("Produktname");
    expect(input.value).toBe("Birnen");
    fireEvent.change(input, { target: { value: "Bio-Birnen" } });
    expect(screen.getByDisplayValue("Bio-Birnen")).toBeTruthy();
  }
  await rename();
  const discard = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
  await click("Bearbeitung abbrechen");
  expect(discard).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Bearbeitung abbrechen?"));
  await screen.findByRole("button", { name: "Beleg bearbeiten" });
  expect(await snapshot()).toEqual(before);
  expect(await reopen(/TESTMARKT 42/)).toEqual(first);

  await rename();
  await click("Weiter");
  expect(await snapshot()).toEqual(before);
  await click("Änderungen speichern");
  const edited = await reopen(/TESTMARKT 42/);
  expect(edited).toMatchObject({
    id: first.id, revision: 2, status: "confirmed", attachment: first.attachment,
    draft: { totalMinor: 399, items: [first.draft.items[0], { ...first.draft.items[1], normalizedName: "Bio-Birnen" }] }
  });
  const after = await snapshot();
  expect(after.images).toEqual(before.images);
  expect(after.receipts).toEqual([{ ...row, revision: 2, draft_json: JSON.stringify(edited.draft) }]);
  const update = { receipt_id: first.id, action: "update" };
  expect(after.mutations).toMatchObject([update]);
  expect(after.auditEvents).toMatchObject([{ ...update, old_value: row.draft_json, new_value: after.receipts[0].draft_json }]);
});

it("T2: preserves the caret, cancels a warning, reopens the acknowledged draft and confirms a balanced correction", async () => {
  const user = userEvent.setup();
  const source = { merchantName: "Testmarkt", currency: "CAD", totalMinor: 129, items: [{ rawName: "COFFEE RAW", lineTotalMinor: 129 }] };
  await importReceipt(source);
  const line = amount(/^Positionssumme/);
  expect(line.value).toBe("1,29");
  await user.click(line);
  for (const [key, value] of [["{End}{Backspace}", "1,2"], ["{Backspace}", "1,"], ["3", "1,3"], ["2", "1,32"]]) {
    await user.keyboard(key);
    expect(document.activeElement).toBe(line);
    expect(line.value).toBe(value);
    expect([line.selectionStart, line.selectionEnd]).toEqual([value.length, value.length]);
  }
  await user.tab();
  expect(document.activeElement).not.toBe(line);
  expect(line.value).toBe("1,32");

  async function warning() {
    await click("Weiter");
    await click("Einkauf speichern");
    const dialog = within(screen.getByRole("dialog", { name: "Beleg mit Prüfbedarf speichern?" }));
    expect(dialog.getByText(/1,29/)).toBeTruthy();
    expect(dialog.getByText(/1,32/)).toBeTruthy();
    expect(state.records).toHaveLength(0);
    return dialog;
  }
  const dialog = await warning();
  await user.click(dialog.getByRole("button", { name: "Zurück zur Prüfung" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(amount(/^Positionssumme/).value).toBe("1,32");
  expect(amount(/^Gedruckter Gesamtbetrag/).value).toBe("1,29");
  const retry = await warning();
  await user.click(retry.getByRole("button", { name: "Trotzdem als Entwurf speichern" }));
  const draft = await reopen(/Testmarkt/);
  expect(draft).toMatchObject({
    revision: 1, status: "draft", validationState: "discrepancy",
    draft: { totalMinor: 129, items: [{ lineTotalMinor: 132 }], fieldSources: { "items[0].lineTotalMinor": "user_entered" } }
  });
  const original = state.records[0].extraction_json;
  expect(JSON.parse(original!).rawResult).toEqual(source);
  await click("Beleg bearbeiten");
  const reopened = amount(/^Positionssumme/);
  expect(reopened.value).toBe("1,32");
  expect(amount(/^Gedruckter Gesamtbetrag/).value).toBe("1,29");
  await user.clear(reopened);
  await user.type(reopened, "1,29");
  await user.tab();
  await click("Weiter");
  await click("Änderungen speichern");
  expect(await reopen(/Testmarkt/)).toMatchObject({
    id: draft.id, revision: 2, status: "confirmed", validationState: "balanced",
    draft: { totalMinor: 129, items: [{ id: draft.draft.items[0].id, lineTotalMinor: 129 }] }
  });
  expect(state.records[0].extraction_json).toBe(original);
});
