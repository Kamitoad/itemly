import { formatMoney, type ReceiptItem } from "../../shared/receipt.js";
import type { PriceEdit } from "../../shared/receipt-edit.js";
import { AlertIcon, CheckIcon, ChevronIcon } from "../components/icons.js";
import { DecimalField, Field, MoneyField } from "./fields.js";

export default function ItemCard({ item, index, currency, warnings, expanded, onToggle, onChange, onRemove }: {
  item: ReceiptItem;
  index: number;
  currency: string;
  warnings: ReadonlySet<string>;
  expanded: boolean;
  onToggle: () => void;
  onChange: (item: ReceiptItem, edit?: PriceEdit) => void;
  onRemove: () => void;
}) {
  const set = <K extends keyof ReceiptItem>(key: K, value: ReceiptItem[K]) => onChange({ ...item, [key]: value, source: "user_entered" });
  const price = (key: PriceEdit["key"]) => (value: number | null, preview: boolean) =>
    onChange({ ...item, [key]: value, source: "user_entered" }, { key, preview });
  const unitPriceUncertain = warnings.has(`items[${index}].unitPriceMinor`);
  const lineTotalUncertain = warnings.has(`items[${index}].lineTotalMinor`);
  const discountUncertain = warnings.has(`items[${index}].discountMinor`);
  const taxUncertain = warnings.has(`items[${index}].taxMinor`);
  const uncertain = item.uncertainties.length > 0 || unitPriceUncertain || lineTotalUncertain || discountUncertain || taxUncertain;
  return (
    <article className={`item-card ${expanded ? "expanded" : ""} ${uncertain ? "uncertain" : ""}`}>
      <div className="item-overview">
        <button className={`verify-box ${item.verified ? "checked" : ""}`} aria-label={item.verified ? "Als ungeprüft markieren" : "Als geprüft markieren"} onClick={() => set("verified", !item.verified)}>{item.verified && <CheckIcon />}</button>
        <button className="item-main" onClick={onToggle}>
          <span className="item-number">{String(index + 1).padStart(2, "0")}</span>
          <span className="item-copy">
            <strong>{item.normalizedName || item.rawName || "Unbenannter Artikel"}</strong>
            <small>{[item.quantity && `${item.quantity} ${item.quantityUnit ?? ""}`, item.packageSize && `${item.packageSize} ${item.packageUnit ?? ""}`].filter(Boolean).join(" · ") || "Menge unbekannt"}</small>
            {uncertain && <em><AlertIcon /> Unsichere Erkennung
              {lineTotalUncertain && " · Positionssumme"}
              {unitPriceUncertain && " · Stückpreis"}
              {discountUncertain && ` · Rabatt ${formatMoney(item.discountMinor, currency)}`}
              {taxUncertain && ` · Steuer ${formatMoney(item.taxMinor, currency)}`}
            </em>}
          </span>
          <span className="item-price">{formatMoney(item.lineTotalMinor, currency)}<small>{expanded ? "Schließen" : "Bearbeiten"} <ChevronIcon up={expanded} /></small></span>
        </button>
      </div>
      {expanded && (
        <div className="item-editor">
          {item.rawName && <div className="raw-label"><span>Original auf dem Bon</span><code>{item.rawName}</code></div>}
          <div className="field-grid">
            <Field label="Produktname" value={item.normalizedName} placeholder="Produktname" onChange={(value) => set("normalizedName", value ?? "")} wide />
            <Field label="Beschreibung" value={item.description} placeholder="Optional" onChange={(value) => set("description", value)} wide />
            <DecimalField label="Menge" value={item.quantity} uncertain={item.uncertainties.includes("quantity")} onChange={(value) => set("quantity", value)} />
            <Field label="Mengeneinheit" value={item.quantityUnit} placeholder="z. B. Stück" onChange={(value) => set("quantityUnit", value)} />
            <DecimalField label="Packungsgröße" value={item.packageSize} uncertain={item.uncertainties.includes("packageSize")} onChange={(value) => set("packageSize", value)} />
            <Field label="Packungseinheit" value={item.packageUnit} placeholder="z. B. g" onChange={(value) => set("packageUnit", value)} />
            <MoneyField label="Stückpreis" value={item.unitPriceMinor} uncertain={unitPriceUncertain} currency={currency} onChange={price("unitPriceMinor")} />
            <MoneyField label="Positionssumme" value={item.lineTotalMinor} uncertain={lineTotalUncertain} currency={currency} onChange={price("lineTotalMinor")} />
            <Field label="Kategorie" value={item.category} placeholder="Optional" onChange={(value) => set("category", value)} />
            <Field label="SKU / Produktcode" value={item.sku} placeholder="Optional" onChange={(value) => set("sku", value)} />
            <Field label="Notiz" value={item.notes} placeholder="Optional" onChange={(value) => set("notes", value)} wide />
          </div>
          <p className="verification-help">Das Häkchen markiert nur deine Prüfung. Der Artikel zählt unabhängig davon zur Summe.</p>
          <div className="editor-actions"><button className="danger-link" onClick={onRemove}>Artikel entfernen</button><button className="button primary compact" onClick={onToggle}>Fertig</button></div>
        </div>
      )}
    </article>
  );
}
