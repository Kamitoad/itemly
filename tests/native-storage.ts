// Import before the native API. Only the Capacitor plugins are simulated.
import { beforeEach, vi } from "vitest";
import type { DatabaseSync } from "node:sqlite";

export type TestRow = {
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

beforeEach(() => {
  state.db?.exec("DELETE FROM receipt_audit_events; DELETE FROM receipt_mutations; DELETE FROM receipts;");
  state.records.length = 0;
  state.images.clear();
  state.failImageWrite = false;
  state.unreadableImage = null;
});

export { state };
