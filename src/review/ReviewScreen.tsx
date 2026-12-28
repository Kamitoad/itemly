import { useMemo, useRef, useState } from "react";
import { calculateReceipt, createEmptyItem, formatMoney, taxTreatmentSchema, type ReceiptDraft, type ReceiptItem } from "../../shared/receipt.js";
import { editReceiptField, replaceReceiptItems, reviewWarnings, setTaxTreatment, updateReceiptItem } from "../../shared/receipt-edit.js";
import { confirmCurrency, isKnownCurrency, needsCurrencyReview, supportedCurrencies, UNKNOWN_CURRENCY } from "../../shared/currency.js";
import { AlertIcon, ArrowIcon, BasketIcon, CalculatorIcon, CardIcon, CheckIcon, ReceiptIcon, StoreIcon } from "../components/icons.js";
import StatusPill from "../components/StatusPill.js";
import ItemCard from "./ItemCard.js";
import { Field, SummaryMoney } from "./fields.js";

function adjustmentLabel(row: ReceiptDraft["adjustments"][number]) {
  if (row.label.toLowerCase() !== row.type) return row.label;
  if (row.type === "deposit") return "Pfand";
  if (row.type === "fee") return "Gebühr";
  return "Sonstiger Betrag";
}

export default function ReviewScreen({
  draft,
  imageUrl,
  onChange,
  onNext,
  onSaveDraft,
  saving,
  editing,
  onCancel,
  focusedItemId
}: {
  draft: ReceiptDraft;
  imageUrl: string | null;
  onChange: (draft: ReceiptDraft) => void;
  onNext: () => void;
  onSaveDraft: () => void;
  saving: boolean;
  editing: boolean;
  onCancel: () => void;
  focusedItemId: string | null;
}) {
  const [showImage, setShowImage] = useState(false);
  const reviewRef = useRef<HTMLElement>(null);
  const [expandedId, setExpandedId] = useState<string | null>(focusedItemId ?? draft.items[0]?.id ?? null);
  const [removed, setRemoved] = useState<{ item: ReceiptItem; index: number; snapshot: ReceiptDraft } | null>(null);
  const calculations = useMemo(() => calculateReceipt(draft), [draft]);
  const warnings = useMemo(() => reviewWarnings(draft), [draft]);
  const discountRowsUncertain = draft.adjustments.some((row, index) =>
    row.type === "receipt_discount" && warnings.has(`adjustments[${index}].amountMinor`));
  const { taxAmountNeedsReview, taxNeedsReview, discountNeedsReview, discountRowsMinor } = calculations;
  const { receiptDiscountMinor, taxTotalMinor, taxRowsMinor } = draft;

  function canLeaveItem() {
    const invalid = reviewRef.current?.querySelector<HTMLInputElement>("input[data-decimal-input]:invalid");
    return !invalid || invalid.reportValidity();
  }

  function proceed(action: () => void) {
    if (!canLeaveItem()) return;
    const inputs = reviewRef.current?.querySelectorAll<HTMLInputElement>("input[data-money-input]") ?? [];
    for (const input of inputs) if (!input.reportValidity()) return;
    action();
  }

  function field<K extends keyof ReceiptDraft>(key: K, value: ReceiptDraft[K]) {
    if (key === "currency") return onChange(confirmCurrency(draft, value as string));
    const next = editReceiptField(draft, key, value);
    if (key === "receiptDiscountMinor") delete next.discountConfirmation;
    if (key === "taxTotalMinor") delete next.taxConfirmation;
    onChange(key === "taxTotalMinor" && !value ? setTaxTreatment(next, "unknown") : next);
  }

  function removeItem(id: string) {
    const index = draft.items.findIndex((item) => item.id === id);
    if (index < 0) return;
    setRemoved({ item: draft.items[index], index, snapshot: draft });
    onChange(replaceReceiptItems(draft, draft.items.filter((item) => item.id !== id)));
    setExpandedId(null);
  }

  function undoRemove() {
    if (!removed) return;
    const next = [...draft.items];
    next.splice(removed.index, 0, removed.item);
    onChange(replaceReceiptItems(draft, next, removed.snapshot));
    setRemoved(null);
  }

  function addItem() {
    if (!canLeaveItem()) return;
    const item = createEmptyItem(draft.items.length + 1);
    onChange({ ...draft, items: [...draft.items, item] });
    setExpandedId(item.id);
  }

  return (
    <section ref={reviewRef} className="page review-page" inert={saving}>
      <div className="review-heading">
        <div><div className="eyebrow">{editing ? "Gespeicherten Beleg ändern" : "Ergebnis kontrollieren"}</div><h1>{editing ? "Beleg bearbeiten" : "Einkauf prüfen"}</h1></div>
        {imageUrl && <button className="button ghost" onClick={() => setShowImage(!showImage)}><ReceiptIcon /> {showImage ? "Bon ausblenden" : "Originalbon"}</button>}
      </div>

      {editing && <div className="edit-notice"><p>Du bearbeitest den bestehenden Beleg. Originalbild und ursprüngliche Auswertung bleiben erhalten.</p><button className="text-button" onClick={onCancel}>Bearbeitung abbrechen</button></div>}

      <StatusPill calculations={calculations} uncertaintyCount={warnings.size} currencyNeedsReview={needsCurrencyReview(draft)} />
      {showImage && imageUrl && <div className="receipt-image-panel"><img src={imageUrl} alt="Originaler Kassenbon" /></div>}

      <section className="section-card metadata-card">
        <div className="section-title"><div className="section-icon"><StoreIcon /></div><div><h2>Bonangaben</h2><p>Tippe in ein Feld, um es zu korrigieren.</p></div></div>
        <div className="field-grid">
          <CurrencyField draft={draft} onConfirm={(currency) => field("currency", currency)} />
          <Field label="Händler" value={draft.merchantName} placeholder="Unbekannt" onChange={(value) => field("merchantName", value)} />
          <Field label="Filiale" value={draft.storeName} placeholder="Unbekannt" onChange={(value) => field("storeName", value)} />
          <Field label="Adresse" value={draft.addressText} placeholder="Unbekannt" wide onChange={(value) => field("addressText", value)} />
          <Field label="Datum" type="date" value={draft.purchasedDate} placeholder="Unbekannt" onChange={(value) => field("purchasedDate", value)} />
          <Field label="Uhrzeit" type="time" value={draft.purchasedTime} placeholder="Unbekannt" onChange={(value) => field("purchasedTime", value)} />
          <Field label="Bonnummer" value={draft.receiptNumber} placeholder="Unbekannt" onChange={(value) => field("receiptNumber", value)} />
          <Field label="Transaktions-ID" value={draft.transactionId} placeholder="Unbekannt" onChange={(value) => field("transactionId", value)} />
        </div>
      </section>

      <section className="items-section">
        <div className="items-header"><div><h2>Artikel</h2><p>{calculations.positionCount} Positionen · {draft.items.filter((item) => item.verified).length} geprüft</p></div><button className="button secondary compact" onClick={addItem}>＋ Artikel</button></div>
        <div className="item-list">
          {draft.items.length === 0 && <div className="empty-card"><BasketIcon /><h3>Noch keine Artikel</h3><p>Füge die erste Position manuell hinzu.</p><button className="button primary" onClick={addItem}>Artikel hinzufügen</button></div>}
          {draft.items.map((item, index) => (
            <ItemCard
              key={item.id}
              item={item}
              index={index}
              warnings={warnings}
              currency={draft.currency}
              expanded={expandedId === item.id}
              onToggle={() => { if (canLeaveItem()) setExpandedId(expandedId === item.id ? null : item.id); }}
              onChange={(changed) => onChange(updateReceiptItem(draft, changed))}
              onRemove={() => removeItem(item.id)}
            />
          ))}
        </div>
        {removed && <div className="undo-bar"><span>„{removed.item.normalizedName || "Artikel"}“ entfernt</span><button onClick={undoRemove}>Rückgängig</button></div>}
      </section>

      <section className="section-card metadata-card">
        <div className="section-title"><div className="section-icon"><CardIcon /></div><div><h2>Zahlung</h2><p>Es werden nur sichtbare Kartendaten gespeichert.</p></div></div>
        <div className="field-grid">
          <Field label="Zahlungsart" value={draft.paymentMethod} placeholder="Unbekannt" onChange={(value) => field("paymentMethod", value)} />
          <Field label="Kartenmarke" value={draft.cardBrand} placeholder="Unbekannt" onChange={(value) => field("cardBrand", value)} />
          <Field label="Letzte 4 Ziffern" value={draft.displayedLast4} placeholder="Unbekannt" onChange={(value) => field("displayedLast4", value && /^\d{0,4}$/.test(value) ? value : draft.displayedLast4)} />
        </div>
      </section>

      <section className={`summary-card ${calculations.isBalanced ? "balanced" : "warning"}`}>
        <div className="summary-heading"><div><span className="section-icon"><CalculatorIcon /></span><h2>Bonabgleich</h2></div><span className="balance-badge">{calculations.isBalanced ? <><CheckIcon /> Stimmt überein</> : <><AlertIcon /> Prüfung nötig</>}</span></div>
        <div className="summary-rows">
          <SummaryMoney label="Summe der Positionen" value={calculations.itemsTotalMinor} currency={draft.currency} readOnly />
          <SummaryMoney label="Gedruckte Zwischensumme" value={draft.subtotalMinor} uncertain={warnings.has("subtotalMinor")} currency={draft.currency} onChange={(value) => field("subtotalMinor", value)} />
          <SummaryMoney label="Rabatte auf den Gesamtbon" value={draft.receiptDiscountMinor} uncertain={warnings.has("receiptDiscountMinor")} currency={draft.currency} onChange={(value) => field("receiptDiscountMinor", value)} />
          {(draft.receiptDiscountMinor === null || discountRowsUncertain) && discountRowsMinor !== null &&
            <SummaryMoney label="Rabatt aus Bonzeilen" value={discountRowsMinor} uncertain={discountRowsUncertain} currency={draft.currency} readOnly />}
          {draft.adjustments.map((row, index) => row.type !== "receipt_discount" &&
            <SummaryMoney key={row.id} label={adjustmentLabel(row)} value={row.amountMinor}
              uncertain={warnings.has(`adjustments[${index}].amountMinor`)} currency={draft.currency} readOnly />)}
          <SummaryMoney label="Steuern" value={draft.taxTotalMinor} uncertain={warnings.has("taxTotalMinor")} currency={draft.currency} onChange={(value) => field("taxTotalMinor", value)} />
        </div>
        {discountNeedsReview && receiptDiscountMinor !== null && discountRowsMinor !== null && (
          <div className="amount-review">
            <p role="status">Die Rabattzeilen ergeben {formatMoney(discountRowsMinor, draft.currency)}. Prüfe den abweichenden Bonrabatt. Bestätige den Betrag oder leere das Feld, um die Rabattzeilen zu verwenden.</p>
            <button className="button secondary compact" onClick={() => field("discountConfirmation", {
              receiptMinor: receiptDiscountMinor, adjustmentsMinor: discountRowsMinor
            })}>Bonrabatt von {formatMoney(Math.abs(receiptDiscountMinor), draft.currency)} bestätigen</button>
          </div>
        )}
        {taxAmountNeedsReview && taxRowsMinor !== undefined && (
          <div className="amount-review">
            <p role="status">Die Steuerzeilen ergeben {formatMoney(taxRowsMinor, draft.currency)}. Welcher Steuerbetrag stimmt?</p>
            <div className="currency-controls">
              {taxTotalMinor !== null && <button className="button secondary compact" onClick={() =>
                field("taxConfirmation", { receiptMinor: taxTotalMinor, adjustmentsMinor: taxRowsMinor })
              }>Steuerbetrag von {formatMoney(taxTotalMinor, draft.currency)} bestätigen</button>}
              <button className="button secondary compact" onClick={() => field("taxTotalMinor", taxRowsMinor)}>
                {formatMoney(taxRowsMinor, draft.currency)} aus Steuerzeilen übernehmen
              </button>
            </div>
          </div>
        )}
        {!!draft.taxTotalMinor && (
          <div className="field amount-review">
            <label htmlFor="tax-treatment">Wie wird die Steuer berechnet?</label>
            <select id="tax-treatment" value={taxNeedsReview ? "unknown" : draft.taxTreatment} aria-invalid={taxNeedsReview}
              onChange={(event) => onChange(setTaxTreatment(draft, taxTreatmentSchema.parse(event.target.value)))}>
              <option value="unknown">Unklar · bitte prüfen</option>
              <option value="included">Im Preis enthalten</option>
              <option value="additional">Zusätzlich berechnet</option>
            </select>
          </div>
        )}
        <div className="summary-rows">
          <SummaryMoney label="Gedruckter Gesamtbetrag" value={draft.totalMinor} uncertain={warnings.has("totalMinor")} currency={draft.currency} onChange={(value) => field("totalMinor", value)} emphasized />
          <SummaryMoney label="Aus Daten berechnet" value={calculations.calculatedTotalMinor} currency={draft.currency} readOnly emphasized />
        </div>
        {taxAmountNeedsReview || taxNeedsReview || discountNeedsReview ? (
          <div className="difference-row"><small>Klärung nötig. Du kannst den Bon als Entwurf speichern.</small></div>
        ) : !calculations.isBalanced && (
          <div className="difference-row">
            <span>Differenz</span><strong>{formatMoney(calculations.differenceMinor, draft.currency)}</strong>
            <small>{calculations.missingPriceCount > 0 ? `${calculations.missingPriceCount} Position(en) ohne Preis.` : "Prüfe Rabatte, Steuern oder zusätzliche Gebühren."}</small>
          </div>
        )}
      </section>

      <section className="section-card notes-card">
        <label><span>Weitere Informationen</span><textarea rows={4} value={draft.notes} placeholder="Optionale persönliche Notizen …" onChange={(event) => field("notes", event.target.value)} /></label>
      </section>

      <div className="sticky-actions">
        <button className="button ghost" disabled={saving} onClick={() => proceed(onSaveDraft)}>Als Entwurf</button>
        <button className="button primary" onClick={() => proceed(onNext)}>Weiter <ArrowIcon /></button>
      </div>
    </section>
  );
}

function CurrencyField({ draft, onConfirm }: { draft: ReceiptDraft; onConfirm: (currency: string) => void }) {
  const pending = needsCurrencyReview(draft);
  const known = isKnownCurrency(draft.currency);
  return <div className={`field wide currency-field ${pending ? "needs-review" : ""}`}>
    <label htmlFor="receipt-currency">Währung{pending ? " · Bitte prüfen" : ""}</label>
    <div className="currency-controls">
      <select id="receipt-currency" value={known ? draft.currency : UNKNOWN_CURRENCY} aria-describedby={pending ? "currency-hint" : undefined} aria-invalid={pending} onChange={(event) => onConfirm(event.target.value)}>
        <option value={UNKNOWN_CURRENCY}>Bitte Währung wählen</option>
        {supportedCurrencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </select>
      {pending && known && <button className="button secondary compact" onClick={() => onConfirm(draft.currency)}>{draft.currency} bestätigen</button>}
    </div>
    {pending && <p id="currency-hint" role="status">{known
      ? `Die Währung wurde nicht sicher erkannt. ${draft.currency} ist vorbelegt – bitte bestätigen oder ändern.`
      : draft.currency === UNKNOWN_CURRENCY ? "Die Währung fehlt oder wurde nicht erkannt. Bitte auswählen."
      : `${draft.currency} wird nicht unterstützt. Bitte prüfe die Währung und die Beträge auf dem Bon.`}</p>}
  </div>;
}
