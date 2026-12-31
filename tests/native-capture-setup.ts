import { webcrypto } from "node:crypto";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import "./native-storage.js";
import "./dialog.js";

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
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

export async function click(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}
