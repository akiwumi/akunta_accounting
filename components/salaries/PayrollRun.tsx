"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { useSessionInfo } from "@/components/layout/SessionContext";
import { SalaryEntryActions } from "@/components/salaries/SalaryEntryActions";
import { SalaryItemsForm, salaryItemsFromEntry, salaryItemsPayload, type SalaryItemsValue } from "@/components/salaries/SalaryItemsForm";
import { formatMoney } from "@/lib/data/format";
import { type Locale } from "@/lib/i18n/locale";
import { CONTRIBUTION_HELP } from "@/lib/payroll/explain";
import type { PayrollMonth } from "@/lib/payroll/run";

type AgiLine = {
  employeeName: string;
  personalNumber: string;
  contributionCategory: string;
  cashPay: number;
  benefits: number;
  taxWithheld: number;
  sinkTax: number;
  aSinkTax: number;
  mileageAllowance: boolean;
  travelAllowance: boolean;
  employerContrib: number;
};

type AgiOverview = {
  payload: {
    orgNumber: string;
    dueDate: string;
    lines: AgiLine[];
    contributionGroups: Array<{ key: string; label: { sv: string; en: string }; base: number; rate: number; fee: number }>;
    totals: { totalGross: number; totalTax: number; totalContrib: number; toPay: number; bookedTax: number; bookedContrib: number };
    unfinishedCount: number;
    problems: Array<{ sv: string; en: string }>;
  };
  defaultContact: { name: string; email: string; phone: string };
};

const MONTHS_SV = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (value: number) => String(value).padStart(2, "0");

const Step = ({ number, title, done, children }: { number: number; title: string; done?: boolean; children: React.ReactNode }) => (
  <article className="card stack" style={{ padding: 24 }}>
    <div className="row" style={{ alignItems: "baseline", gap: 10 }}>
      <span className={done ? "badge good" : "badge"} aria-hidden="true">
        {number}
      </span>
      <h2 style={{ margin: 0 }}>{title}</h2>
    </div>
    {children}
  </article>
);

export const PayrollRun = ({ locale, month: data, today }: { locale: Locale; month: PayrollMonth; today: string }) => {
  const sv = locale === "sv";
  const router = useRouter();
  const { canWrite } = useSessionInfo();
  const money = (value: number) => formatMoney(value, "SEK", sv ? "sv-SE" : "en-GB");
  const t = (pair: { sv: string; en: string }) => (sv ? pair.sv : pair.en);
  const monthName = (sv ? MONTHS_SV : MONTHS_EN)[data.month - 1];
  const lastDay = new Date(Date.UTC(data.year, data.month, 0)).getUTCDate();

  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<string[]>([]);
  const [payDay, setPayDay] = useState(Math.min(25, lastDay));
  const [paymentDate, setPaymentDate] = useState(`${data.year}-${pad(data.month)}-${pad(Math.min(25, lastDay))}`);
  const [editing, setEditing] = useState<{ id: string; employeeId: string; salaryType: string; value: SalaryItemsValue } | null>(null);
  const [agi, setAgi] = useState<AgiOverview | null>(null);
  const [agiError, setAgiError] = useState<string | null>(null);
  const [contact, setContact] = useState({ name: "", email: "", phone: "" });
  const [taxDate, setTaxDate] = useState(today);
  const [taxAccount, setTaxAccount] = useState<"1930" | "1630">("1930");

  const entries = data.rows.flatMap((row) => row.entries);
  const allPaid = entries.length > 0 && data.counts.paid === entries.length;

  const loadAgi = useCallback(async () => {
    setAgiError(null);
    const response = await fetch(`/api/payroll/agi?year=${data.year}&month=${data.month}`);
    const json = (await response.json()) as AgiOverview & { error?: string };
    if (!response.ok) {
      setAgiError(json.error ?? (sv ? "Kunde inte hämta AGI:n." : "Could not load the AGI."));
      return;
    }
    setAgi(json);
    setContact((previous) => (previous.name || previous.email || previous.phone ? previous : json.defaultContact));
  }, [data.year, data.month, sv]);

  useEffect(() => {
    void loadAgi();
  }, [loadAgi, data]);

  const run = async (key: string, url: string, body: unknown, method = "POST") => {
    setBusy(key);
    setMessages([]);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await response.json().catch(() => ({}))) as { error?: string; errors?: Array<{ message: string }> };
      if (!response.ok) throw new Error(json.error ?? (sv ? "Det gick inte." : "That did not work."));
      if (json.errors?.length) setMessages(json.errors.map((item) => item.message));
      router.refresh();
    } catch (error) {
      setMessages([error instanceof Error ? error.message : String(error)]);
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy("edit");
    try {
      const response = await fetch(`/api/salaries/salary/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(salaryItemsPayload(editing.value, editing.salaryType))
      });
      const json = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? (sv ? "Kunde inte spara." : "Could not save."));
      setEditing(null);
      router.refresh();
    } catch (error) {
      setMessages([error instanceof Error ? error.message : String(error)]);
    } finally {
      setBusy(null);
    }
  };

  const downloadXml = async () => {
    setBusy("xml");
    setAgiError(null);
    try {
      const response = await fetch("/api/payroll/agi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: data.year, month: data.month, contact })
      });
      if (!response.ok) {
        const json = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? (sv ? "Kunde inte skapa filen." : "Could not create the file."));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `arbetsgivardeklaration-${data.year}${pad(data.month)}-ej-validerad.xml`;
      link.click();
      URL.revokeObjectURL(url);
      router.refresh();
    } catch (error) {
      setAgiError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const changeMonth = (year: number, month: number) => router.push(`/salaries/run?year=${year}&month=${month}`);
  const previous = data.month === 1 ? { year: data.year - 1, month: 12 } : { year: data.year, month: data.month - 1 };
  const next = data.month === 12 ? { year: data.year + 1, month: 1 } : { year: data.year, month: data.month + 1 };
  const overdue = today > data.dueDate && !(data.declaration?.status === "FILED" && data.declaration.paidAt);

  return (
    <div className="stack">
      {messages.length > 0 ? (
        <div className="stack" role="alert">
          {messages.map((message, index) => (
            <p key={index} className="error">{message}</p>
          ))}
        </div>
      ) : null}
      <Step number={1} title={sv ? "Välj månad" : "Choose the month"} done={entries.length > 0}>
        <div className="row" style={{ alignItems: "center" }}>
          <button type="button" className="button tertiary" onClick={() => changeMonth(previous.year, previous.month)} aria-label={sv ? "Föregående månad" : "Previous month"}>
            ‹
          </button>
          <strong style={{ minWidth: 160, textAlign: "center" }}>
            {monthName} {data.year}
          </strong>
          <button type="button" className="button tertiary" onClick={() => changeMonth(next.year, next.month)} aria-label={sv ? "Nästa månad" : "Next month"}>
            ›
          </button>
        </div>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? `Löner som betalas ut i ${monthName} redovisas i AGI:n för ${monthName}. Lämna den och betala skatten senast ${data.dueDate}.`
            : `Salaries paid in ${monthName} are reported in the AGI for ${monthName}. File it and pay the tax by ${data.dueDate}.`}
        </p>
        {overdue && entries.length > 0 ? (
          <p className="badge warn" style={{ whiteSpace: "normal" }}>
            {sv ? "Sista dagen har passerat. Lämna AGI:n och betala så snart du kan, annars tar Skatteverket ut en förseningsavgift." : "The due date has passed. File the AGI and pay as soon as you can, or Skatteverket charges a late filing fee."}
          </p>
        ) : null}
        {!data.supportedYears.includes(data.year) ? (
          <p className="error">{sv ? `Akunta har inte satserna för ${data.year}.` : `Akunta does not have the rates for ${data.year}.`}</p>
        ) : !data.taxTables ? (
          <p className="note">
            {sv
              ? `Skattetabellerna för ${data.year} hämtas från Skatteverkets öppna data första gången en lön räknas ut.`
              : `The ${data.year} tax tables are fetched from Skatteverket's open data the first time a salary is worked out.`}
          </p>
        ) : null}
      </Step>

      <Step number={2} title={sv ? "Kontrollera varje anställd" : "Review each employee"} done={entries.length > 0 && data.counts.draft === 0}>
        {canWrite ? (
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="stack" style={{ gap: 4 }}>
              {sv ? "Löneutbetalningsdag" : "Pay day"}
              <input type="number" min={1} max={lastDay} value={payDay} onChange={(event) => setPayDay(Number(event.target.value))} style={{ width: 90 }} />
            </label>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => run("drafts", "/api/payroll/run", { action: "create_drafts", year: data.year, month: data.month, payDay })}
            >
              {busy === "drafts" ? "..." : sv ? "Skapa löner för alla aktiva" : "Create salaries for everyone active"}
            </button>
          </div>
        ) : null}
        <p className="note">
          {sv
            ? "Akunta fyller i månadslönen. Fyll i timmar för timanställda, och lägg till övertid, bonus eller förmåner där det behövs."
            : "Akunta fills in the monthly salary. Enter hours for hourly staff, and add overtime, bonus or benefits where needed."}
        </p>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{sv ? "Anställd" : "Employee"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Brutto" : "Gross"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Skatt" : "Tax"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Netto" : "Net"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Avgifter" : "Contributions"}</th>
                <th scope="col">{sv ? "Åtgärder" : "Actions"}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) =>
                row.entries.length === 0 ? (
                  <tr key={row.employee.id}>
                    <td>
                      <Link className="textLink" href={`/salaries/${row.employee.id}`}>{row.employee.fullName}</Link>
                      <div className="note">{row.employee.personalNumber}</div>
                    </td>
                    <td colSpan={5} className="note">
                      {row.employee.missing.length > 0
                        ? `${sv ? "Saknas: " : "Missing: "}${row.employee.missing.map(t).join(", ")}`
                        : sv ? "Ingen lön den här månaden än." : "No salary this month yet."}
                    </td>
                  </tr>
                ) : (
                  row.entries.map((entry) =>
                    editing?.id === entry.id ? (
                      <tr key={entry.id}>
                        <td colSpan={6}>
                          <strong>{row.employee.fullName}</strong>
                          <SalaryItemsForm
                            locale={locale}
                            employeeId={row.employee.id}
                            salaryType={row.employee.salaryType}
                            salaryEntryId={entry.id}
                            value={editing.value}
                            onChange={(value) => setEditing({ ...editing, value })}
                          />
                          <div className="row">
                            <button type="button" disabled={busy !== null} onClick={saveEdit}>
                              {busy === "edit" ? "..." : sv ? "Spara" : "Save"}
                            </button>
                            <button type="button" className="button tertiary" onClick={() => setEditing(null)}>
                              {sv ? "Avbryt" : "Cancel"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr key={entry.id}>
                        <td>
                          <Link className="textLink" href={`/salaries/${row.employee.id}`}>{row.employee.fullName}</Link>
                          <div className="note">
                            {entry.payrollDate}
                            {entry.contributionCategory && entry.contributionCategory !== "FULL" ? ` · ${t(CONTRIBUTION_HELP[entry.contributionCategory])}` : ""}
                          </div>
                          {entry.warnings.map((warning, index) => (
                            <div key={index} className="note" style={{ color: "var(--warn)" }}>{t(warning)}</div>
                          ))}
                        </td>
                        <td style={{ textAlign: "right" }}>{money(entry.taxableGross - entry.benefitsAmount)}</td>
                        <td style={{ textAlign: "right" }}>{money(entry.preliminaryTaxAmount)}</td>
                        <td style={{ textAlign: "right" }}>{money(entry.netSalary)}</td>
                        <td style={{ textAlign: "right" }}>{money(entry.employerContributionAmount)}</td>
                        <td>
                          <SalaryEntryActions
                            locale={locale}
                            entry={entry}
                            canWrite={canWrite}
                            onChanged={() => router.refresh()}
                            onEdit={() => setEditing({ id: entry.id, employeeId: row.employee.id, salaryType: row.employee.salaryType, value: salaryItemsFromEntry(entry) })}
                          />
                        </td>
                      </tr>
                    )
                  )
                )
              )}
              {data.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="note">
                    {sv ? "Du har inga anställda än. " : "You have no employees yet. "}
                    <Link className="textLink" href="/salaries">{sv ? "Lägg till en anställd" : "Add an employee"}</Link>
                  </td>
                </tr>
              ) : null}
            </tbody>
            {entries.length > 0 ? (
              <tfoot>
                <tr>
                  <th scope="row">{sv ? "Totalt" : "Total"}</th>
                  <td style={{ textAlign: "right" }}><strong>{money(data.totals.taxableGross)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{money(data.totals.tax)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{money(data.totals.net)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{money(data.totals.contributions)}</strong></td>
                  <td />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Step>

      <Step number={3} title={sv ? "Godkänn" : "Approve"} done={entries.length > 0 && data.counts.draft === 0}>
        <p className="note">
          {sv
            ? "Ett godkännande låser beloppen. Du kan ångra det så länge lönen inte är bokförd som betald."
            : "Approving locks the amounts. You can undo it as long as the salary is not booked as paid."}
        </p>
        {canWrite ? (
          <button
            type="button"
            style={{ alignSelf: "flex-start" }}
            disabled={busy !== null || data.counts.draft === 0}
            onClick={() => run("approve", "/api/payroll/run", { action: "approve_all", year: data.year, month: data.month })}
          >
            {busy === "approve" ? "..." : sv ? `Godkänn alla utkast (${data.counts.draft})` : `Approve all drafts (${data.counts.draft})`}
          </button>
        ) : null}
      </Step>

      <Step number={4} title={sv ? "Betala ut och bokför" : "Pay and book"} done={allPaid}>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? `Betala nettolönen till varje anställd från din bank, totalt ${money(data.totals.net)}. Markera sedan lönerna som betalda. Akunta bokför då en verifikation per anställd: lönekostnad på 7010 eller 7210, arbetsgivaravgifter på 7510, skatten på 2710, avgifterna på 2731 och utbetalningen från 1930.`
            : `Pay the net salary to each employee from your bank, ${money(data.totals.net)} in total. Then mark the salaries as paid. Akunta books one verification per employee: salary cost on 7010 or 7210, employer contributions on 7510, the tax on 2710, the contributions on 2731 and the payment from 1930.`}
        </p>
        {canWrite ? (
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="stack" style={{ gap: 4 }}>
              {sv ? "Betalningsdag" : "Payment date"}
              <input type="date" min={`${data.year}-${pad(data.month)}-01`} max={`${data.year}-${pad(data.month)}-${pad(lastDay)}`} value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />
            </label>
            <button
              type="button"
              disabled={busy !== null || data.counts.approved === 0}
              onClick={() => run("pay", "/api/payroll/run", { action: "pay_all", year: data.year, month: data.month, paymentDate })}
            >
              {busy === "pay" ? "..." : sv ? `Markera godkända som betalda (${data.counts.approved})` : `Mark approved as paid (${data.counts.approved})`}
            </button>
          </div>
        ) : null}
      </Step>

      <Step number={5} title={sv ? "Lönebesked" : "Payslips"} done={allPaid}>
        <p className="note">{sv ? "Ge varje anställd sitt lönebesked, senast på utbetalningsdagen." : "Give each employee their payslip, at the latest on pay day."}</p>
        <ul className="stack" style={{ gap: 4 }}>
          {data.rows.flatMap((row) =>
            row.entries.map((entry) => (
              <li key={entry.id}>
                <Link className="textLink" href={`/salaries/payslips/${entry.id}`}>{row.employee.fullName}, {entry.payrollDate}</Link>{" "}
                <a className="textLink" href={`/api/payroll/payslips/${entry.id}?format=pdf&lang=${locale}`}>PDF</a>
              </li>
            ))
          )}
          {entries.length === 0 ? <li className="note">{sv ? "Inga löner än." : "No salaries yet."}</li> : null}
        </ul>
      </Step>

      <div id="agi" />
      <Step number={6} title={sv ? "Arbetsgivardeklaration (AGI)" : "Employer declaration (AGI)"} done={data.declaration?.status === "FILED"}>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? `Lämnas i Skatteverkets e-tjänst Arbetsgivardeklaration senast ${data.dueDate}. Ladda upp filen nedan eller skriv in siffrorna för hand. Lämna en AGI även för en månad utan löner om du är registrerad som arbetsgivare.`
            : `Filed in Skatteverket's e-service Arbetsgivardeklaration by ${data.dueDate}. Upload the file below or type the figures in by hand. File an AGI even for a month without salaries if you are registered as an employer.`}
        </p>
        {agiError ? <p className="error">{agiError}</p> : null}
        {agi ? (
          <>
            {agi.payload.unfinishedCount > 0 ? (
              <p className="badge warn" style={{ whiteSpace: "normal" }}>
                {sv ? `Löner som inte är godkända kommer inte med: ${agi.payload.unfinishedCount}.` : `Salaries that are not approved are left out: ${agi.payload.unfinishedCount}.`}
              </p>
            ) : null}
            {agi.payload.problems.map((problem, index) => (
              <p key={index} className="error">{t(problem)}</p>
            ))}
            <h3 style={{ margin: 0 }}>{sv ? "Huvuduppgift" : "Main return (huvuduppgift)"}</h3>
            <div className="tableWrap">
              <table>
                <tbody>
                  <tr><td>201 {sv ? "Arbetsgivare" : "Employer"}</td><td style={{ textAlign: "right" }}>{agi.payload.orgNumber || "-"}</td></tr>
                  {agi.payload.contributionGroups.map((group) => (
                    <tr key={group.key}>
                      <td className="note">{t(group.label)}: {money(group.base)} × {Math.round(group.rate * 10000) / 100} %</td>
                      <td style={{ textAlign: "right" }}>{money(group.fee)}</td>
                    </tr>
                  ))}
                  <tr><td>487 {sv ? "Summa arbetsgivaravgifter" : "Total employer contributions"}</td><td style={{ textAlign: "right" }}><strong>{money(agi.payload.totals.totalContrib)}</strong></td></tr>
                  <tr><td>497 {sv ? "Summa skatteavdrag" : "Total tax withheld"}</td><td style={{ textAlign: "right" }}><strong>{money(agi.payload.totals.totalTax)}</strong></td></tr>
                  <tr><td><strong>{sv ? "Att betala till skattekontot" : "To pay to the tax account"}</strong></td><td style={{ textAlign: "right" }}><strong>{money(agi.payload.totals.toPay)}</strong></td></tr>
                </tbody>
              </table>
            </div>
            <h3 style={{ margin: 0 }}>{sv ? "Individuppgifter" : "Individual returns (individuppgifter)"}</h3>
            <div className="tableWrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">215 {sv ? "Mottagare" : "Recipient"}</th>
                    <th scope="col" style={{ textAlign: "right" }}>011 {sv ? "Kontant lön" : "Cash pay"}</th>
                    <th scope="col" style={{ textAlign: "right" }}>012 {sv ? "Förmåner" : "Benefits"}</th>
                    <th scope="col" style={{ textAlign: "right" }}>001 {sv ? "Skatt" : "Tax"}</th>
                    <th scope="col">050 / 051</th>
                  </tr>
                </thead>
                <tbody>
                  {agi.payload.lines.map((line) => (
                    <tr key={line.personalNumber + line.employeeName}>
                      <td>
                        {line.employeeName}
                        <div className="note">{line.personalNumber}</div>
                      </td>
                      <td style={{ textAlign: "right" }}>{line.cashPay}</td>
                      <td style={{ textAlign: "right" }}>{line.benefits || ""}</td>
                      <td style={{ textAlign: "right" }}>
                        {line.sinkTax ? `274: ${line.sinkTax}` : line.aSinkTax ? `275: ${line.aSinkTax}` : line.taxWithheld}
                      </td>
                      <td>{[line.mileageAllowance ? (sv ? "Bilersättning" : "Mileage") : "", line.travelAllowance ? (sv ? "Traktamente" : "Travel") : ""].filter(Boolean).join(", ")}</td>
                    </tr>
                  ))}
                  {agi.payload.lines.length === 0 ? (
                    <tr><td colSpan={5} className="note">{sv ? "Inga godkända löner den här månaden." : "No approved salaries this month."}</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="note">{sv ? "Belopp i hela kronor, ören tas bort. Skatteverket räknar avgifterna per åldersgrupp och avrundar nedåt." : "Amounts in whole kronor, öre dropped. Skatteverket works out the contributions per age group and rounds down."}</p>

            {canWrite && agi.payload.lines.length > 0 ? (
              <div className="stack">
                <p className="badge warn" style={{ whiteSpace: "normal" }}>
                  {sv
                    ? "Filen följer Skatteverkets schema men är inte validerad av Skatteverket. Kontrollera förhandsgranskningen i e-tjänsten innan du skickar in."
                    : "The file follows Skatteverket's schema but has not been validated by Skatteverket. Check the preview in the e-service before you submit."}
                </p>
                <div className="row">
                  <label className="stack" style={{ gap: 4 }}>
                    {sv ? "Kontaktperson" : "Contact person"}
                    <input value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} />
                  </label>
                  <label className="stack" style={{ gap: 4 }}>
                    {sv ? "Telefon" : "Phone"}
                    <input value={contact.phone} onChange={(event) => setContact({ ...contact, phone: event.target.value })} />
                  </label>
                  <label className="stack" style={{ gap: 4 }}>
                    {sv ? "E-post" : "Email"}
                    <input type="email" value={contact.email} onChange={(event) => setContact({ ...contact, email: event.target.value })} />
                  </label>
                </div>
                <div className="row">
                  <button type="button" className="button secondary" disabled={busy !== null} onClick={downloadXml}>
                    {busy === "xml" ? "..." : sv ? "Ladda ner AGI-fil (XML)" : "Download AGI file (XML)"}
                  </button>
                  {data.declaration && data.declaration.status !== "FILED" ? (
                    <button type="button" disabled={busy !== null} onClick={() => run("filed", `/api/payroll/declarations/${data.declaration!.id}/submit`, {})}>
                      {sv ? "Jag har lämnat AGI:n" : "I have filed the AGI"}
                    </button>
                  ) : null}
                  {data.declaration?.status === "FILED" ? (
                    <>
                      <span className="badge good">{sv ? `Lämnad ${data.declaration.submittedAt?.slice(0, 10) ?? ""}` : `Filed ${data.declaration.submittedAt?.slice(0, 10) ?? ""}`}</span>
                      <button type="button" className="button tertiary" disabled={busy !== null} onClick={() => run("unfiled", `/api/payroll/declarations/${data.declaration!.id}/submit`, {}, "DELETE")}>
                        {sv ? "Ångra" : "Undo"}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        ) : !agiError ? (
          <p className="note">{sv ? "Hämtar..." : "Loading..."}</p>
        ) : null}
      </Step>

      <Step number={7} title={sv ? "Betala skatt och avgifter" : "Pay tax and contributions"} done={Boolean(data.declaration?.paidAt)}>
        <p className="note" style={{ maxWidth: "76ch" }}>
          {sv
            ? `Betala ${agi ? money(agi.payload.totals.toPay) : "beloppet"} till ditt skattekonto (bankgiro 5050-1055, OCR-numret står på skattekontot) senast ${data.dueDate}. Bokför sedan betalningen här: 2710 och 2731 nollställs. Några ören som skiljer mellan bokföring och AGI går till 3740.`
            : `Pay ${agi ? money(agi.payload.totals.toPay) : "the amount"} to your tax account (bankgiro 5050-1055, the OCR number is on the tax account) by ${data.dueDate}. Then book the payment here: 2710 and 2731 are cleared. A few öre of difference between the books and the AGI go to 3740.`}
        </p>
        {data.declaration?.paidAt ? (
          <p className="badge good">
            {sv ? `Betalningen är bokförd ${data.declaration.paidAt.slice(0, 10)}.` : `The payment was booked on ${data.declaration.paidAt.slice(0, 10)}.`}{" "}
            {data.declaration.paymentTransactionId ? (
              <Link className="textLink" href={`/review/transactions/${data.declaration.paymentTransactionId}`}>{sv ? "Verifikation" : "Verification"}</Link>
            ) : null}
          </p>
        ) : canWrite ? (
          <div className="row" style={{ alignItems: "flex-end" }}>
            <label className="stack" style={{ gap: 4 }}>
              {sv ? "Betalningsdag" : "Payment date"}
              <input type="date" value={taxDate} onChange={(event) => setTaxDate(event.target.value)} />
            </label>
            <label className="stack" style={{ gap: 4 }}>
              {sv ? "Betalt från" : "Paid from"}
              <select value={taxAccount} onChange={(event) => setTaxAccount(event.target.value as "1930" | "1630")}>
                <option value="1930">{sv ? "1930 Företagskontot" : "1930 Business account"}</option>
                <option value="1630">{sv ? "1630 Skattekontot (om du bokför det)" : "1630 Tax account (if you book it)"}</option>
              </select>
            </label>
            <button
              type="button"
              disabled={busy !== null || !allPaid || !agi || agi.payload.totals.toPay <= 0}
              onClick={() => run("tax", "/api/payroll/tax-payment", { year: data.year, month: data.month, paymentDate: taxDate, fromAccount: taxAccount })}
            >
              {busy === "tax" ? "..." : sv ? "Bokför betalningen" : "Book the payment"}
            </button>
          </div>
        ) : null}
        {!allPaid && entries.length > 0 ? <p className="note">{sv ? "Alla löner måste vara betalda först." : "All salaries must be paid first."}</p> : null}
      </Step>

    </div>
  );
};
