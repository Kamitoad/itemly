// @vitest-environment jsdom
import { click } from "./native-capture-setup.js";
import { File as NodeFile } from "node:buffer";
import { readFileSync } from "node:fs";
import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ScanInput } from "../shared/automatic-scan.js";
import { parseNativeBackup } from "../shared/native-backup.js";
import { createUuid } from "../shared/receipt.js";
import App from "../src/App.js";
import * as native from "../src/native/api.js";
import { selectNativeImage } from "../src/native/image-picker.js";
import { state } from "./native-storage.js";
import { offlineClient } from "./offline-client.js";

const lines = [
  { rawName: "TEE", quantity: "1.000", quantityUnit: "Stk", unitPriceMinor: 149, lineTotalMinor: 149 },
  { rawName: "BIRNEN", quantity: "0.625", quantityUnit: "kg", unitPriceMinor: 400, lineTotalMinor: 250 }
];
const source = { merchantName: "TESTMARKT 42", currency: "EUR", items: lines, totalMinor: 399 };
const content = (value: unknown): ScanInput => ({ kind: "content", content: JSON.stringify(value) });
const valid = content(source);
const malformed: ScanInput = { kind: "content", content: "{" };
const invalid = content({ totalMinor: "3,99" });
const approve = "Mit Testdienst analysieren";

let uploads = 0;
function network(): never {
  uploads++;
  throw new Error("Unexpected network access");
}
beforeEach(() => {
  uploads = 0;
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("fetch", network);
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(network);
});
afterEach(() => expect(uploads).toBe(0));

function bytes(total = 399) {
  return readFileSync(`tests/fixtures/receipt-${total}.png`);
}

async function pick(total = 399, button = "Foto aufnehmen") {
  const file = new File([new Uint8Array(bytes(total))], `receipt-${total}.png`, { type: "image/png" });
  vi.mocked(selectNativeImage).mockResolvedValueOnce(file);
  await click(button);
  await screen.findByText(file.name);
  return file;
}

async function start(sim: ReturnType<typeof offlineClient>, total = 399, button?: string) {
  render(<StrictMode><App analysisClient={sim.client} /></StrictMode>);
  await click("Neuen Bon hinzufügen");
  const file = await pick(total, button);
  window.dispatchEvent(new Event("online"));
  expect(sim.scans.size).toBe(0);
  expect(sim.attempts).toHaveLength(0);
  expect(state.records).toHaveLength(0);
  expect(state.images.size).toBe(1);
  expect([...state.images.values()][0]).toBe(bytes(total).toString("base64"));
  return file;
}

async function reopen(total = 399) {
  await screen.findByRole("button", { name: "Beleg bearbeiten" });
  const history = (await native.loadHistory()).receipts;
  expect(history).toHaveLength(1);
  const { receipt } = await native.loadReceipt(history[0].id);
  expect(receipt.attachment?.imageUrl).toBe("data:image/png;base64," + bytes(total).toString("base64"));
  return receipt;
}

async function original(id: string) {
  const backup = await parseNativeBackup(JSON.stringify(await native.createNativeBackup({ lastCurrency: "EUR", theme: "dark" })));
  const row = backup.receipts.find(entry => entry.id === id)!;
  return JSON.parse(row.extraction_json!).rawResult;
}

it("S1: declines analysis and saves the camera image manually with no client call", async () => {
  const sim = offlineClient([valid]);
  await start(sim);
  await click("Mit Bild manuell erfassen");
  fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Manual" } });
  await click("Als Entwurf");
  expect((await reopen()).draft.merchantName).toBe("Manual");
  expect(sim.scans.size).toBe(0);
});

it("S1/S6: imports pasted JSON with the selected gallery image after budget denial", async () => {
  const sim = offlineClient([valid], { monthly: 0 });
  await start(sim, 399, "Bild aus Galerie wählen");
  await click(approve);
  await screen.findByRole("alert");
  await click("ChatGPT-JSON importieren");
  fireEvent.change(screen.getByLabelText("Antwort aus ChatGPT"), { target: { value: JSON.stringify(source) } });
  await click("JSON prüfen und übernehmen");
  await click("Als Entwurf");
  const receipt = await reopen();
  expect(receipt.draft.items).toMatchObject(lines);
  expect(await original(receipt.id)).toEqual(source);
  expect(sim.attempts).toHaveLength(0);
});

it("S2/S7: reviews both lines, confirms currency and replays the exact native save once", async () => {
  const raw = { ...source, fieldSources: { currency: "uncertain" } };
  const sim = offlineClient([content(raw)]);
  const save = vi.spyOn(native, "saveReceipt");
  const file = await start(sim);
  const button = screen.getByRole("button", { name: approve });
  act(() => { button.click(); button.click(); });
  await screen.findByDisplayValue(source.merchantName);
  expect(sim.scans.size).toBe(1);
  expect(sim.attempts).toHaveLength(1);
  expect(sim.attempts[0].file).toBe(file);
  expect(screen.getAllByLabelText("Händler")).toHaveLength(1);
  for (const [index, line] of lines.entries()) {
    if (index) await click(/BIRNEN/);
    expect(screen.getByText(line.rawName, { selector: "code" })).toBeTruthy();
    expect((screen.getByLabelText("Menge") as HTMLInputElement).value).toBe(line.quantity);
    expect((screen.getByRole("textbox", { name: /^Positionssumme/ }) as HTMLInputElement).value).toBe(index ? "2,50" : "1,49");
  }
  expect((screen.getByLabelText("Gedruckter Gesamtbetrag") as HTMLInputElement).value).toBe("3,99");
  expect(save).not.toHaveBeenCalled();
  expect(state.records).toHaveLength(0);
  await click("EUR bestätigen");
  await click("Weiter");
  await click("Einkauf speichern");
  const receipt = await reopen();
  expect(save).toHaveBeenCalledOnce();
  const [input] = save.mock.calls[0];
  expect(input.clientMutationId).not.toBe(sim.attempts[0].scanId);
  expect(input.draft.fieldSources.currency).toBe("user_entered");
  expect((await native.saveReceipt(structuredClone(input))).id).toBe(receipt.id);
  expect(state.records).toHaveLength(1);
  const again = (await native.loadReceipt(receipt.id)).receipt;
  expect(again).toEqual(receipt);
  expect(again).toMatchObject({ status: "confirmed", revision: 1, draft: source });
  expect(await original(receipt.id)).toEqual(raw);
});

it.each(["draft", "correct"])("S5: shows a one-cent difference after one attempt and lets the user %s", async action => {
  const raw = { ...source, totalMinor: 400 };
  const sim = offlineClient([content(raw), valid]);
  await start(sim, 400);
  await click(approve);
  const difference = await screen.findByText("Differenz");
  expect(difference.parentElement?.textContent).toContain("0,01");
  expect((screen.getByLabelText("Gedruckter Gesamtbetrag") as HTMLInputElement).value).toBe("4,00");
  await click("Weiter");
  await click("Einkauf speichern");
  const warning = screen.getByRole("dialog");
  expect(within(warning).getByText(/0,01/)).toBeTruthy();
  expect(state.records).toHaveLength(0);
  if (action === "draft") {
    await click("Trotzdem als Entwurf speichern");
  } else {
    fireEvent.click(within(warning).getByRole("button", { name: "Zurück zur Prüfung" }));
    const price = screen.getByRole("textbox", { name: /^Positionssumme/ });
    fireEvent.change(price, { target: { value: "1,50" } });
    fireEvent.blur(price);
    expect(state.records).toHaveLength(0);
    await click("Weiter");
    await click("Einkauf speichern");
  }
  const receipt = await reopen(400);
  if (action === "draft") {
    expect(receipt).toMatchObject({ status: "draft", draft: raw, calculations: { differenceMinor: 1 } });
  } else {
    expect(receipt).toMatchObject({ status: "confirmed", draft: {
      totalMinor: 400, items: [{ rawName: "TEE", lineTotalMinor: 150 }, lines[1]]
    }, calculations: { differenceMinor: 0 } });
  }
  expect(await original(receipt.id)).toEqual(raw);
  expect(sim.attempts).toHaveLength(1);
});

it.each([["malformed", malformed], ["invalid", invalid]] as const)(
  "S3: retries %s once on the same image after explicit approval", async (kind, first) => {
    const sim = offlineClient([first, valid]);
    const file = await start(sim);
    expect(screen.getByText(/zweiter Versuch.*Kosten/)).toBeTruthy();
    expect(screen.getByText(/erlaubst du einen zweiten Versuch/)).toBeTruthy();
    await click(approve);
    await screen.findByDisplayValue(source.merchantName);
    expect(sim.outcomes).toEqual([kind, "review"]);
    expect(sim.attempts).toHaveLength(2);
    expect(sim.attempts[0].file).toBe(file);
    expect(sim.attempts[1].file).toBe(file);
    expect(sim.attempts[1].scanId).toBe(sim.attempts[0].scanId);
    expect(state.records).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Corrected" } });
    await click("Als Entwurf");
    const receipt = await reopen();
    expect(receipt.draft.merchantName).toBe("Corrected");
    expect(await original(receipt.id)).toEqual(source);
  }
);

it("S4: stops at two invalid responses even with spare budget, then saves manually with the photo", async () => {
  const sim = offlineClient([malformed, invalid, valid], { perScan: 3, monthly: 3 });
  await start(sim);
  await click(approve);
  await screen.findByRole("alert");
  expect(sim.outcomes).toEqual(["malformed", "invalid"]);
  expect(state.records).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Foto aufnehmen" })).toBeTruthy();
  await click("Mit Bild manuell erfassen");
  fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Fallback" } });
  await click("Als Entwurf");
  const receipt = await reopen();
  expect(receipt).toMatchObject({ status: "draft", draft: { merchantName: "Fallback" } });
  expect(state.records[0].extraction_json).toBeNull();
  expect(sim.attempts).toHaveLength(2);
});

it("S5: sends unknown currency and a missing optional value to review once", async () => {
  const raw = { ...source, currency: "ZZZ" };
  const sim = offlineClient([content(raw), valid]);
  await start(sim);
  await click(approve);
  await screen.findByText(/ZZZ wird nicht unterstützt/);
  await click("Als Entwurf");
  const receipt = await reopen();
  expect(receipt).toMatchObject({ status: "draft", draft: { currency: "ZZZ", purchasedDate: null } });
  expect(await original(receipt.id)).toEqual(raw);
  expect(sim.attempts).toHaveLength(1);
});

it.each(["refused", "unreadable", "credentials", "timeout", "transport", "provider"] as const)(
  "S6: stops on %s and keeps offline alternatives", async kind => {
    const sim = offlineClient([{ kind }, valid]);
    await start(sim);
    await click(approve);
    await screen.findByRole("alert");
    window.dispatchEvent(new Event("online"));
    expect(sim.attempts).toHaveLength(1);
    expect(state.records).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Mit Bild manuell erfassen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ChatGPT-JSON importieren" })).toBeTruthy();
  }
);

it.each(["success", "failure"] as const)("S6: ignores a cancelled second photo's late %s while editing the first purchase", async outcome => {
  let resolve!: (reply: ScanInput) => void;
  let reject!: (error: Error) => void;
  const delayed = new Promise<ScanInput>((yes, no) => { resolve = yes; reject = no; });
  const sim = offlineClient([valid, delayed]);
  await start(sim);
  await click(approve);
  await click("Weiter");
  await click("Einkauf speichern");
  const saved = await reopen();
  await click(/Neuer Bon/);
  await pick(400);
  await click(approve);
  await click("Analyse abbrechen");
  expect(sim.attempts[1].signal.aborted).toBe(true);
  await click("Einkäufe");
  await click(/TESTMARKT 42/);
  await click("Beleg bearbeiten");
  fireEvent.change(screen.getByLabelText("Händler"), { target: { value: "Edited first" } });
  await act(async () => {
    if (outcome === "success") resolve(content({ ...source, merchantName: "Late", totalMinor: 400 }));
    else reject(new Error("Late error"));
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByDisplayValue("Edited first")).toBeTruthy();
  await click("Originalbon");
  expect(screen.getByAltText("Originaler Kassenbon").getAttribute("src")).toBe(saved.attachment!.imageUrl);
  expect((await native.loadReceipt(saved.id)).receipt).toEqual(saved);
  await click("Weiter");
  await click("Änderungen speichern");
  const edited = await reopen();
  expect(edited).toMatchObject({ id: saved.id, revision: 2, draft: { merchantName: "Edited first", totalMinor: 399 } });
  expect(await original(saved.id)).toEqual(source);
  expect(sim.attempts).toHaveLength(2);
});

it.each([
  ["per-scan cap", { perScan: 1 }],
  ["monthly cap", { monthly: 1 }],
  ["no retry permission", { retryAuthorized: false }]
] as const)("S3/S6: checks %s before retrying", async (_, limits) => {
  const sim = offlineClient([invalid, valid], limits);
  await start(sim);
  await click(approve);
  await screen.findByRole("alert");
  expect(sim.outcomes).toEqual(["invalid"]);
  expect(sim.attempts).toHaveLength(1);
  expect(state.records).toHaveLength(0);
});

it("S6: cancellation before an invalid response suppresses its retry", async () => {
  let finish!: (reply: ScanInput) => void;
  const delayed = new Promise<ScanInput>(resolve => { finish = resolve; });
  const sim = offlineClient([delayed, valid]);
  await start(sim);
  await click(approve);
  await click("Analyse abbrechen");
  await act(async () => finish(malformed));
  expect(sim.attempts).toHaveLength(1);
  expect(sim.outcomes).toEqual(["malformed"]);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Mit Bild manuell erfassen" })).toBeTruthy();
  expect(state.records).toHaveLength(0);
});

it("S7: coalesces concurrent requests and reserves the last unit before a delayed reply", async () => {
  let finish!: (reply: ScanInput) => void;
  const delayed = new Promise<ScanInput>(resolve => { finish = resolve; });
  const sim = offlineClient([delayed, valid], { monthly: 1 });
  const file = await start(sim);
  await click(approve);
  const request = sim.attempts[0];
  const duplicate = sim.client.analyze({ ...request });
  await expect(sim.client.analyze({ ...request, scanId: createUuid() })).rejects.toThrow("Budget exhausted");
  await expect(sim.client.analyze({ ...request, file: new File([], "other.png") })).rejects.toThrow("Different photo");
  expect(sim.attempts).toHaveLength(1);
  expect(request.file).toBe(file);
  await act(async () => finish(valid));
  await expect(duplicate).resolves.toMatchObject({ draft: source });
  await screen.findByDisplayValue(source.merchantName);
  expect(state.records).toHaveLength(0);
  expect(sim.attempts).toHaveLength(1);
});
