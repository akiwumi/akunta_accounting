export const dynamic = "force-dynamic";

import Link from "next/link";

import { getBusinessAccess } from "@/lib/data/business";
import { formatMoney } from "@/lib/data/format";
import { prisma } from "@/lib/db";
import { getRequestLocale } from "@/lib/i18n/locale";
import { buildPayslipData } from "@/lib/payroll/payslips";

type Props = { params: Promise<{ id: string }> };

/** The payslip (lönebesked) for one salary, as the employee will see it, with a PDF download. */
export default async function PayslipPage(props: Props) {
  const { id } = await props.params;
  const locale = await getRequestLocale();
  const sv = locale === "sv";
  const money = (value: number) => formatMoney(value, "SEK", sv ? "sv-SE" : "en-GB");
  const access = await getBusinessAccess();

  const entry = await prisma.salaryEntry.findFirst({ where: { id, businessId: access.businessId }, select: { employeeId: true } });
  if (!entry) {
    return (
      <section className="page">
        <p className="error">{sv ? "Lönen finns inte." : "Salary not found."}</p>
        <Link className="textLink" href="/salaries">{sv ? "Tillbaka till löner" : "Back to payroll"}</Link>
      </section>
    );
  }
  const data = await buildPayslipData(id, access.businessId, locale);
  const rows = (items: typeof data.earnings) =>
    items.map((item, index) => (
      <tr key={`${item.label}-${index}`}>
        <td>{item.label}</td>
        <td style={{ textAlign: "right" }}>{item.quantity ?? ""}</td>
        <td style={{ textAlign: "right" }}>{item.rate ?? ""}</td>
        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{money(item.amount)}</td>
      </tr>
    ));

  return (
    <section className="page">
      <div className="row">
        <Link className="textLink" href={`/salaries/${entry.employeeId}`}>
          {sv ? "Tillbaka till den anställda" : "Back to the employee"}
        </Link>
      </div>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
        <h1 className="title">{sv ? "Lönebesked" : "Payslip"}</h1>
        <div className="row">
          <a className="button" href={`/api/payroll/payslips/${id}?format=pdf&lang=${locale}`}>
            {sv ? "Ladda ner PDF" : "Download PDF"}
          </a>
          <a className="button secondary" href={`/api/payroll/payslips/${id}?format=pdf&lang=${sv ? "en" : "sv"}`}>
            {sv ? "PDF på engelska" : "PDF in Swedish"}
          </a>
        </div>
      </div>
      {data.status !== "PAID" ? (
        <p className="badge warn" style={{ whiteSpace: "normal" }}>
          {sv ? "Lönen är inte utbetald än. Lönebeskedet är preliminärt." : "The salary is not paid yet. The payslip is preliminary."}
        </p>
      ) : null}

      <article className="card stack" style={{ padding: 24 }}>
        <div className="grid">
          <div className="stack" style={{ gap: 2 }}>
            <p className="label">{sv ? "Arbetsgivare" : "Employer"}</p>
            <strong>{data.employerName}</strong>
            {data.employerAddress.map((line) => (
              <span key={line} className="note">{line}</span>
            ))}
          </div>
          <div className="stack" style={{ gap: 2 }}>
            <p className="label">{sv ? "Anställd" : "Employee"}</p>
            <strong>{data.employeeName}</strong>
            <span className="note">{data.personalNumber}</span>
          </div>
          <div className="stack" style={{ gap: 2 }}>
            <p className="label">{sv ? "Löneperiod" : "Pay period"}</p>
            <span>{data.periodFrom} {sv ? "till" : "to"} {data.periodTo}</span>
            <p className="label">{sv ? "Utbetalningsdag" : "Payment date"}</p>
            <span>{data.paymentDate}</span>
          </div>
        </div>

        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{sv ? "Lönearter" : "Pay items"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Antal" : "Qty"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "À-pris" : "Rate"}</th>
                <th scope="col" style={{ textAlign: "right" }}>{sv ? "Belopp" : "Amount"}</th>
              </tr>
            </thead>
            <tbody>
              {rows(data.earnings)}
              <tr>
                <td><strong>{sv ? "Bruttolön" : "Gross pay"}</strong></td>
                <td />
                <td />
                <td style={{ textAlign: "right" }}><strong>{money(data.taxableGross - data.benefitsAmount)}</strong></td>
              </tr>
              {rows(data.benefits)}
              <tr>
                <td>{data.taxLabel}</td>
                <td />
                <td />
                <td style={{ textAlign: "right" }}>−{money(data.taxWithheld)}</td>
              </tr>
              {rows(data.taxFree)}
              <tr>
                <td><strong>{sv ? "Att utbetala" : "Net pay"}</strong></td>
                <td />
                <td className="note" style={{ textAlign: "right" }}>{data.bankAccount}</td>
                <td style={{ textAlign: "right" }}><strong>{money(data.netSalary)}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="grid">
          <div>
            <p className="label">{sv ? "Skattepliktig lön i år" : "Taxable pay this year"}</p>
            <p className="kpi">{money(data.yearToDate.taxableGross)}</p>
          </div>
          <div>
            <p className="label">{sv ? "Avdragen skatt i år" : "Tax withheld this year"}</p>
            <p className="kpi">{money(data.yearToDate.taxWithheld)}</p>
          </div>
          <div>
            <p className="label">{sv ? "Arbetsgivaravgifter (betalas av arbetsgivaren)" : "Employer contributions (paid by the employer)"}</p>
            <p className="kpi">{money(data.employerContrib)}</p>
          </div>
        </div>

        {data.explanation.length || data.warnings.length ? (
          <details>
            <summary>{sv ? "Så räknades lönen" : "How this pay was worked out"}</summary>
            <ul className="note">
              {[...data.explanation, ...data.warnings].map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          </details>
        ) : null}
      </article>
    </section>
  );
}
