import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { calculateReceipt, createEmptyDraft, createEmptyItem, createUuid } from "../shared/receipt.js";
import { applyCurrencyPreference, confirmCurrency } from "../shared/currency.js";
import { setTaxTreatment, updateReceiptItem } from "../shared/receipt-edit.js";
import { parseNativeBackup } from "../shared/native-backup.js";
import { receiptValidationCases, taxBackupCases, taxFixture, validationDraft } from "./receipt-validation-cases.js";

type TestRow = {
  id: string;
  client_mutation_id: string;
  status: string;
  scanned_at: string;
  confirmed_at: string | null;
  draft_json: string;
  attachment_json: string | null;
  image_sha256: string | null;
  extraction_json: string | null;
};

const state = vi.hoisted(() => ({
  db: null as DatabaseSync | null,
  records: [] as TestRow[],
  images: new Map<string, string>(),
  failImageWrite: false,
  unreadableImage: null as "permission" | "blob" | "empty" | null
}));

vi.mock("@capacitor-community/sqlite", async () => ({
  CapacitorSQLite: {},
  SQLiteConnection: class {
    async createConnection() {
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys = ON;");
      state.db = db;
      function refresh() { state.records = db.prepare("SELECT * FROM receipts").all() as TestRow[]; }
      return {
        open: async () => undefined,
        execute: async (sql: string) => { db.exec(sql); },
        query: async (sql: string, values: string[] = []) => {
          return { values: db.prepare(sql).all(...values) };
        },
        run: async (sql: string, values: (string | number | null)[]) => {
          const result = db.prepare(sql).run(...values);
          refresh();
          return { changes: { changes: Number(result.changes) } };
        },
        beginTransaction: async () => { db.exec("BEGIN IMMEDIATE"); },
        commitTransaction: async () => { db.exec("COMMIT"); refresh(); },
        rollbackTransaction: async () => { db.exec("ROLLBACK"); refresh(); }
      };
    }
  }
}));

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Filesystem: {
    readdir: async () => ({ files: [...state.images.keys()].map((path) => ({ name: path.split("/").at(-1) })) }),
    deleteFile: async ({ path }: { path: string }) => { state.images.delete(path); },
    stat: async ({ path }: { path: string }) => {
      if (!state.images.has(path)) throw new Error("File not found");
      return { size: state.images.get(path)!.length };
    },
    readFile: async ({ path }: { path: string }) => {
      if (state.unreadableImage === "permission") throw new Error("Permission denied");
      if (state.unreadableImage === "blob") return { data: new Blob(["image"]) };
      if (state.unreadableImage === "empty") return { data: "" };
      const data = state.images.get(path);
      if (!data) throw new Error("File not found");
      return { data };
    },
    writeFile: async ({ path, data }: { path: string; data: string }) => {
      if (state.failImageWrite) throw new Error("Disk full");
      state.images.set(path, data);
    }
  }
}));

import * as nativeApi from "../src/native/api.js";

beforeEach(() => {
  state.db?.exec("DELETE FROM receipt_audit_events; DELETE FROM receipt_mutations; DELETE FROM receipts;");
  state.records.length = 0;
  state.images.clear();
  state.unreadableImage = null;
});

describe("phone-local receipt adapter", () => {
  it.each(receiptValidationCases)("preserves create/update validation for $name", async ({ change, state: expectedState, error }) => {
    const draft = validationDraft(change);
    const input = { clientMutationId: createUuid(), status: "confirmed" as const, draft, attachment: null, extractionId: null };
    let saved;
    if (error) {
      await expect(nativeApi.saveReceipt(input)).rejects.toThrow(error);
      expect((await nativeApi.loadHistory()).receipts).toHaveLength(0);
      saved = await nativeApi.saveReceipt({ ...input, status: "draft" });
    } else {
      saved = await nativeApi.saveReceipt(input);
      expect((await nativeApi.saveReceipt(input)).id).toBe(saved.id);
    }
    expect(saved.receipt).toMatchObject({ validationState: expectedState, revision: 1 });
    const update = { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed" as const, draft };
    if (error) {
      await expect(nativeApi.updateReceipt(saved.id, update)).rejects.toThrow(error);
      expect((await nativeApi.loadReceipt(saved.id)).receipt).toMatchObject({ revision: 1, status: "draft" });
      await nativeApi.updateReceipt(saved.id, { ...update, status: "draft" });
    } else {
      await nativeApi.updateReceipt(saved.id, update);
      expect((await nativeApi.updateReceipt(saved.id, update)).receipt.revision).toBe(2);
    }
    expect((await nativeApi.loadReceipt(saved.id)).receipt).toMatchObject({ validationState: expectedState, revision: 2, draft: { totalMinor: draft.totalMinor, items: draft.items } });
    expect((await nativeApi.loadHistory()).receipts).toHaveLength(1);
  });

  async function createBackupFixture() {
    const bytes = new TextEncoder().encode("backup-image");
    const file = { name: "receipt.jpg", type: "image/jpeg", size: bytes.byteLength, arrayBuffer: async () => bytes.buffer } as unknown as File;
    const imported = await nativeApi.importChatGptReceipt('{"merchantName":"Original shop","currency":"CAD","totalMinor":250,"items":[{"rawName":"Eggs","lineTotalMinor":250,"quantity":"1.000001","uncertainties":["sku"]}]}', file);
    const saved = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "confirmed", draft: imported.draft, attachment: imported.attachment, extractionId: imported.extraction.id });
    await nativeApi.updateReceipt(saved.id, { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed", draft: { ...saved.receipt.draft, notes: "Reviewed" } });
    await nativeApi.changeReceiptDeleted(saved.id, { clientMutationId: createUuid(), expectedRevision: 2 }, true);
    await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "draft", draft: createEmptyDraft(), attachment: null, extractionId: null });
    return nativeApi.createNativeBackup({ lastCurrency: "CAD", theme: "dark" });
  }

  function clearDatabase() {
    state.db!.exec("DELETE FROM receipt_audit_events; DELETE FROM receipt_mutations; DELETE FROM receipts;");
    state.images.clear();
  }

  it.each(taxBackupCases)("restores $treatment tax and evidence from an Android backup", async ({ treatment, total, status }) => {
    const json = taxFixture(treatment, total);
    const { draft, extraction } = await nativeApi.importChatGptReceipt(json, null);
    if (treatment === "legacy") {
      delete draft.fieldSources.taxTreatment;
      draft.taxTreatment = "additional";
    }
    const { id } = await nativeApi.saveReceipt({ clientMutationId: createUuid(), draft, status, attachment: null, extractionId: extraction.id });
    if (treatment === "legacy") {
      state.db!.prepare("UPDATE receipts SET draft_json = json_remove(draft_json, '$.taxTreatment') WHERE id = ?").run(id);
      delete draft.taxTreatment;
    }
    const before = (await nativeApi.loadReceipt(id)).receipt;
    const backup = await nativeApi.createNativeBackup({ lastCurrency: "EUR", theme: null });
    clearDatabase();
    if (treatment === "additional") {
      const ambiguous = structuredClone(backup);
      ambiguous.receipts[0].draft_json = JSON.stringify({ ...draft, taxTreatment: "unknown" });
      await expect(nativeApi.restoreNativeBackup(ambiguous)).rejects.toThrow("ausgeglichen");
      expect((await nativeApi.loadHistory()).receipts).toHaveLength(0);
    }
    await nativeApi.restoreNativeBackup(await parseNativeBackup(JSON.stringify(backup)));
    const restored = (await nativeApi.loadReceipt(id)).receipt;
    expect(restored).toEqual(before);
    expect(restored.draft).toEqual(draft);
    expect(JSON.parse(state.records[0].extraction_json!).rawResult).toEqual(JSON.parse(json));
    expect(restored.calculations).toMatchObject({ calculatedTotalMinor: status === "draft" ? null : total, isBalanced: status === "confirmed" });
    expect((await nativeApi.loadHistory()).receipts[0].validationState).toBe(status === "draft" ? "incomplete" : "balanced");
    if (treatment === "conflict") {
      const update = { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed" as const, draft: restored.draft };
      await expect(nativeApi.updateReceipt(id, update)).rejects.toThrow("Steuer");
      const taxConfirmation = { receiptMinor: 19, adjustmentsMinor: 17 };
      await nativeApi.updateReceipt(id, { ...update, draft: { ...restored.draft, taxConfirmation } });
      expect((await nativeApi.loadReceipt(id)).receipt).toMatchObject({ revision: 2, status: "confirmed",
        draft: { taxConfirmation, taxRowsMinor: 17 }, calculations: { isBalanced: true, calculatedTotalMinor: 399 } });
    }
    if (treatment === "legacy" || treatment === "unknown") {
      const update = { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed" as const, draft: restored.draft };
      await expect(nativeApi.updateReceipt(id, update)).rejects.toThrow("Steuer");
      expect((await nativeApi.loadReceipt(id)).receipt).toEqual(before);
      await nativeApi.updateReceipt(id, { ...update, draft: setTaxTreatment(restored.draft, "additional") });
      expect((await nativeApi.loadReceipt(id)).receipt).toMatchObject({ revision: 2, status: "confirmed", draft: { taxTreatment: "additional", taxTotalMinor: 19 } });
    }
  });

  it.each(["missing", "permission", "blob", "empty"] as const)("keeps active and trashed receipt data accessible with %s image bytes", async (failure) => {
    const backup = await createBackupFixture();
    const imageRow = backup.receipts.find((row) => row.attachment_json)!;
    const originalAttachment = JSON.parse(imageRow.attachment_json!);
    const originalDraft = JSON.parse(imageRow.draft_json);
    const databaseSnapshot = () => ({
      receipts: state.db!.prepare("SELECT * FROM receipts ORDER BY id").all(),
      audit: state.db!.prepare("SELECT * FROM receipt_audit_events ORDER BY id").all(),
      mutations: state.db!.prepare("SELECT * FROM receipt_mutations ORDER BY id").all()
    });
    const before = databaseSnapshot();
    if (failure === "missing") state.images.delete(`receipts/${originalAttachment.token}`);
    else state.unreadableImage = failure;

    expect((await nativeApi.loadHistory("Original shop", true)).receipts).toHaveLength(1);
    const { receipt } = await nativeApi.loadReceipt(imageRow.id);
    expect(receipt).toMatchObject({ id: imageRow.id, revision: imageRow.revision, deletedAt: imageRow.deleted_at, status: imageRow.status, attachmentWarning: "unavailable" });
    expect(receipt.draft).toEqual(originalDraft);
    expect(receipt.calculations).toEqual(calculateReceipt(originalDraft));
    expect(receipt.attachment).toEqual({ ...originalAttachment, imageUrl: "" });
    expect(databaseSnapshot()).toEqual(before);
    await expect(nativeApi.createNativeBackup(backup.preferences)).rejects.toThrow();
    expect(databaseSnapshot()).toEqual(before);

    // Restore/edit/trash must retain the reference, not turn the receipt image-less.
    const restored = await nativeApi.changeReceiptDeleted(imageRow.id, { clientMutationId: createUuid(), expectedRevision: imageRow.revision }, false);
    expect(restored.receipt.attachmentWarning).toBe("unavailable");
    expect((await nativeApi.loadHistory("Original shop")).receipts).toHaveLength(1);
    const edited = await nativeApi.updateReceipt(imageRow.id, { clientMutationId: createUuid(), expectedRevision: restored.receipt.revision, status: "confirmed", draft: { ...receipt.draft, notes: "Still editable" } });
    expect(edited.receipt).toMatchObject({ attachment: { ...originalAttachment, imageUrl: "" }, attachmentWarning: "unavailable", draft: { notes: "Still editable", items: originalDraft.items, totalMinor: originalDraft.totalMinor } });
    await nativeApi.changeReceiptDeleted(imageRow.id, { clientMutationId: createUuid(), expectedRevision: edited.receipt.revision }, true);
    const after = state.db!.prepare("SELECT * FROM receipts WHERE id = ?").get(imageRow.id) as TestRow;
    expect(after.attachment_json).toBe(imageRow.attachment_json);
    expect(after.image_sha256).toBe(imageRow.image_sha256);
    expect(after.extraction_json).toBe(imageRow.extraction_json);
    await expect(nativeApi.createNativeBackup(backup.preferences)).rejects.toThrow();
  });

  it("returns readable images normally and does not flag receipts created without an image", async () => {
    const backup = await createBackupFixture();
    for (const row of backup.receipts) {
      const { receipt } = await nativeApi.loadReceipt(row.id);
      expect(receipt.attachmentWarning).toBeUndefined();
      if (row.attachment_json) expect(receipt.attachment?.imageUrl).toBe(`data:${backup.images[0].mimeType};base64,${backup.images[0].dataBase64}`);
      else expect(receipt.attachment).toBeNull();
    }
    expect((await nativeApi.createNativeBackup(backup.preferences)).images).toEqual(backup.images);
  });

  it.each(["draft_json", "attachment_json"] as const)("does not swallow invalid %s or database errors as image warnings", async (column) => {
    const backup = await createBackupFixture();
    const row = backup.receipts.find((value) => value.attachment_json)!;
    const original = row[column];
    for (const invalid of ["{broken", "{}", ""]) {
      state.db!.prepare(`UPDATE receipts SET ${column} = ? WHERE id = ?`).run(invalid, row.id);
      await expect(nativeApi.loadReceipt(row.id)).rejects.toThrow();
    }
    state.db!.prepare(`UPDATE receipts SET ${column} = ? WHERE id = ?`).run(original, row.id);
    const query = vi.spyOn(state.db!, "prepare").mockImplementation(() => { throw new Error("Database unavailable"); });
    try { await expect(nativeApi.loadReceipt(row.id)).rejects.toThrow("Database unavailable"); }
    finally { query.mockRestore(); }
  });

  it("round-trips complete backups including trash, exact quantities, original extraction and audit history", async () => {
    const backup = await createBackupFixture();
    const original = structuredClone(backup);
    clearDatabase();
    const validated = await parseNativeBackup(JSON.stringify(backup));
    await expect(nativeApi.restoreNativeBackup(validated)).resolves.toEqual({ lastCurrency: "CAD", theme: "dark" });
    const restored = await nativeApi.createNativeBackup(original.preferences);
    expect({ ...restored, exportedAt: original.exportedAt }).toEqual(original);
    expect((await nativeApi.loadHistory()).receipts).toHaveLength(1);
    expect((await nativeApi.loadHistory("", true)).receipts).toHaveLength(1);
    const archived = original.receipts.find((row) => row.deleted_at)!;
    expect((await nativeApi.loadReceipt(archived.id)).receipt.draft.items[0].quantity).toBe("1.000001");
    await nativeApi.changeReceiptDeleted(archived.id, { clientMutationId: createUuid(), expectedRevision: 3 }, false);
    expect((await nativeApi.loadHistory()).receipts).toHaveLength(2);
  });

  it("refuses restore into an installation containing only trash and leaves it untouched", async () => {
    const backup = await createBackupFixture();
    const before = JSON.stringify(state.records);
    await expect(nativeApi.restoreNativeBackup(backup)).rejects.toThrow("leeren Datenbank");
    expect(JSON.stringify(state.records)).toBe(before);
    expect(state.images.size).toBe(1);
  });

  it("restores formerly accepted currency codes without authorizing new confirmations", async () => {
    const backup = await createBackupFixture();
    const row = backup.receipts.find((entry) => entry.status === "confirmed")!;
    row.draft_json = JSON.stringify({ ...JSON.parse(row.draft_json), currency: "ZZZ" });
    clearDatabase();
    await nativeApi.restoreNativeBackup(backup);
    const { receipt } = await nativeApi.loadReceipt(row.id);
    expect(receipt).toMatchObject({ status: "confirmed", draft: { currency: "ZZZ" } });
    await expect(nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "confirmed",
      draft: receipt.draft, attachment: null, extractionId: null })).rejects.toThrow("Währung");
  });

  it("validates backup images, identities, relations, schema version and confirmed arithmetic before writing", async () => {
    const backup = await createBackupFixture();
    clearDatabase();
    const corrupted = structuredClone(backup); corrupted.images[0].dataBase64 = btoa("tampered");
    await expect(nativeApi.restoreNativeBackup(corrupted)).rejects.toThrow("Prüfsumme");
    const missing = structuredClone(backup); missing.images = [];
    await expect(nativeApi.restoreNativeBackup(missing)).rejects.toThrow("Bonbild");
    const duplicate = structuredClone(backup); duplicate.receipts.push(duplicate.receipts[0]);
    await expect(nativeApi.restoreNativeBackup(duplicate)).rejects.toThrow("doppelte");
    const dangling = structuredClone(backup); dangling.mutations[0].receipt_id = createUuid();
    await expect(nativeApi.restoreNativeBackup(dangling)).rejects.toThrow("Änderungsverlauf");
    const unbalanced = structuredClone(backup); const receipt = unbalanced.receipts.find((row) => row.status === "confirmed")!;
    receipt.draft_json = JSON.stringify({ ...JSON.parse(receipt.draft_json), totalMinor: 999 });
    await expect(nativeApi.restoreNativeBackup(unbalanced)).rejects.toThrow("ausgeglichen");
    const traversal = structuredClone(backup); traversal.images[0].token = "../../secret";
    await expect(nativeApi.restoreNativeBackup(traversal)).rejects.toThrow("unterstützte");
    await expect(parseNativeBackup("not json")).rejects.toThrow("gültiges JSON");
    await expect(nativeApi.restoreNativeBackup({ ...backup, version: 2 })).rejects.toThrow("unterstützte");
    expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipts").get()).toMatchObject({ count: 0 });
    expect(state.images.size).toBe(0);
  });

  it("rolls back all restored rows and cleans up newly written images if audit insertion fails", async () => {
    const backup = await createBackupFixture();
    clearDatabase();
    state.db!.exec("CREATE TEMP TRIGGER fail_restore BEFORE INSERT ON receipt_audit_events BEGIN SELECT RAISE(ABORT, 'Restore failed'); END;");
    try {
      await expect(nativeApi.restoreNativeBackup(backup)).rejects.toThrow("Restore failed");
      expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipts").get()).toMatchObject({ count: 0 });
      expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipt_mutations").get()).toMatchObject({ count: 0 });
      expect(state.images.size).toBe(0);
    } finally { state.db!.exec("DROP TRIGGER fail_restore;"); }
    await expect(nativeApi.restoreNativeBackup(backup)).resolves.toHaveProperty("lastCurrency", "CAD");
  });

  it("keeps a failed image restore empty and allows retry", async () => {
    const backup = await createBackupFixture();
    clearDatabase();
    state.failImageWrite = true;
    try {
      await expect(nativeApi.restoreNativeBackup(backup)).rejects.toThrow("Disk full");
      expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipts").get()).toMatchObject({ count: 0 });
    } finally { state.failImageWrite = false; }
    await expect(nativeApi.restoreNativeBackup(backup)).resolves.toHaveProperty("lastCurrency", "CAD");
  });

  it("serializes simultaneous restores and rejects the second without duplicating receipts", async () => {
    const backup = await createBackupFixture();
    clearDatabase();
    const results = await Promise.allSettled([nativeApi.restoreNativeBackup(backup), nativeApi.restoreNativeBackup(backup)]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipts").get()).toMatchObject({ count: 2 });
  });

  it("will not export a backup with a missing or damaged image", async () => {
    await createBackupFixture();
    const path = [...state.images.keys()][0];
    state.images.set(path, btoa("broken"));
    await expect(nativeApi.createNativeBackup({ lastCurrency: null, theme: null })).rejects.toThrow("Prüfsumme");
    state.images.delete(path);
    await expect(nativeApi.createNativeBackup({ lastCurrency: null, theme: null })).rejects.toThrow("Bonbild fehlt");
  });

  it("repairs an interrupted orphan image on an otherwise empty restore target", async () => {
    const backup = await createBackupFixture();
    clearDatabase();
    state.images.set(`receipts/${backup.images[0].token}`, btoa("partial"));
    await expect(nativeApi.restoreNativeBackup(backup)).resolves.toHaveProperty("lastCurrency", "CAD");
    expect(state.images.get(`receipts/${backup.images[0].token}`)).toBe(backup.images[0].dataBase64);
  });

  it("serializes concurrent updates and accepts only one edit of a revision", async () => {
    const draft = createEmptyDraft("CAD");
    const saved = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "draft", draft, attachment: null, extractionId: null });
    const edits = ["first", "second"].map((notes) => nativeApi.updateReceipt(saved.id, {
      clientMutationId: createUuid(), expectedRevision: 1, status: "draft", draft: { ...draft, notes }
    }));
    const results = await Promise.allSettled(edits);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await nativeApi.loadReceipt(saved.id)).receipt).toMatchObject({ revision: 2, draft: { notes: "first" } });
  });
  it("keeps exact decimals and original ambiguous input through local draft, correction and reopen", async () => {
    const input = {
      currency: "EUR", totalMinor: 398, items: [
        { rawName: "TEA RAW", quantity: "2 x 0.5", packageSize: "-1", unitPriceMinor: 149, lineTotalMinor: 298 },
        { rawName: "COFFEE RAW", quantity: "1.000001", packageSize: "1,5", lineTotalMinor: 100 }
      ]
    };
    const { draft, extraction } = await nativeApi.importChatGptReceipt(JSON.stringify(input), null);
    const { id } = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "draft", draft, attachment: null, extractionId: extraction.id });
    const original = (await nativeApi.loadReceipt(id)).receipt.draft;
    expect(original.items[0]).toMatchObject({ quantity: null, packageSize: null, source: "uncertain", uncertainties: ["quantity", "packageSize"] });
    expect(original.items[1]).toMatchObject({ quantity: "1.000001", packageSize: "1.5", uncertainties: [] });
    const evidence = state.records[0].extraction_json!;
    expect(JSON.parse(evidence).rawResult).toEqual(input);

    const corrected = updateReceiptItem(original, { ...original.items[0], quantity: "2", packageSize: "0.5", source: "user_entered" });
    await nativeApi.updateReceipt(id, { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed", draft: corrected });
    const { receipt } = await nativeApi.loadReceipt(id);
    expect(receipt.draft).toEqual(corrected);
    expect(receipt.draft.items[0]).toMatchObject({ rawName: "TEA RAW", unitPriceMinor: 149, lineTotalMinor: 298, uncertainties: [] });
    expect(receipt.draft.totalMinor).toBe(398);
    expect(receipt.draft.uncertaintyFields).toEqual([]);
    const cleared = updateReceiptItem(receipt.draft, { ...receipt.draft.items[0], quantity: null });
    await nativeApi.updateReceipt(id, { clientMutationId: createUuid(), expectedRevision: 2, status: "confirmed", draft: cleared });
    const restored = (await nativeApi.loadReceipt(id)).receipt.draft;
    expect(restored.items[0]).toMatchObject({ quantity: null, packageSize: "0.5", uncertainties: ["quantity"] });
    expect(restored.uncertaintyFields).toEqual(["items[0].quantity"]);
    expect(restored.fieldSources["items[0].quantity"]).toBe("uncertain");
    expect(state.records[0].extraction_json).toBe(evidence);
  });

  it("updates item CRUD without duplicating the receipt and rejects stale edits", async () => {
    const imported = await nativeApi.importChatGptReceipt('{"currency":"CAD","totalMinor":100,"items":[{"rawName":"ORIGINAL","lineTotalMinor":100}]}', null);
    const saved = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "confirmed", draft: imported.draft, attachment: null, extractionId: imported.extraction.id });
    const originalExtraction = state.records[0].extraction_json;
    const added = createEmptyItem(2);
    added.lineTotalMinor = 200;
    const draft = { ...saved.receipt.draft, merchantName: "Corrected shop", totalMinor: 300, items: [{ ...saved.receipt.draft.items[0], normalizedName: "Updated" }, added] };
    const input = { clientMutationId: createUuid(), expectedRevision: 1, status: "confirmed" as const, draft };
    const changed = await nativeApi.updateReceipt(saved.id, input);
    await nativeApi.updateReceipt(saved.id, input);
    expect(changed.receipt).toMatchObject({ revision: 2, scannedAt: saved.receipt.scannedAt, confirmedAt: saved.receipt.confirmedAt });
    expect(changed.receipt.draft.items).toHaveLength(2);
    expect(state.records).toHaveLength(1);
    expect(state.records[0].extraction_json).toBe(originalExtraction);
    await expect(nativeApi.updateReceipt(saved.id, { ...input, clientMutationId: createUuid() })).rejects.toThrow("erneut");
    await expect(nativeApi.updateReceipt(saved.id, { ...input, clientMutationId: createUuid(), expectedRevision: 2, draft: { ...draft, totalMinor: 400 } })).rejects.toThrow("ausgeglichener");
    expect((await nativeApi.loadReceipt(saved.id)).receipt.revision).toBe(2);
    const result = await nativeApi.updateReceipt(saved.id, { ...input, clientMutationId: createUuid(), expectedRevision: 2, draft: { ...draft, items: [added], totalMinor: 200 } });
    expect(result.receipt.draft.items.map((item) => item.id)).toEqual([added.id]);
    expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipt_audit_events").get()).toMatchObject({ count: 2 });
  });

  it("moves receipts to trash and restores them with their original image", async () => {
    const bytes = new TextEncoder().encode("crud-test-image");
    const file = { name: "receipt.jpg", type: "image/jpeg", size: bytes.byteLength, arrayBuffer: async () => bytes.buffer } as unknown as File;
    const attachment = await nativeApi.prepareReceiptImage(file);
    const draft = createEmptyDraft("CAD");
    const item = createEmptyItem(1); item.lineTotalMinor = 100;
    draft.items = [item]; draft.totalMinor = 100;
    const saved = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "confirmed", draft, attachment, extractionId: null });
    const mutation = { clientMutationId: createUuid(), expectedRevision: 1 };
    const deleted = await nativeApi.changeReceiptDeleted(saved.id, mutation, true);
    await nativeApi.changeReceiptDeleted(saved.id, mutation, true);
    expect(deleted.receipt.revision).toBe(2);
    expect((await nativeApi.loadHistory()).receipts).toHaveLength(0);
    expect((await nativeApi.loadHistory("", true)).receipts).toHaveLength(1);
    expect(state.images.size).toBe(1);
    await expect(nativeApi.updateReceipt(saved.id, { clientMutationId: createUuid(), expectedRevision: 2, status: "confirmed", draft })).rejects.toThrow("gelöscht");
    await expect(nativeApi.changeReceiptDeleted(saved.id, { clientMutationId: createUuid(), expectedRevision: 1 }, false)).rejects.toThrow("erneut");
    const restore = { clientMutationId: createUuid(), expectedRevision: 2 };
    const restored = await nativeApi.changeReceiptDeleted(saved.id, restore, false);
    await nativeApi.changeReceiptDeleted(saved.id, restore, false);
    expect(restored.receipt).toMatchObject({ revision: 3, deletedAt: null, draft });
    expect(restored.receipt.attachment?.sha256).toBe(attachment.sha256);
    expect((await nativeApi.loadHistory()).receipts).toHaveLength(1);
    expect((await nativeApi.loadHistory("", true)).receipts).toHaveLength(0);
  });

  it("rolls back an update when its audit record cannot be committed", async () => {
    const draft = createEmptyDraft("CAD");
    const saved = await nativeApi.saveReceipt({ clientMutationId: createUuid(), status: "draft", draft, attachment: null, extractionId: null });
    state.db!.exec("CREATE TEMP TRIGGER fail_audit BEFORE INSERT ON receipt_audit_events BEGIN SELECT RAISE(ABORT, 'Test audit failure'); END;");
    const input = { clientMutationId: createUuid(), expectedRevision: 1, status: "draft" as const, draft: { ...draft, notes: "Must roll back" } };
    try {
      await expect(nativeApi.updateReceipt(saved.id, input)).rejects.toThrow("Test audit failure");
      expect((await nativeApi.loadReceipt(saved.id)).receipt).toMatchObject({ revision: 1, draft: { notes: "" } });
      expect(state.db!.prepare("SELECT COUNT(*) AS count FROM receipt_mutations").get()).toMatchObject({ count: 0 });
    } finally { state.db!.exec("DROP TRIGGER fail_audit;"); }
    await expect(nativeApi.updateReceipt(saved.id, input)).resolves.toHaveProperty("receipt.revision", 2);
  });
  it("preserves unreviewed currency drafts and rejects confirmation until reviewed", async () => {
    const item = createEmptyItem(1);
    item.lineTotalMinor = 100;
    const draft = createEmptyDraft();
    draft.items = [item];
    draft.totalMinor = 100;
    const input = { clientMutationId: createUuid(), status: "confirmed" as const, draft, attachment: null, extractionId: null };
    await expect(nativeApi.saveReceipt(input)).rejects.toThrow("Währung");
    const suggestion = applyCurrencyPreference(draft, "EUR");
    const saved = await nativeApi.saveReceipt({ ...input, status: "draft", draft: suggestion });
    const loaded = (await nativeApi.loadReceipt(saved.id)).receipt.draft;
    expect(loaded.fieldSources.currency).toBe("uncertain");
    await expect(nativeApi.saveReceipt({ ...input, clientMutationId: createUuid(), draft: loaded })).rejects.toThrow("Währung");
    await expect(nativeApi.saveReceipt({ ...input, clientMutationId: createUuid(), draft: confirmCurrency(loaded, "EUR") })).resolves.toHaveProperty("id");
  });
  it("saves balanced receipts locally and makes retries idempotent", async () => {
    state.records.length = 0;
    await expect(nativeApi.loadConfig()).resolves.toMatchObject({ extractionMode: "manual" });
    const draft = createEmptyDraft("CAD");
    const item = createEmptyItem(1);
    item.normalizedName = "Eggs";
    item.lineTotalMinor = 299;
    draft.merchantName = "Shop";
    draft.items = [item];
    draft.totalMinor = 299;
    const input = { clientMutationId: createUuid(), status: "confirmed" as const, draft, attachment: null, extractionId: null };

    const first = await nativeApi.saveReceipt(input);
    const retry = await nativeApi.saveReceipt(input);
    expect(retry.id).toBe(first.id);
    expect(state.records).toHaveLength(1);
    await expect(nativeApi.loadReceipt(first.id)).resolves.toMatchObject({ receipt: { draft: { merchantName: "Shop" } } });
    await expect(nativeApi.loadHistory("egg")).resolves.toMatchObject({ receipts: [{ id: first.id }] });

    const unbalanced = { ...input, clientMutationId: createUuid(), draft: { ...draft, totalMinor: 300 } };
    await expect(nativeApi.saveReceipt(unbalanced)).rejects.toThrow("nicht ausgeglichener Bon");
    expect(state.records).toHaveLength(1);
  });

  it("copies a picked image before import and never reads the picker file again", async () => {
    state.records.length = 0;
    state.images.clear();
    const bytes = new TextEncoder().encode("receipt-photo");
    let reads = 0;
    const file = {
      name: "receipt.jpg",
      type: "image/jpeg",
      size: bytes.byteLength,
      arrayBuffer: async () => {
        reads += 1;
        if (reads > 1) throw new Error("Picker access expired");
        return bytes.buffer;
      }
    } as unknown as File;
    const prepared = await nativeApi.prepareReceiptImage(file);
    expect(reads).toBe(1);
    expect(state.images.has(`receipts/${prepared.token}`)).toBe(true);

    const imported = await nativeApi.importChatGptReceipt('{"merchantName":"Shop","currency":"CAD"}', file);
    expect(imported.attachment?.token).toBe(prepared.token);
    const draft = imported.draft;
    const item = createEmptyItem(1);
    item.lineTotalMinor = 250;
    draft.items = [item];
    draft.totalMinor = 250;
    const saved = await nativeApi.saveReceipt({
      clientMutationId: createUuid(), status: "confirmed", draft,
      attachment: imported.attachment, extractionId: imported.extraction.id
    });
    expect(reads).toBe(1);
    expect(saved.receipt.attachment?.sha256).toBe(prepared.sha256);
    expect(state.records).toHaveLength(1);
  });

  it("keeps JSON-only import available when the image picker cannot be read", async () => {
    const unreadable = {
      name: "receipt.jpg", type: "image/jpeg", size: 100,
      arrayBuffer: async () => { throw new Error("Picker access expired"); }
    } as unknown as File;
    await expect(nativeApi.prepareReceiptImage(unreadable)).rejects.toThrow("Bonbild ist nicht lesbar");
    const result = await nativeApi.importChatGptReceipt('{"merchantName":"Shop","currency":"CAD"}', null);
    expect(result.draft.merchantName).toBe("Shop");
    expect(result.attachment).toBeNull();
  });

  it("does not accept an image that could not be copied into private storage", async () => {
    state.records.length = 0;
    state.failImageWrite = true;
    const bytes = new TextEncoder().encode("another-receipt-photo");
    const file = {
      name: "receipt.jpg", type: "image/jpeg", size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer
    } as unknown as File;
    try {
      await expect(nativeApi.prepareReceiptImage(file)).rejects.toThrow("Disk full");
      expect(state.records).toHaveLength(0);
    } finally {
      state.failImageWrite = false;
    }
  });
});
