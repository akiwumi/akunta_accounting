export const dynamic = "force-dynamic";

import Link from "next/link";

import { SectionExportBar } from "@/components/layout/SectionExportBar";
import { SalariesManager, type EmployeeRow } from "@/components/salaries/SalariesManager";
import { asNumber, round2 } from "@/lib/accounting/math";
import { getBusinessAccess } from "@/lib/data/business";
import { formatMoney } from "@/lib/data/format";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { getRequestLocale } from "@/lib/i18n/locale";
import { employeeReadiness } from "@/lib/payroll/employees";
import { NOT_HANDLED } from "@/lib/payroll/explain";
import { maskPersonnummer } from "@/lib/payroll/personnummer";
import { agiDueDate } from "@/lib/payroll/rules";
import { swedishToday } from "@/lib/tax/vat-periods";

const MONTHS_SV = ["januari", "februari", "mars", "april", "maj", "juni", "juli", "augusti", "september", "oktober", "november", "december"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export default async function SalariesPage() {
  const locale = await getRequestLocale();
  const sv = locale === "sv";
  const money = (value: number) => formatMoney(value, "SEK", sv ? "sv-SE" : "en-GB");
  const monthName = (month: number) => (sv ? MONTHS_SV : MONTHS_EN)[month - 1];

  if (!isPayrollPrismaReady()) {
    return (
      <section className="page">
        <h1 className="title">{sv ? "Löner" : "Payroll"}</h1>
        <article className="card">
          <p className="error">{PAYROLL_PRISMA_NOT_READY}</p>
        </article>
      </section>
    );
  }

  const access = await getBusinessAccess();
  const today = swedishToday();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));

  const [employees, monthEntries, previousDeclaration, declarations] = await Promise.all([
    prisma.employee.findMany({
      where: { businessId: access.businessId },
      include: { salaryEntries: { where: { periodYear: year, status: "PAID" }, select: { netSalary: true } } },
      orderBy: [{ status: "asc" }, { lastName: "asc" }, { firstName: "asc" }]
    }),
    prisma.salaryEntry.findMany({
      where: { businessId: access.businessId, periodYear: year, periodMonth: month },
      select: { status: true }
    }),
    prisma.employerDeclaration.findUnique({
      where: {
        businessId_periodYear_periodMonth: {
          businessId: access.businessId,
          periodYear: month === 1 ? year - 1 : year,
          periodMonth: month === 1 ? 12 : month - 1
        }
      }
    }),
    prisma.employerDeclaration.findMany({
      where: { businessId: access.businessId },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
      take: 6
    })
  ]);

  const rows: EmployeeRow[] = employees.map((employee) => ({
    id: employee.id,
    fullName: `${employee.firstName} ${employee.lastName}`.trim(),
    employeeNumber: employee.employeeNumber,
    personalNumber: maskPersonnummer(employee.personalNumber),
    salaryType: employee.salaryType,
    monthlySalary: employee.monthlySalary === null ? null : asNumber(employee.monthlySalary),
    hourlyRate: employee.hourlyRate === null ? null : asNumber(employee.hourlyRate),
    taxMode: employee.taxMode,
    taxTable: employee.taxTable,
    status: employee.status,
    missing: employeeReadiness(employee),
    paidThisYear: round2(employee.salaryEntries.reduce((sum, entry) => sum + asNumber(entry.netSalary), 0))
  }));

  const previousYear = month === 1 ? year - 1 : year;
  const previousMonth = month === 1 ? 12 : month - 1;
  const previousDue = agiDueDate(previousYear, previousMonth).toISOString().slice(0, 10);
  const previousHadPayroll = previousDeclaration !== null || (await prisma.salaryEntry.count({
    where: { businessId: access.businessId, periodYear: previousYear, periodMonth: previousMonth, status: { in: ["APPROVED", "PAID"] } }
  })) > 0;
  const paidThisMonth = monthEntries.filter((entry) => entry.status === "PAID").length;

  return (
    <section className="page">
      <h1 className="title">{sv ? "Löner" : "Payroll"}</h1>
      <p className="subtitle">
        {sv
          ? "Betala lön till dina anställda. Akunta räknar skatt med Skatteverkets tabeller, arbetsgivaravgifter efter ålder, bokför, gör lönebesked och arbetsgivardeklarationen (AGI). Som enskild näringsidkare kan du inte ta ut lön själv. Det du tar ut är eget uttag."
          : "Pay your employees. Akunta works out tax with Skatteverket's tables and employer contributions by age, books it, makes payslips and the employer declaration (AGI). As a sole trader you cannot pay yourself a salary. What you take out is an owner withdrawal."}
      </p>
      <SectionExportBar locale={locale} section="salaries" />

      <article className="card stack" id="salary-management" style={{ padding: 24 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div className="stack" style={{ gap: 4 }}>
            <h2 style={{ margin: 0 }}>{sv ? `Lön för ${monthName(month)} ${year}` : `Payroll for ${monthName(month)} ${year}`}</h2>
            <p className="note">
              {monthEntries.length === 0
                ? sv ? "Ingen lön är påbörjad den här månaden." : "No payroll started this month."
                : sv ? `${paidThisMonth} av ${monthEntries.length} löner är utbetalda.` : `${paidThisMonth} of ${monthEntries.length} salaries are paid.`}
            </p>
          </div>
          <Link className="button" href={`/salaries/run?year=${year}&month=${month}`}>
            {sv ? "Kör lönen" : "Run payroll"}
          </Link>
        </div>
        {previousHadPayroll ? (
          <p className={previousDeclaration?.status === "FILED" && previousDeclaration.paidAt ? "note" : "badge warn"} style={{ whiteSpace: "normal" }}>
            {previousDeclaration?.status === "FILED" && previousDeclaration.paidAt
              ? sv ? `AGI:n för ${monthName(previousMonth)} är lämnad och betald.` : `The AGI for ${monthName(previousMonth)} is filed and paid.`
              : sv
                ? `Lämna AGI:n för ${monthName(previousMonth)} och betala skatten senast ${previousDue}.`
                : `File the AGI for ${monthName(previousMonth)} and pay the tax by ${previousDue}.`}{" "}
            <Link className="textLink" href={`/salaries/run?year=${previousYear}&month=${previousMonth}#agi`}>
              {sv ? "Öppna" : "Open"}
            </Link>
          </p>
        ) : null}
      </article>

      <article className="card" id="salary-overview" style={{ padding: 24 }}>
        <SalariesManager locale={locale} initialEmployees={rows} />
      </article>

      {declarations.length > 0 ? (
        <article className="card stack" style={{ padding: 24 }}>
          <h2 style={{ margin: 0 }}>{sv ? "Arbetsgivardeklarationer" : "Employer declarations"}</h2>
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{sv ? "Månad" : "Month"}</th>
                  <th scope="col" style={{ textAlign: "right" }}>{sv ? "Skatt" : "Tax"}</th>
                  <th scope="col" style={{ textAlign: "right" }}>{sv ? "Avgifter" : "Contributions"}</th>
                  <th scope="col">{sv ? "Sista dag" : "Due"}</th>
                  <th scope="col">{sv ? "Status" : "Status"}</th>
                </tr>
              </thead>
              <tbody>
                {declarations.map((declaration) => (
                  <tr key={declaration.id}>
                    <td>
                      <Link className="textLink" href={`/salaries/run?year=${declaration.periodYear}&month=${declaration.periodMonth}#agi`}>
                        {monthName(declaration.periodMonth)} {declaration.periodYear}
                      </Link>
                    </td>
                    <td style={{ textAlign: "right" }}>{money(asNumber(declaration.totalTax))}</td>
                    <td style={{ textAlign: "right" }}>{money(asNumber(declaration.totalContrib))}</td>
                    <td>{agiDueDate(declaration.periodYear, declaration.periodMonth).toISOString().slice(0, 10)}</td>
                    <td>
                      <span className={declaration.status === "FILED" ? "badge good" : "badge"}>
                        {declaration.status === "FILED" ? (sv ? "Lämnad" : "Filed") : sv ? "Utkast" : "Draft"}
                      </span>{" "}
                      {declaration.paidAt ? <span className="badge good">{sv ? "Betald" : "Paid"}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      ) : null}

      <article className="card stack" style={{ padding: 24 }}>
        <h2 style={{ margin: 0 }}>{sv ? "Första gången du anställer" : "Employing for the first time"}</h2>
        <ol className="stack" style={{ gap: 6, maxWidth: "76ch" }}>
          <li>{sv ? "Registrera dig som arbetsgivare hos Skatteverket (blankett SKV 4620 eller verksamt.se) innan den första lönen betalas ut." : "Register as an employer with Skatteverket (form SKV 4620 or verksamt.se) before the first salary is paid."}</li>
          <li>{sv ? "Be den anställda om personnummer, bankkonto och skattetabell. Har hen ett jämknings- eller SINK-beslut, be om en kopia." : "Ask the employee for their personnummer, bank account and tax table. If they have an adjustment or SINK decision, ask for a copy."}</li>
          <li>{sv ? "Kör lönen varje månad: kontrollera, godkänn, betala ut och bokför." : "Run payroll every month: check, approve, pay and book."}</li>
          <li>{sv ? "Lämna AGI:n och betala skatt och avgifter till skattekontot senast den 12 månaden efter (den 17 i januari och augusti)." : "File the AGI and pay the tax and contributions to the tax account by the 12th of the following month (the 17th in January and August)."}</li>
        </ol>
        <details>
          <summary>{sv ? "Det här räknar Akunta inte ut än" : "What Akunta does not calculate yet"}</summary>
          <ul className="note">
            {NOT_HANDLED.map((item, index) => (
              <li key={index}>{sv ? item.sv : item.en}</li>
            ))}
          </ul>
        </details>
      </article>
    </section>
  );
}
