"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";

export type SalaryItemsValue = {
  payrollDate: string;
  periodFrom: string;
  periodTo: string;
  monthlySalary: string;
  hours: string;
  hourlyRate: string;
  overtimeAmount: string;
  bonusAmount: string;
  benefitsAmount: string;
  taxableMileageAmount: string;
  taxableTravelAmount: string;
  taxFreeMileageAmount: string;
  taxFreeTravelAmount: string;
  notes: string;
};

type Preview = {
  cashTaxable: number;
  taxableGross: number;
  holidayPayAmount: number;
  taxAmount: number;
  contributionAmount: number;
  pensionAmount: number;
  netPay: number;
  employerCost: number;
  explanation: Array<{ sv: string; en: string }>;
  warnings: Array<{ sv: string; en: string }>;
};

const toNumber = (value: string) => {
  const parsed = Number(value.replace(",", ".").replace(/\s/g, ""));
  return Number.isFinite(parsed) && value.trim() !== "" ? parsed : undefined;
};

/** The JSON body the salary routes expect. */
export const salaryItemsPayload = (value: SalaryItemsValue, salaryType: string) => ({
  payrollDate: value.payrollDate,
  periodFrom: value.periodFrom || null,
  periodTo: value.periodTo || null,
  monthlySalary: salaryType === "HOURLY" ? null : (toNumber(value.monthlySalary) ?? 0),
  hours: salaryType === "HOURLY" ? (toNumber(value.hours) ?? 0) : null,
  hourlyRate: salaryType === "HOURLY" ? (toNumber(value.hourlyRate) ?? null) : null,
  overtimeAmount: toNumber(value.overtimeAmount) ?? 0,
  bonusAmount: toNumber(value.bonusAmount) ?? 0,
  benefitsAmount: toNumber(value.benefitsAmount) ?? 0,
  taxableMileageAmount: toNumber(value.taxableMileageAmount) ?? 0,
  taxableTravelAmount: toNumber(value.taxableTravelAmount) ?? 0,
  taxFreeMileageAmount: toNumber(value.taxFreeMileageAmount) ?? 0,
  taxFreeTravelAmount: toNumber(value.taxFreeTravelAmount) ?? 0,
  notes: value.notes.trim() || null
});

const text = (value: number | null | undefined) => (value === null || value === undefined || value === 0 ? "" : String(value));

export const salaryItemsFromEntry = (entry: {
  payrollDate: string;
  periodFrom: string | null;
  periodTo: string | null;
  grossSalary: number;
  hours: number | null;
  hourlyRate: number | null;
  overtimeAmount: number;
  bonusAmount: number;
  benefitsAmount: number;
  taxableMileageAmount: number;
  taxableTravelAmount: number;
  taxFreeMileageAmount: number;
  taxFreeTravelAmount: number;
  notes: string | null;
}): SalaryItemsValue => ({
  payrollDate: entry.payrollDate,
  periodFrom: entry.periodFrom ?? "",
  periodTo: entry.periodTo ?? "",
  monthlySalary: String(entry.grossSalary),
  hours: entry.hours === null ? "" : String(entry.hours),
  hourlyRate: entry.hourlyRate === null ? "" : String(entry.hourlyRate),
  overtimeAmount: text(entry.overtimeAmount),
  bonusAmount: text(entry.bonusAmount),
  benefitsAmount: text(entry.benefitsAmount),
  taxableMileageAmount: text(entry.taxableMileageAmount),
  taxableTravelAmount: text(entry.taxableTravelAmount),
  taxFreeMileageAmount: text(entry.taxFreeMileageAmount),
  taxFreeTravelAmount: text(entry.taxFreeTravelAmount),
  notes: entry.notes ?? ""
});

type Props = {
  locale: Locale;
  employeeId: string;
  salaryType: string;
  salaryEntryId?: string;
  value: SalaryItemsValue;
  onChange: (value: SalaryItemsValue) => void;
};

/**
 * Pay items for one salary, with a live calculation from the server so the
 * user sees tax, contributions and net pay before saving.
 */
export const SalaryItemsForm = ({ locale, employeeId, salaryType, salaryEntryId, value, onChange }: Props) => {
  const sv = locale === "sv";
  const money = (amount: number) => formatMoney(amount, "SEK", sv ? "sv-SE" : "en-GB");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [showExtras, setShowExtras] = useState(
    Boolean(value.benefitsAmount || value.taxableMileageAmount || value.taxableTravelAmount || value.taxFreeMileageAmount || value.taxFreeTravelAmount)
  );
  const requestId = useRef(0);
  const payload = useMemo(() => JSON.stringify(salaryItemsPayload(value, salaryType)), [value, salaryType]);

  useEffect(() => {
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/payroll/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ employeeId, salaryEntryId, items: JSON.parse(payload) })
        });
        const json = (await response.json()) as { result?: Preview; error?: string };
        if (id !== requestId.current) return;
        if (!response.ok || !json.result) {
          setPreview(null);
          setPreviewError(json.error ?? (sv ? "Kunde inte räkna ut lönen." : "Could not work out the pay."));
          return;
        }
        setPreview(json.result);
        setPreviewError(null);
      } catch {
        if (id === requestId.current) setPreviewError(sv ? "Kunde inte räkna ut lönen." : "Could not work out the pay.");
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [employeeId, salaryEntryId, payload, sv]);

  const set = (key: keyof SalaryItemsValue) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    onChange({ ...value, [key]: event.target.value });

  const amountInput = (key: keyof SalaryItemsValue, label: string, hint?: string) => (
    <label className="stack" style={{ gap: 4 }}>
      {label}
      <input inputMode="decimal" type="number" min={0} step="0.01" value={value[key]} onChange={set(key)} />
      {hint ? <span className="note">{hint}</span> : null}
    </label>
  );

  return (
    <div className="stack">
      <div className="row">
        <label className="stack" style={{ gap: 4 }}>
          {sv ? "Utbetalningsdag" : "Payment date"}
          <input type="date" required value={value.payrollDate} onChange={set("payrollDate")} />
          <span className="note">{sv ? "Månaden för utbetalningen avgör vilken AGI lönen hör till." : "The month of payment decides which AGI the salary belongs to."}</span>
        </label>
        <label className="stack" style={{ gap: 4 }}>
          {sv ? "Period från" : "Period from"}
          <input type="date" value={value.periodFrom} onChange={set("periodFrom")} />
        </label>
        <label className="stack" style={{ gap: 4 }}>
          {sv ? "Period till" : "Period to"}
          <input type="date" value={value.periodTo} onChange={set("periodTo")} />
        </label>
      </div>

      <div className="row">
        {salaryType === "HOURLY" ? (
          <>
            {amountInput("hours", sv ? "Arbetade timmar" : "Hours worked")}
            {amountInput("hourlyRate", sv ? "Timlön (kr)" : "Hourly rate (kr)")}
          </>
        ) : (
          amountInput("monthlySalary", sv ? "Månadslön (kr)" : "Monthly salary (kr)")
        )}
        {amountInput("overtimeAmount", sv ? "Övertid (kr)" : "Overtime (kr)")}
        {amountInput("bonusAmount", sv ? "Bonus (kr)" : "Bonus (kr)", sv ? "Beskattas som engångsbelopp." : "Taxed as a one-off payment.")}
      </div>

      <button type="button" className="button tertiary" style={{ alignSelf: "flex-start" }} onClick={() => setShowExtras((open) => !open)}>
        {showExtras
          ? sv ? "Dölj förmåner och ersättningar" : "Hide benefits and allowances"
          : sv ? "Lägg till förmåner, bilersättning eller traktamente" : "Add benefits, mileage or travel allowance"}
      </button>
      {showExtras ? (
        <div className="stack">
          <div className="row">
            {amountInput("benefitsAmount", sv ? "Skattepliktiga förmåner (kr)" : "Taxable benefits (kr)", sv ? "Förmånsvärdet, till exempel friskvård över gränsen eller fri lunch. Betalas inte ut." : "The benefit value, for example free lunch. Not paid out.")}
            {amountInput("taxFreeMileageAmount", sv ? "Skattefri bilersättning (kr)" : "Tax-free mileage (kr)", sv ? "Högst 25 kr per mil med egen bil." : "At most 25 kr per 10 km in the employee's own car.")}
            {amountInput("taxFreeTravelAmount", sv ? "Skattefritt traktamente (kr)" : "Tax-free travel allowance (kr)", sv ? "Inom Skatteverkets belopp, vid övernattning minst 50 km hemifrån." : "Within Skatteverket's amounts, overnight at least 50 km from home.")}
          </div>
          <div className="row">
            {amountInput("taxableMileageAmount", sv ? "Skattepliktig bilersättning (kr)" : "Taxable mileage (kr)", sv ? "Den del som är över 25 kr per mil." : "The part above 25 kr per 10 km.")}
            {amountInput("taxableTravelAmount", sv ? "Skattepliktigt traktamente (kr)" : "Taxable travel allowance (kr)", sv ? "Den del som är över Skatteverkets belopp." : "The part above Skatteverket's amounts.")}
          </div>
        </div>
      ) : null}

      <label className="stack" style={{ gap: 4 }}>
        {sv ? "Anteckning" : "Note"}
        <textarea rows={2} value={value.notes} onChange={set("notes")} />
      </label>

      <div className="card stack" style={{ padding: 16, gap: 8 }} aria-live="polite">
        <h4 style={{ margin: 0 }}>{sv ? "Så blir lönen" : "What this pay comes to"}</h4>
        {previewError ? <p className="error">{previewError}</p> : null}
        {preview ? (
          <>
            <div className="grid">
              <div>
                <p className="label">{sv ? "Bruttolön" : "Gross pay"}</p>
                <p className="kpi">{money(preview.cashTaxable)}</p>
              </div>
              <div>
                <p className="label">{sv ? "Skatt" : "Tax"}</p>
                <p className="kpi">{money(preview.taxAmount)}</p>
              </div>
              <div>
                <p className="label">{sv ? "Att betala ut" : "To pay out"}</p>
                <p className="kpi">{money(preview.netPay)}</p>
              </div>
              <div>
                <p className="label">{sv ? "Arbetsgivaravgifter" : "Employer contributions"}</p>
                <p className="kpi">{money(preview.contributionAmount)}</p>
              </div>
              <div>
                <p className="label">{sv ? "Din totala kostnad" : "Your total cost"}</p>
                <p className="kpi">{money(preview.employerCost)}</p>
              </div>
            </div>
            <details>
              <summary>{sv ? "Visa hur det räknades" : "Show how it was worked out"}</summary>
              <ul className="note">
                {preview.explanation.map((line, index) => (
                  <li key={index}>{sv ? line.sv : line.en}</li>
                ))}
              </ul>
            </details>
            {preview.warnings.map((line, index) => (
              <p key={index} className="badge warn" style={{ whiteSpace: "normal" }}>
                {sv ? line.sv : line.en}
              </p>
            ))}
          </>
        ) : !previewError ? (
          <p className="note">{sv ? "Räknar..." : "Working it out..."}</p>
        ) : null}
      </div>
    </div>
  );
};
