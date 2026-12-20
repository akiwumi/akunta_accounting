export const dynamic = "force-dynamic";

import Link from "next/link";

import { EmployeePayrollDetail } from "@/components/salaries/EmployeePayrollDetail";
import { asNumber } from "@/lib/accounting/math";
import { getBusinessAccess } from "@/lib/data/business";
import { PAYROLL_PRISMA_NOT_READY, isPayrollPrismaReady, prisma } from "@/lib/db";
import { getRequestLocale } from "@/lib/i18n/locale";
import { employeeReadiness } from "@/lib/payroll/employees";
import { serializeEmployee, serializeEntry } from "@/lib/payroll/http";
import { parsePersonnummer } from "@/lib/payroll/personnummer";
import { contributionCategoryFor, SUPPORTED_PAYROLL_YEARS } from "@/lib/payroll/rules";
import { swedishToday } from "@/lib/tax/vat-periods";

type Props = { params: Promise<{ id: string }> };

export default async function SalaryEmployeePage(props: Props) {
  const { id } = await props.params;
  const locale = await getRequestLocale();
  const sv = locale === "sv";
  const back = (
    <Link className="textLink" href="/salaries">
      {sv ? "Tillbaka till löner" : "Back to payroll"}
    </Link>
  );

  if (!isPayrollPrismaReady()) {
    return (
      <section className="page">
        <p className="error">{PAYROLL_PRISMA_NOT_READY}</p>
        {back}
      </section>
    );
  }

  const access = await getBusinessAccess();
  const employee = await prisma.employee.findFirst({
    where: { id, businessId: access.businessId },
    include: {
      salaryEntries: { orderBy: [{ payrollDate: "desc" }, { createdAt: "desc" }] },
      expenses: { orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }] }
    }
  });
  if (!employee) {
    return (
      <section className="page">
        <p className="error">{sv ? "Den anställda finns inte." : "Employee not found."}</p>
        {back}
      </section>
    );
  }

  const today = swedishToday();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const birthDate = parsePersonnummer(employee.personalNumber)?.birthDate ?? null;
  const category = SUPPORTED_PAYROLL_YEARS.includes(year) ? contributionCategoryFor(birthDate, year, month) : "FULL";
  // The profile shows the personnummer masked. The edit form asks for the full value on demand.
  const serialized = serializeEmployee(employee);

  return (
    <EmployeePayrollDetail
      locale={locale}
      today={today}
      employee={{ ...serialized, contributionCategory: category, missing: employeeReadiness(employee) }}
      entries={employee.salaryEntries.map(serializeEntry)}
      expenses={employee.expenses.map((expense) => ({
        id: expense.id,
        expenseDate: expense.expenseDate.toISOString().slice(0, 10),
        category: expense.category,
        description: expense.description,
        grossAmount: asNumber(expense.grossAmount),
        vatAmount: asNumber(expense.vatAmount),
        currency: expense.currency,
        status: expense.status
      }))}
    />
  );
}
