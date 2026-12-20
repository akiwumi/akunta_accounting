"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { EmployeeForm, EMPTY_EMPLOYEE, employeePayload } from "@/components/salaries/EmployeeForm";
import { useSessionInfo } from "@/components/layout/SessionContext";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import { TAX_MODE_HELP } from "@/lib/payroll/explain";

export type EmployeeRow = {
  id: string;
  fullName: string;
  employeeNumber: string | null;
  /** Masked. */
  personalNumber: string;
  salaryType: string;
  monthlySalary: number | null;
  hourlyRate: number | null;
  taxMode: string;
  taxTable: string | null;
  status: string;
  missing: Array<{ sv: string; en: string }>;
  paidThisYear: number;
};

type Props = {
  locale: Locale;
  initialEmployees: EmployeeRow[];
};

export const SalariesManager = ({ locale, initialEmployees }: Props) => {
  const sv = locale === "sv";
  const router = useRouter();
  const { canWrite } = useSessionInfo();
  const money = (value: number) => formatMoney(value, "SEK", sv ? "sv-SE" : "en-GB");
  const [adding, setAdding] = useState(initialEmployees.length === 0);
  const [showInactive, setShowInactive] = useState(false);
  const employees = initialEmployees.filter((employee) => showInactive || employee.status === "ACTIVE");
  const inactiveCount = initialEmployees.filter((employee) => employee.status !== "ACTIVE").length;

  const create = async (value: typeof EMPTY_EMPLOYEE) => {
    const response = await fetch("/api/salaries/employees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(employeePayload(value))
    });
    const json = (await response.json()) as { employee?: { id: string }; error?: string };
    if (!response.ok || !json.employee) throw new Error(json.error ?? (sv ? "Kunde inte spara den anställda." : "Could not save the employee."));
    router.push(`/salaries/${json.employee.id}`);
  };

  return (
    <div className="stack salariesManager">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0 }}>{sv ? "Anställda" : "Employees"}</h2>
        <div className="row">
          {inactiveCount > 0 ? (
            <button type="button" className="button tertiary" onClick={() => setShowInactive((value) => !value)}>
              {showInactive ? (sv ? "Dölj inaktiva" : "Hide inactive") : sv ? `Visa inaktiva (${inactiveCount})` : `Show inactive (${inactiveCount})`}
            </button>
          ) : null}
          {canWrite && !adding ? (
            <button type="button" onClick={() => setAdding(true)}>
              {sv ? "Lägg till anställd" : "Add employee"}
            </button>
          ) : null}
        </div>
      </div>

      {canWrite && adding ? (
        <article className="card stack" id="salary-employee-create" style={{ padding: 24 }}>
          <h3 style={{ margin: 0 }}>{sv ? "Ny anställd" : "New employee"}</h3>
          <p className="note" style={{ maxWidth: "76ch" }}>
            {sv
              ? "Du behöver personnummer, lön och skattetabell. Skattetabellen står på den anställdas skattebesked eller i Skatteverkets e-tjänst. Allt kan ändras senare."
              : "You need the personnummer, the pay and the tax table. The tax table is on the employee's tax notice or in Skatteverket's e-service. Everything can be changed later."}
          </p>
          <EmployeeForm
            locale={locale}
            initial={EMPTY_EMPLOYEE}
            submitLabel={sv ? "Spara anställd" : "Save employee"}
            onSubmit={create}
            onCancel={initialEmployees.length > 0 ? () => setAdding(false) : undefined}
          />
        </article>
      ) : null}

      <article className="card" id="salary-employees-list">
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{sv ? "Anställd" : "Employee"}</th>
                <th scope="col">{sv ? "Personnummer" : "Personnummer"}</th>
                <th scope="col">{sv ? "Lön" : "Pay"}</th>
                <th scope="col">{sv ? "Skatt" : "Tax"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Utbetalt i år" : "Paid this year"}</th>
                <th scope="col">{sv ? "Status" : "Status"}</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => (
                <tr key={employee.id}>
                  <td>
                    <Link className="textLink" href={`/salaries/${employee.id}`}>
                      {employee.fullName}
                    </Link>
                    {employee.employeeNumber ? <div className="note">{employee.employeeNumber}</div> : null}
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{employee.personalNumber}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {employee.salaryType === "HOURLY"
                      ? employee.hourlyRate !== null
                        ? `${money(employee.hourlyRate)} / ${sv ? "tim" : "h"}`
                        : "-"
                      : employee.monthlySalary !== null
                        ? `${money(employee.monthlySalary)} / ${sv ? "mån" : "month"}`
                        : "-"}
                  </td>
                  <td>
                    {employee.taxMode === "TABLE" && employee.taxTable
                      ? sv ? `Tabell ${employee.taxTable}` : `Table ${employee.taxTable}`
                      : sv ? TAX_MODE_HELP[employee.taxMode]?.title.sv : TAX_MODE_HELP[employee.taxMode]?.title.en}
                  </td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(employee.paidThisYear)}</td>
                  <td>
                    {employee.status !== "ACTIVE" ? (
                      <span className="badge">{sv ? "Inaktiv" : "Inactive"}</span>
                    ) : employee.missing.length > 0 ? (
                      <span className="badge warn" title={employee.missing.map((item) => (sv ? item.sv : item.en)).join(", ")}>
                        {sv ? "Uppgifter saknas" : "Details missing"}
                      </span>
                    ) : (
                      <span className="badge good">{sv ? "Klar för lön" : "Ready for payroll"}</span>
                    )}
                  </td>
                </tr>
              ))}
              {employees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="note">
                    {sv ? "Inga anställda än." : "No employees yet."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
};
