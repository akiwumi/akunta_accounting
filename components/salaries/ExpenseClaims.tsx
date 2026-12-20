"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { useSessionInfo } from "@/components/layout/SessionContext";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";

export type ExpenseRow = {
  id: string;
  expenseDate: string;
  category: string;
  description: string;
  grossAmount: number;
  vatAmount: number;
  currency: string;
  status: string;
};

const CATEGORIES = [
  { value: "Travel", sv: "Resor", en: "Travel" },
  { value: "Meals", sv: "Måltider", en: "Meals" },
  { value: "Equipment", sv: "Inventarier", en: "Equipment" },
  { value: "Phone", sv: "Telefon", en: "Phone" },
  { value: "Training", sv: "Utbildning", en: "Training" },
  { value: "Representation", sv: "Representation", en: "Representation" },
  { value: "Other", sv: "Övrigt", en: "Other" }
];

const STATUS: Record<string, { sv: string; en: string; tone: string }> = {
  PENDING: { sv: "Väntar", en: "Pending", tone: "badge" },
  APPROVED: { sv: "Godkänt", en: "Approved", tone: "badge warn" },
  PAID: { sv: "Ersatt", en: "Repaid", tone: "badge good" }
};

/** Expense claims (utlägg): register, approve and repay. Uses the existing expense routes. */
export const ExpenseClaims = ({ locale, employeeId, today, expenses }: { locale: Locale; employeeId: string; today: string; expenses: ExpenseRow[] }) => {
  const sv = locale === "sv";
  const router = useRouter();
  const { canWrite } = useSessionInfo();
  const [form, setForm] = useState({ expenseDate: today, category: "Travel", description: "", grossAmount: "", vatAmount: "", currency: "SEK" });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const call = async (key: string, url: string, body: unknown) => {
    setBusy(key);
    setError(null);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? (sv ? "Det gick inte." : "That did not work."));
      if (key === "create") {
        setOpen(false);
        setForm({ ...form, description: "", grossAmount: "", vatAmount: "" });
      }
      router.refresh();
    } catch (callError) {
      setError(callError instanceof Error ? callError.message : String(callError));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="stack">
      {canWrite ? (
        open ? (
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void call("create", `/api/salaries/employees/${employeeId}/expenses`, {
                expenseDate: form.expenseDate,
                category: form.category,
                description: form.description.trim(),
                grossAmount: Number(form.grossAmount),
                vatAmount: Number(form.vatAmount || "0"),
                currency: form.currency
              });
            }}
          >
            <div className="row">
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Datum" : "Date"}
                <input type="date" required value={form.expenseDate} onChange={(event) => setForm({ ...form, expenseDate: event.target.value })} />
              </label>
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Typ" : "Type"}
                <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
                  {CATEGORIES.map((category) => (
                    <option key={category.value} value={category.value}>
                      {sv ? category.sv : category.en}
                    </option>
                  ))}
                </select>
              </label>
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Beskrivning" : "Description"}
                <input required value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
              </label>
            </div>
            <div className="row">
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Belopp inklusive moms" : "Amount including VAT"}
                <input type="number" min={0} step="0.01" required value={form.grossAmount} onChange={(event) => setForm({ ...form, grossAmount: event.target.value })} />
              </label>
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Varav moms" : "Of which VAT"}
                <input type="number" min={0} step="0.01" value={form.vatAmount} onChange={(event) => setForm({ ...form, vatAmount: event.target.value })} />
              </label>
              <label className="stack" style={{ gap: 4 }}>
                {sv ? "Valuta" : "Currency"}
                <input maxLength={3} value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value.toUpperCase() })} />
              </label>
            </div>
            <div className="row">
              <button type="submit" disabled={busy !== null}>
                {busy === "create" ? (sv ? "Sparar..." : "Saving...") : sv ? "Spara utlägg" : "Save expense"}
              </button>
              <button type="button" className="button tertiary" onClick={() => setOpen(false)}>
                {sv ? "Avbryt" : "Cancel"}
              </button>
            </div>
          </form>
        ) : (
          <button type="button" className="button secondary" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>
            {sv ? "Registrera utlägg" : "Add expense claim"}
          </button>
        )
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="tableWrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{sv ? "Datum" : "Date"}</th>
              <th scope="col">{sv ? "Beskrivning" : "Description"}</th>
              <th scope="col" style={{ textAlign: "right" }}>{sv ? "Belopp" : "Amount"}</th>
              <th scope="col">{sv ? "Status" : "Status"}</th>
              <th scope="col">{sv ? "Åtgärder" : "Actions"}</th>
            </tr>
          </thead>
          <tbody>
            {expenses.map((expense) => (
              <tr key={expense.id}>
                <td>{expense.expenseDate}</td>
                <td>
                  {expense.description}
                  <div className="note">{CATEGORIES.find((category) => category.value === expense.category)?.[sv ? "sv" : "en"] ?? expense.category}</div>
                </td>
                <td style={{ textAlign: "right" }}>{formatMoney(expense.grossAmount, expense.currency, sv ? "sv-SE" : "en-GB")}</td>
                <td>
                  <span className={STATUS[expense.status]?.tone ?? "badge"}>{STATUS[expense.status] ? (sv ? STATUS[expense.status].sv : STATUS[expense.status].en) : expense.status}</span>
                </td>
                <td>
                  {canWrite && expense.status === "PENDING" ? (
                    <button type="button" className="button secondary" disabled={busy !== null} onClick={() => call(`a-${expense.id}`, `/api/salaries/expenses/${expense.id}/approve`, {})}>
                      {sv ? "Godkänn" : "Approve"}
                    </button>
                  ) : null}
                  {canWrite && expense.status === "APPROVED" ? (
                    <button type="button" className="button secondary" disabled={busy !== null} onClick={() => call(`p-${expense.id}`, `/api/salaries/expenses/${expense.id}/pay`, {})}>
                      {sv ? "Ersatt, bokför" : "Repaid, book it"}
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
            {expenses.length === 0 ? (
              <tr>
                <td colSpan={5} className="note">
                  {sv ? "Inga utlägg." : "No expense claims."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
};
