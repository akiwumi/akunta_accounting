"use client";

import { useState } from "react";

import { type Locale } from "@/lib/i18n/locale";
import { SALARY_TYPE_HELP, TAX_MODE_HELP } from "@/lib/payroll/explain";

export type EmployeeFormValue = {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  personalNumber: string;
  addressLine1: string;
  postalCode: string;
  city: string;
  salaryType: string;
  monthlySalary: string;
  hourlyRate: string;
  taxMode: string;
  taxTable: string;
  taxColumn: string;
  taxAdjustmentRate: string;
  taxAdjustmentAmount: string;
  taxDecisionReference: string;
  holidayPayMode: string;
  pensionRate: string;
  workplaceAddress: string;
  workplaceCity: string;
  employmentStart: string;
  bankAccountName: string;
  bankClearingNumber: string;
  bankAccountNumber: string;
  iban: string;
  bic: string;
};

export const EMPTY_EMPLOYEE: EmployeeFormValue = {
  employeeNumber: "",
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  personalNumber: "",
  addressLine1: "",
  postalCode: "",
  city: "",
  salaryType: "MONTHLY",
  monthlySalary: "",
  hourlyRate: "",
  taxMode: "TABLE",
  taxTable: "",
  taxColumn: "",
  taxAdjustmentRate: "",
  taxAdjustmentAmount: "",
  taxDecisionReference: "",
  holidayPayMode: "NONE",
  pensionRate: "",
  workplaceAddress: "",
  workplaceCity: "",
  employmentStart: "",
  bankAccountName: "",
  bankClearingNumber: "",
  bankAccountNumber: "",
  iban: "",
  bic: ""
};

type EmployeeLike = Partial<Record<keyof EmployeeFormValue, string | number | null>>;

export const employeeFormFrom = (employee: EmployeeLike): EmployeeFormValue => {
  const value = { ...EMPTY_EMPLOYEE };
  for (const key of Object.keys(EMPTY_EMPLOYEE) as Array<keyof EmployeeFormValue>) {
    const raw = employee[key];
    if (raw === null || raw === undefined) continue;
    value[key] = String(raw);
  }
  if (employee.taxAdjustmentRate !== null && employee.taxAdjustmentRate !== undefined) {
    value.taxAdjustmentRate = String(Math.round(Number(employee.taxAdjustmentRate) * 10000) / 100);
  }
  if (employee.pensionRate !== null && employee.pensionRate !== undefined) {
    value.pensionRate = Number(employee.pensionRate) ? String(Math.round(Number(employee.pensionRate) * 10000) / 100) : "";
  }
  return value;
};

const num = (value: string) => {
  const parsed = Number(value.replace(",", ".").replace(/\s/g, ""));
  return value.trim() === "" || !Number.isFinite(parsed) ? null : parsed;
};

/** The JSON body for POST and PATCH /api/salaries/employees. */
export const employeePayload = (value: EmployeeFormValue) => ({
  employeeNumber: value.employeeNumber.trim() || null,
  firstName: value.firstName.trim(),
  lastName: value.lastName.trim(),
  email: value.email.trim() || null,
  phone: value.phone.trim() || null,
  personalNumber: value.personalNumber.trim(),
  addressLine1: value.addressLine1.trim() || null,
  postalCode: value.postalCode.trim() || null,
  city: value.city.trim() || null,
  salaryType: value.salaryType,
  monthlySalary: value.salaryType === "MONTHLY" ? num(value.monthlySalary) : null,
  hourlyRate: value.salaryType === "HOURLY" ? num(value.hourlyRate) : null,
  taxMode: value.taxMode,
  taxTable: value.taxTable.trim() || null,
  taxColumn: num(value.taxColumn),
  taxAdjustmentRate: num(value.taxAdjustmentRate) === null ? null : num(value.taxAdjustmentRate)! / 100,
  taxAdjustmentAmount: num(value.taxAdjustmentAmount),
  taxDecisionReference: value.taxDecisionReference.trim() || null,
  holidayPayMode: value.holidayPayMode,
  pensionRate: (num(value.pensionRate) ?? 0) / 100,
  workplaceAddress: value.workplaceAddress.trim() || null,
  workplaceCity: value.workplaceCity.trim() || null,
  employmentStart: value.employmentStart || null,
  bankAccountName: value.bankAccountName.trim() || null,
  bankClearingNumber: value.bankClearingNumber.trim() || null,
  bankAccountNumber: value.bankAccountNumber.trim() || null,
  iban: value.iban.trim() || null,
  bic: value.bic.trim() || null
});

type Props = {
  locale: Locale;
  initial: EmployeeFormValue;
  submitLabel: string;
  onSubmit: (value: EmployeeFormValue) => Promise<void>;
  onCancel?: () => void;
};

/**
 * Employee settings in the order a first-time employer meets them: who the
 * person is, what they are paid, how their tax is withheld, holiday pay and
 * pension, where they work (for the AGI) and where the money goes.
 */
export const EmployeeForm = ({ locale, initial, submitLabel, onSubmit, onCancel }: Props) => {
  const sv = locale === "sv";
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = (pair: { sv: string; en: string }) => (sv ? pair.sv : pair.en);

  const input = (key: keyof EmployeeFormValue, label: string, options: { type?: string; required?: boolean; hint?: string; placeholder?: string; inputMode?: "decimal" | "numeric" | "text" } = {}) => (
    <label className="stack" style={{ gap: 4 }}>
      {label}
      <input
        type={options.type ?? "text"}
        required={options.required}
        placeholder={options.placeholder}
        inputMode={options.inputMode}
        value={value[key]}
        onChange={(event) => setValue((previous) => ({ ...previous, [key]: event.target.value }))}
      />
      {options.hint ? <span className="note">{options.hint}</span> : null}
    </label>
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSubmit(value);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : sv ? "Kunde inte spara." : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  const help = TAX_MODE_HELP[value.taxMode];

  return (
    <form className="stack" onSubmit={submit}>
      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "1. Personen" : "1. The person"}</legend>
        <div className="row">
          {input("firstName", sv ? "Förnamn" : "First name", { required: true })}
          {input("lastName", sv ? "Efternamn" : "Last name", { required: true })}
          {input("personalNumber", sv ? "Personnummer" : "Personal identity number", {
            required: true,
            placeholder: "ÅÅÅÅMMDD-NNNN",
            hint: sv ? "Avgör skattekolumn och arbetsgivaravgift. Visas bara maskat i listor." : "Decides the tax column and employer contributions. Only shown masked in lists."
          })}
        </div>
        <div className="row">
          {input("email", sv ? "E-post" : "Email", { type: "email" })}
          {input("phone", sv ? "Telefon" : "Phone")}
          {input("employeeNumber", sv ? "Anställningsnummer" : "Employee number")}
          {input("employmentStart", sv ? "Anställd från" : "Employed from", { type: "date" })}
        </div>
        <div className="row">
          {input("addressLine1", sv ? "Hemadress" : "Home address")}
          {input("postalCode", sv ? "Postnummer" : "Postcode")}
          {input("city", sv ? "Ort" : "Town")}
        </div>
      </fieldset>

      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "2. Lön" : "2. Pay"}</legend>
        <div className="row" role="radiogroup">
          {(["MONTHLY", "HOURLY"] as const).map((type) => (
            <label key={type} className="row" style={{ gap: 6, alignItems: "center" }}>
              <input
                type="radio"
                name="salaryType"
                checked={value.salaryType === type}
                onChange={() => setValue((previous) => ({ ...previous, salaryType: type, holidayPayMode: type === "HOURLY" ? "PERCENT_12" : previous.holidayPayMode }))}
              />
              {type === "MONTHLY" ? (sv ? "Månadslön" : "Monthly salary") : sv ? "Timlön" : "Hourly pay"}
            </label>
          ))}
        </div>
        <p className="note">{t(SALARY_TYPE_HELP[value.salaryType] ?? SALARY_TYPE_HELP.MONTHLY)}</p>
        <div className="row">
          {value.salaryType === "MONTHLY"
            ? input("monthlySalary", sv ? "Månadslön (kr)" : "Monthly salary (kr)", { type: "number", inputMode: "decimal" })
            : input("hourlyRate", sv ? "Timlön (kr)" : "Hourly rate (kr)", { type: "number", inputMode: "decimal" })}
        </div>
      </fieldset>

      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "3. Skatt" : "3. Tax"}</legend>
        <label className="stack" style={{ gap: 4 }}>
          {sv ? "Hur ska skatten dras?" : "How is tax withheld?"}
          <select value={value.taxMode} onChange={(event) => setValue((previous) => ({ ...previous, taxMode: event.target.value }))}>
            {Object.entries(TAX_MODE_HELP).map(([mode, entry]) => (
              <option key={mode} value={mode}>
                {t(entry.title)}
              </option>
            ))}
          </select>
        </label>
        {help ? <p className="note" style={{ maxWidth: "76ch" }}>{t(help.body)}</p> : null}
        {value.taxMode === "TABLE" ? (
          <div className="row">
            {input("taxTable", sv ? "Skattetabell (29 till 42)" : "Tax table (29 to 42)", { inputMode: "numeric", placeholder: "33" })}
            <label className="stack" style={{ gap: 4 }}>
              {sv ? "Kolumn" : "Column"}
              <select value={value.taxColumn} onChange={(event) => setValue((previous) => ({ ...previous, taxColumn: event.target.value }))}>
                <option value="">{sv ? "Välj från personnumret" : "Choose from the personnummer"}</option>
                {[1, 2, 3, 4, 5, 6].map((column) => (
                  <option key={column} value={String(column)}>
                    {sv ? `Kolumn ${column}` : `Column ${column}`}
                  </option>
                ))}
              </select>
              <span className="note">{sv ? "Ändra bara om skattebeskedet säger en annan kolumn." : "Only change it if the tax notice says another column."}</span>
            </label>
          </div>
        ) : null}
        {value.taxMode === "ADJUSTED_PERCENT" ? (
          <div className="row">
            {input("taxAdjustmentRate", sv ? "Procent enligt beslutet" : "Percentage in the decision", { type: "number", inputMode: "decimal", placeholder: "25" })}
            {input("taxDecisionReference", sv ? "Beslutets datum eller nummer" : "Decision date or number")}
          </div>
        ) : null}
        {value.taxMode === "ADJUSTED_AMOUNT" ? (
          <div className="row">
            {input("taxAdjustmentAmount", sv ? "Skatt per månad (kr)" : "Tax per month (kr)", { type: "number", inputMode: "decimal" })}
            {input("taxDecisionReference", sv ? "Beslutets datum eller nummer" : "Decision date or number")}
          </div>
        ) : null}
        {value.taxMode === "SINK" || value.taxMode === "A_SINK" ? (
          <div className="row">{input("taxDecisionReference", sv ? "SINK-beslutets datum eller nummer" : "SINK decision date or number")}</div>
        ) : null}
      </fieldset>

      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "4. Semester och pension" : "4. Holiday and pension"}</legend>
        <label className="row" style={{ gap: 6, alignItems: "center" }}>
          <input
            type="checkbox"
            checked={value.holidayPayMode === "PERCENT_12"}
            onChange={(event) => setValue((previous) => ({ ...previous, holidayPayMode: event.target.checked ? "PERCENT_12" : "NONE" }))}
          />
          {sv ? "Betala ut semesterersättning 12 % med varje lön" : "Pay 12 % holiday pay with every salary"}
        </label>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? "Vanligt för timanställda och korta anställningar: 12 % av lönen betalas ut direkt i stället för betald semester. Månadsanställda tar i stället ut semester med lön, och den semesterlönen räknar Akunta inte ut."
            : "Common for hourly and short-term staff: 12 % of the pay is paid at once instead of paid leave. Monthly staff take paid leave instead, and Akunta does not calculate that holiday pay."}
        </p>
        <div className="row">
          {input("pensionRate", sv ? "Tjänstepension (% av lönen, valfritt)" : "Occupational pension (% of pay, optional)", {
            type: "number",
            inputMode: "decimal",
            hint: sv ? "Lämna tomt om du inte har lovat någon pension." : "Leave empty if you have not promised a pension."
          })}
        </div>
      </fieldset>

      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "5. Arbetsplats" : "5. Workplace"}</legend>
        <p className="note">{sv ? "Skatteverket vill veta var personen arbetar (ruta 245 och 246 i AGI:n). Tomt betyder företagets adress." : "Skatteverket wants to know where the person works (fields 245 and 246 in the AGI). Empty means the business address."}</p>
        <div className="row">
          {input("workplaceAddress", sv ? "Gatuadress" : "Street address")}
          {input("workplaceCity", sv ? "Ort" : "Town")}
        </div>
      </fieldset>

      <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{sv ? "6. Bankkonto för lönen" : "6. Bank account for the pay"}</legend>
        <div className="row">
          {input("bankAccountName", sv ? "Bank" : "Bank")}
          {input("bankClearingNumber", sv ? "Clearingnummer" : "Clearing number", { inputMode: "numeric" })}
          {input("bankAccountNumber", sv ? "Kontonummer" : "Account number", { inputMode: "numeric" })}
        </div>
        <div className="row">
          {input("iban", "IBAN", { hint: sv ? "Bara för konton utomlands." : "Only for accounts abroad." })}
          {input("bic", "BIC")}
        </div>
      </fieldset>

      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="row">
        <button type="submit" disabled={saving}>
          {saving ? (sv ? "Sparar..." : "Saving...") : submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="button secondary" onClick={onCancel}>
            {sv ? "Avbryt" : "Cancel"}
          </button>
        ) : null}
      </div>
    </form>
  );
};
