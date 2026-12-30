import { useEffect, useRef, useState } from "react";
import { readScanResponse, scanFailureMessages } from "../shared/automatic-scan.js";
import { createEmptyDraft, createUuid, type AttachmentToken, type ExtractionResponse, type ReceiptDraft } from "../shared/receipt.js";
import { extractReceipt, importChatGptReceipt, loadConfig, prepareReceiptImage, type AppConfig } from "./api.js";
import { selectNativeImage } from "./native/image-picker.js";

export interface AnalysisClient {
  loadConfig(): Promise<AppConfig>;
  analyze(request: { file: File; scanId: string; signal: AbortSignal }): Promise<unknown>;
}
export type Notice = { tone: "success" | "warning" | "error"; message: string };
export type CapturedReceipt = {
  draft: ReceiptDraft;
  attachment: AttachmentToken | null;
  extractionId: string | null;
  notice: Notice;
};

type Photo = { file: File; previewUrl: string; attachment: AttachmentToken | null };
type Operation = "select" | "analyze" | "import";

function availableConfig(config: AppConfig): AppConfig | null {
  if (typeof config?.disclosure !== "string" || !config.disclosure.trim()) return null;
  if (config.extractionMode === "manual") return config.provider === "manual" ? { ...config, recipient: undefined } : null;
  if (config.extractionMode !== "external" || typeof config.provider !== "string") return null;
  const provider = config.provider.trim();
  if (!provider || provider.toLowerCase() === "manual" || typeof config.recipient !== "string") return null;
  const recipient = config.recipient.trim();
  return recipient ? { ...config, recipient } : null;
}

function reviewNotice({ extraction }: ExtractionResponse, imported: boolean): Notice {
  if (extraction.status === "failed") {
    const reason = scanFailureMessages[extraction.failure ?? "provider"];
    return { tone: "warning", message: reason + " Das Bild bleibt erhalten. Bitte erfasse die Werte manuell." };
  }
  if (extraction.duplicateReceiptId) {
    return { tone: "warning", message: "Dieses Bonbild wurde bereits gespeichert. Prüfe den Entwurf, bevor du fortfährst." };
  }
  if (extraction.status === "manual") return { tone: "warning", message: "Das Bild ist bereit für die manuelle Erfassung." };
  return { tone: "success", message: imported
    ? "ChatGPT-JSON wurde geprüft und übernommen. Bitte kontrolliere jetzt alle Angaben."
    : "Scan abgeschlossen. Bitte prüfe alle erkannten Angaben." };
}

export function useReceiptCapture(
  onReview: (receipt: CapturedReceipt) => void,
  client?: AnalysisClient
) {
  const [config, setConfig] = useState<AppConfig | null | undefined>(undefined);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [pending, setPending] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    setPending(null);
    setConfig(undefined);
    const configuration = client ? client.loadConfig() : loadConfig();
    configuration.then(availableConfig).catch(() => null).then(value => {
      if (mounted) setConfig(value);
    });
    return () => {
      mounted = false;
      active.current?.abort();
      active.current = null;
    };
  }, [client]);

  useEffect(() => () => {
    if (photo?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(photo.previewUrl);
  }, [photo]);

  // A synchronous lock also covers two taps before React renders the disabled button.
  // Aborting invalidates non-cancellable picker and local adapter results as well.
  function cancel() {
    active.current?.abort();
    active.current = null;
    setPending(null);
    setError(null);
  }

  function begin(kind: Operation) {
    const controller = new AbortController();
    active.current = controller;
    setError(null);
    setPending(kind);
    return controller.signal;
  }

  function finish(signal: AbortSignal) {
    if (signal.aborted) return;
    active.current = null;
    setPending(null);
  }

  async function select(input: File | "camera" | "gallery" | null) {
    if (!input || (active.current && pending !== "import")) return;
    cancel();
    const signal = begin("select");
    try {
      const file = typeof input === "string" ? await selectNativeImage(input) : input;
      if (!file || signal.aborted) return;
      if (!file.type.startsWith("image/")) throw new Error("Bitte wähle eine Bilddatei aus.");
      const attachment = await prepareReceiptImage(file);
      if (signal.aborted) {
        if (attachment?.imageUrl.startsWith("blob:")) URL.revokeObjectURL(attachment.imageUrl);
        return;
      }
      setPhoto({ file, attachment, previewUrl: attachment?.imageUrl ?? URL.createObjectURL(file) });
    } catch (reason) {
      if (signal.aborted) return;
      setPhoto(null);
      setError(reason instanceof Error ? reason.message : "Das Bonbild konnte nicht geladen werden.");
    } finally {
      finish(signal);
    }
  }

  function review(result: ExtractionResponse, imported: boolean) {
    // Only the local adapter owns a prepared phone image. A web upload gets its token from Itemly.
    const attachment = photo?.attachment ?? result.attachment;
    onReview({ draft: result.draft, attachment, extractionId: result.extraction.id, notice: reviewNotice(result, imported) });
  }

  async function analyze() {
    if (!photo || !config || active.current) return;
    const signal = begin("analyze");
    try {
      const result = config.extractionMode === "external" && client
        ? readScanResponse(await client.analyze({ file: photo.file, scanId: createUuid(), signal }))
        : await extractReceipt(photo.file, signal, config.recipient);
      if (!signal.aborted) review(result, false);
    } catch {
      if (!signal.aborted) setError("Die Auswertung ist fehlgeschlagen. Du kannst es erneut versuchen oder den Bon manuell erfassen.");
    } finally {
      finish(signal);
    }
  }

  async function importJson(content: string) {
    if (!content.trim() || active.current) return;
    const signal = begin("import");
    try {
      const result = await importChatGptReceipt(content, photo?.file ?? null);
      if (!signal.aborted) review(result, true);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Das JSON konnte nicht importiert werden.");
    } finally {
      finish(signal);
    }
  }

  function manual(withPhoto: boolean) {
    if (active.current) return;
    onReview({ draft: createEmptyDraft(), attachment: withPhoto ? photo?.attachment ?? null : null,
      extractionId: null, notice: { tone: "warning", message: "Manuelle Erfassung: Unbekannte Angaben können leer bleiben." } });
  }

  return { photo, config, pending, error, select, analyze, manual, importJson, cancel, clearPhoto: () => setPhoto(null) };
}
