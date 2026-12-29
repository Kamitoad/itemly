import { useId, useState } from "react";
import { formatMoney, normalizeDecimal } from "../../shared/receipt.js";
import { UNKNOWN_CURRENCY } from "../../shared/currency.js";
import { useMoneyInput } from "../money-input.js";

export function Field({ label, value, onChange, placeholder, type = "text", wide = false }: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
  placeholder: string;
  type?: string;
  wide?: boolean;
}) {
  return <label className={`field ${wide ? "wide" : ""}`}><span>{label}</span><input type={type} value={value ?? ""} placeholder={placeholder} onChange={(event) => onChange(event.target.value || null)} /></label>;
}

export function DecimalField({ label, value, uncertain, onChange }: {
  label: string;
  value: string | null;
  uncertain: boolean;
  onChange: (value: string | null) => void;
}) {
  // A valid prefix (e.g. "2" in "2 x 0.5") must never clear a review warning.
  const [text, setText] = useState<string | null>(null);
  const [showError, setShowError] = useState(false);
  const errorId = useId();
  const normalized = normalizeDecimal(text);
  const invalid = text !== null && text !== "" && normalized === null;
  const message = "Gib eine Zahl ohne Vorzeichen mit höchstens sechs Nachkommastellen ein oder lass das Feld leer.";

  function commit() {
    if (text === null) return;
    if (invalid) {
      setShowError(true);
      return;
    }
    if (normalized !== value) onChange(normalized);
    setText(null);
    setShowError(false);
  }

  return <label className="field">
    <span>{label}</span>
    <input inputMode="decimal" data-decimal-input aria-label={label} value={text ?? value ?? ""}
      placeholder={uncertain ? "Bitte prüfen" : "Unbekannt"}
      aria-invalid={invalid} aria-describedby={invalid && showError ? errorId : undefined}
      ref={(input) => input?.setCustomValidity(invalid ? message : "")}
      onPaste={(event) => {
        // Single-line inputs strip line breaks before onChange can validate them.
        const pasted = event.clipboardData.getData("text/plain");
        if (!/[\r\n]/.test(pasted)) return;
        event.preventDefault();
        const { value, selectionStart, selectionEnd } = event.currentTarget;
        const visible = pasted.replace(/\r\n?|\n/g, "↵");
        setText(value.slice(0, selectionStart ?? value.length) + visible + value.slice(selectionEnd ?? value.length));
        setShowError(true);
      }}
      onChange={(event) => setText(event.target.value)} onBlur={commit} onInvalid={() => setShowError(true)} />
    {invalid && showError && <small id={errorId} className="money-input-error" role="alert">{message}</small>}
  </label>;
}

type MoneyProps = { label: string; value: number | null; currency: string; uncertain?: boolean };

export function MoneyField({ label, value, currency, uncertain, onChange }: MoneyProps & { onChange: (value: number | null) => void }) {
  const { inputProps, error } = useMoneyInput(value, onChange);
  const hintId = useId();
  return <label className="field money-field">
    <span>{label}</span>
    <div><input {...inputProps} placeholder="0,00" aria-describedby={uncertain ? hintId : undefined} /><b>{currency === UNKNOWN_CURRENCY ? "—" : currency}</b></div>
    {uncertain && <small className="amount-hint" id={hintId}>Bitte prüfen</small>}
    {error && <small className="money-input-error" role="alert">{error}</small>}
  </label>;
}

export function SummaryMoney({ label, value, currency, uncertain, onChange, readOnly = false, emphasized = false }: MoneyProps & { onChange?: (value: number | null) => void; readOnly?: boolean; emphasized?: boolean }) {
  return <div className={emphasized ? "emphasized" : ""}>
    <span>{label}</span>
    {readOnly
      ? <strong>{formatMoney(value, currency)}{uncertain && <small className="amount-hint">Bitte prüfen</small>}</strong>
      : <MoneyInline label={label} value={value} currency={currency} uncertain={uncertain} onChange={onChange!} />}
  </div>;
}

function MoneyInline({ label, value, currency, uncertain, onChange }: MoneyProps & { onChange: (value: number | null) => void }) {
  const { inputProps, error } = useMoneyInput(value, onChange);
  const hintId = useId();
  return <div className="money-inline-field">
    <label className="money-inline"><input {...inputProps} aria-label={label} aria-describedby={uncertain ? hintId : undefined} placeholder="—" /><b>{currency === UNKNOWN_CURRENCY ? "—" : currency}</b></label>
    {uncertain && <small className="amount-hint" id={hintId}>Bitte prüfen</small>}
    {error && <small className="money-input-error" role="alert">{error}</small>}
  </div>;
}
