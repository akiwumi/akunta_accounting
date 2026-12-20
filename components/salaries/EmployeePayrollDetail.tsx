"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useSessionInfo } from "@/components/layout/SessionContext";
import { ExpenseClaims, type ExpenseRow } from "@/components/salaries/ExpenseClaims";
import { EmployeeForm, employeeFormFrom, employeePayload, type EmployeeFormValue } from "@/components/salaries/EmployeeForm";
import { SalaryEntryActions } from "@/components/salaries/SalaryEntryActions";
import { SalaryItemsForm, salaryItemsFromEntry, salaryItemsPayload, type SalaryItemsValue } from "@/components/salaries/SalaryItemsForm";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import { CONTRIBUTION_HELP, TAX_MODE_HELP } from "@/lib/payroll/explain";

export type DetailEntry = {
  id: string;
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
  taxableGross: number;
  preliminaryTaxAmount: number;
  employerContributionAmount: number;
  contributionCategory: string | null;
  netSalary: number;
  status: string;
  notes: string | null;
  transactionId: string | null;
};

export type DetailExpense = ExpenseRow;

export type DetailEmployee = {
  id: string;
  fullName: string;
  personalNumber: string;
  email: string | null;
  phone: string | null;
  salaryType: string;
  monthlySalary: number | null;
  hourlyRate: number | null;
  taxMode: string;
  taxTable: string | null;
  taxColumn: number | null;
  taxAdjustmentRate: number | null;
  taxAdjustmentAmount: number | null;
  holidayPayMode: string;
  pensionRate: number;
  workplaceAddress: string | null;
  workplaceCity: string | null;
  bankClearingNumber: string | null;
  bankAccountNumber: string | null;
  iban: string | null;
  status: string;
  contributionCategory: string;
  missing: Array<{ sv: string; en: string }>;
};

type Props = {
  locale: Locale;
  today: string;
  employee: DetailEmployee;
  entries: DetailEntry[];
  expenses: DetailExpense[];
};

const STATUS: Record<string, { sv: string; en: string; tone: string }> = {
  DRAFT: { sv: "Utkast", en: "Draft", tone: "badge" },
  APPROVED: { sv: "Godkänd", en: "Approved", tone: "badge warn" },
  PAID: { sv: "Betald", en: "Paid", tone: "badge good" }
};

export const EmployeePayrollDetail = ({ locale, today, employee, entries, expenses }: Props) => {
  const sv = locale === "sv";
  const router = useRouter();
  const { canWrite } = useSessionInfo();
  const money = (value: number) => formatMoney(value, "SEK", sv ? "sv-SE" : "en-GB");
  const t = (pair: { sv: string; en: string }) => (sv ? pair.sv : pair.en);

  const [editingProfile, setEditingProfile] = useState<EmployeeFormValue | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [newItems, setNewItems] = useState<SalaryItemsValue | null>(null);
  const [editing, setEditing] = useState<{ id: string; value: SalaryItemsValue } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = () => router.refresh();

  const startEditProfile = async () => {
    setProfileError(null);
    const response = await fetch(`/api/salaries/employees/${employee.id}?full=1`);
    const json = (await response.json()) as { employee?: Record<string, string | number | null>; error?: string };
    if (!response.ok || !json.employee) {
      setProfileError(json.error ?? (sv ? "Kunde inte hämta uppgifterna." : "Could not load the details."));
      return;
    }
    setEditingProfile(employeeFormFrom(json.employee));
  };

  const saveProfile = async (value: EmployeeFormValue) => {
    const response = await fetch(`/api/salaries/employees/${employee.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(employeePayload(value))
    });
    const json = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(json.error ?? (sv ? "Kunde inte spara." : "Could not save."));
    setEditingProfile(null);
    refresh();
  };

  const setStatus = async (status: "ACTIVE" | "INACTIVE") => {
    const response = await fetch(`/api/salaries/employees/${employee.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });
    if (response.ok) refresh();
  };

  const blankItems = (): SalaryItemsValue => ({
    payrollDate: today,
    periodFrom: `${today.slice(0, 8)}01`,
    periodTo: "",
    monthlySalary: employee.monthlySalary !== null ? String(employee.monthlySalary) : "",
    hours: "",
    hourlyRate: employee.hourlyRate !== null ? String(employee.hourlyRate) : "",
    overtimeAmount: "",
    bonusAmount: "",
    benefitsAmount: "",
    taxableMileageAmount: "",
    taxableTravelAmount: "",
    taxFreeMileageAmount: "",
    taxFreeTravelAmount: "",
    notes: ""
  });

  const saveSalary = async (mode: "create" | "update") => {
    setSaving(true);
    setError(null);
    try {
      const value = mode === "create" ? newItems! : editing!.value;
      const response = await fetch(mode === "create" ? `/api/salaries/employees/${employee.id}/salary` : `/api/salaries/salary/${editing!.id}`, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(salaryItemsPayload(value, employee.salaryType))
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? (sv ? "Kunde inte spara lönen." : "Could not save the salary."));
      setNewItems(null);
      setEditing(null);
      refresh();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  const taxSummary = () => {
    if (employee.taxMode === "TABLE") {
      return employee.taxTable
        ? sv
          ? `Tabell ${employee.taxTable}, ${employee.taxColumn ? `kolumn ${employee.taxColumn}` : "kolumn från personnumret"}`
          : `Table ${employee.taxTable}, ${employee.taxColumn ? `column ${employee.taxColumn}` : "column from the personnummer"}`
        : sv ? "Tabell saknas" : "Table missing";
    }
    if (employee.taxMode === "ADJUSTED_PERCENT" && employee.taxAdjustmentRate !== null) {
      return `${t(TAX_MODE_HELP.ADJUSTED_PERCENT.title)}: ${Math.round(employee.taxAdjustmentRate * 10000) / 100} %`;
    }
    if (employee.taxMode === "ADJUSTED_AMOUNT" && employee.taxAdjustmentAmount !== null) {
      return `${t(TAX_MODE_HELP.ADJUSTED_AMOUNT.title)}: ${money(employee.taxAdjustmentAmount)}`;
    }
    return t(TAX_MODE_HELP[employee.taxMode]?.title ?? TAX_MODE_HELP.TABLE.title);
  };

  return (
    <section className="page">
      <div className="row">
        <Link className="textLink" href="/salaries">
          {sv ? "Tillbaka till löner" : "Back to payroll"}
        </Link>
      </div>
      <h1 className="title">{employee.fullName}</h1>

      <article className="card stack" id="salary-employee-profile" style={{ padding: 24 }}>
        {editingProfile ? (
          <EmployeeForm
            locale={locale}
            initial={editingProfile}
            submitLabel={sv ? "Spara ändringar" : "Save changes"}
            onSubmit={saveProfile}
            onCancel={() => setEditingProfile(null)}
          />
        ) : (
          <>
            <div className="grid">
              <div>
                <p className="label">{sv ? "Personnummer" : "Personnummer"}</p>
                <p>{employee.personalNumber}</p>
              </div>
              <div>
                <p className="label">{sv ? "Lön" : "Pay"}</p>
                <p>
                  {employee.salaryType === "HOURLY"
                    ? `${employee.hourlyRate !== null ? money(employee.hourlyRate) : "-"} ${sv ? "per timme" : "per hour"}`
                    : `${employee.monthlySalary !== null ? money(employee.monthlySalary) : "-"} ${sv ? "per månad" : "per month"}`}
                </p>
              </div>
              <div>
                <p className="label">{sv ? "Skatt" : "Tax"}</p>
                <p>{taxSummary()}</p>
              </div>
              <div>
                <p className="label">{sv ? "Arbetsgivaravgift" : "Employer contributions"}</p>
                <p>{t(CONTRIBUTION_HELP[employee.contributionCategory] ?? CONTRIBUTION_HELP.FULL)}</p>
              </div>
              <div>
                <p className="label">{sv ? "Semesterersättning" : "Holiday pay"}</p>
                <p>{employee.holidayPayMode === "PERCENT_12" ? (sv ? "12 % med varje lön" : "12 % with every salary") : sv ? "Nej" : "No"}</p>
              </div>
              <div>
                <p className="label">{sv ? "Bankkonto" : "Bank account"}</p>
                <p>{employee.bankAccountNumber ? `${employee.bankClearingNumber ?? ""} ${employee.bankAccountNumber}`.trim() : (employee.iban ?? "-")}</p>
              </div>
            </div>
            {employee.missing.length > 0 ? (
              <p className="badge warn" style={{ whiteSpace: "normal" }}>
                {sv ? "Fyll i innan lönen: " : "Fill in before payroll: "}
                {employee.missing.map(t).join(", ")}
              </p>
            ) : null}
            {profileError ? <p className="error">{profileError}</p> : null}
            {canWrite ? (
              <div className="row">
                <button type="button" className="button secondary" onClick={startEditProfile}>
                  {sv ? "Ändra uppgifter" : "Edit details"}
                </button>
                {employee.status === "ACTIVE" ? (
                  <button type="button" className="button tertiary" onClick={() => setStatus("INACTIVE")}>
                    {sv ? "Avsluta anställningen" : "End the employment"}
                  </button>
                ) : (
                  <button type="button" className="button tertiary" onClick={() => setStatus("ACTIVE")}>
                    {sv ? "Gör aktiv igen" : "Make active again"}
                  </button>
                )}
              </div>
            ) : null}
          </>
        )}
      </article>

      <article className="card stack" id="salary-runs" style={{ padding: 24 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
          <h2 style={{ margin: 0 }}>{sv ? "Löner" : "Salaries"}</h2>
          {canWrite && employee.status === "ACTIVE" && !newItems ? (
            <button type="button" className="button secondary" onClick={() => setNewItems(blankItems())}>
              {sv ? "Ny lön eller extra utbetalning" : "New salary or extra payment"}
            </button>
          ) : null}
        </div>
        <p className="note">
          {sv ? "Den vanliga månadslönen skapas enklast för alla på en gång under " : "The usual monthly pay is easiest to create for everyone at once in "}
          <Link className="textLink" href="/salaries/run">
            {sv ? "Kör lönen" : "Run payroll"}
          </Link>
          .
        </p>

        {newItems ? (
          <div className="card stack" style={{ padding: 16 }}>
            <SalaryItemsForm locale={locale} employeeId={employee.id} salaryType={employee.salaryType} value={newItems} onChange={setNewItems} />
            <div className="row">
              <button type="button" disabled={saving} onClick={() => saveSalary("create")}>
                {saving ? (sv ? "Sparar..." : "Saving...") : sv ? "Spara som utkast" : "Save as draft"}
              </button>
              <button type="button" className="button tertiary" onClick={() => setNewItems(null)}>
                {sv ? "Avbryt" : "Cancel"}
              </button>
            </div>
          </div>
        ) : null}
        {error ? <p className="error" role="alert">{error}</p> : null}

        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{sv ? "Utbetalning" : "Payment"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Brutto" : "Gross"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Skatt" : "Tax"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Netto" : "Net"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Avgifter" : "Contributions"}</th>
                <th scope="col">{sv ? "Status" : "Status"}</th>
                <th scope="col">{sv ? "Åtgärder" : "Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) =>
                editing?.id === entry.id ? (
                  <tr key={entry.id}>
                    <td colSpan={7}>
                      <SalaryItemsForm
                        locale={locale}
                        employeeId={employee.id}
                        salaryType={employee.salaryType}
                        salaryEntryId={entry.id}
                        value={editing.value}
                        onChange={(value) => setEditing({ id: entry.id, value })}
                      />
                      <div className="row">
                        <button type="button" disabled={saving} onClick={() => saveSalary("update")}>
                          {saving ? (sv ? "Sparar..." : "Saving...") : sv ? "Spara" : "Save"}
                        </button>
                        <button type="button" className="button tertiary" onClick={() => setEditing(null)}>
                          {sv ? "Avbryt" : "Cancel"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={entry.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{entry.payrollDate}</td>
                    <td style={{ textAlign: "right" }}>{money(entry.taxableGross - entry.benefitsAmount)}</td>
                    <td style={{ textAlign: "right" }}>{money(entry.preliminaryTaxAmount)}</td>
                    <td style={{ textAlign: "right" }}>{money(entry.netSalary)}</td>
                    <td style={{ textAlign: "right" }}>{money(entry.employerContributionAmount)}</td>
                    <td>
                      <span className={STATUS[entry.status]?.tone ?? "badge"}>{t(STATUS[entry.status] ?? { sv: entry.status, en: entry.status })}</span>
                    </td>
                    <td>
                      <SalaryEntryActions
                        locale={locale}
                        entry={entry}
                        canWrite={canWrite}
                        onChanged={refresh}
                        onEdit={() => setEditing({ id: entry.id, value: salaryItemsFromEntry(entry) })}
                      />
                    </td>
                  </tr>
                )
              )}
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="note">
                    {sv ? "Inga löner än." : "No salaries yet."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </article>

      <article className="card stack" id="salary-expenses" style={{ padding: 24 }}>
        <h2 style={{ margin: 0 }}>{sv ? "Utlägg" : "Expense claims"}</h2>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? "Utlägg med kvitto som den anställda har betalat åt företaget. De ersätts skattefritt och redovisas inte i AGI:n."
            : "Expenses with a receipt that the employee paid for the business. They are repaid tax-free and are not reported in the AGI."}
        </p>
        <ExpenseClaims locale={locale} employeeId={employee.id} today={today} expenses={expenses} />
      </article>
    </section>
  );
};
