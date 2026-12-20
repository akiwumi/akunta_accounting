/**
 * Integration tests for payroll: tax table lookup, employer contributions by
 * age, booking, the payment to Skatteverket and the AGI.
 *
 * They run against a real PostgreSQL database built from prisma/migrations
 * (see scripts/test.sh), so the ledger triggers check the bookings too.
 *
 * Tax table rows here are fixtures copied from Skatteverket's open data for
 * 2026 (table 33). One test also reads the live open data and is skipped
 * when there is no network.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { swedishSoleTraderDefaultAccounts } from "@/lib/accounting/chartOfAccounts";
import { prisma } from "@/lib/db";
import { buildAgiXml } from "@/lib/payroll/agi-xml";
import { calculatePayroll, type PayrollInput } from "@/lib/payroll/calculate";
import { buildDeclaration } from "@/lib/payroll/declarations";
import { buildPayslipData, renderPayslipPdf } from "@/lib/payroll/payslips";
import { maskPersonnummer, parsePersonnummer } from "@/lib/payroll/personnummer";
import { bookSalaryPayment, bookTaxPayment, buildSalaryLines, voidSalaryPayment } from "@/lib/payroll/posting";
import { agiDueDate, calculateContributions, contributionCategoryFor, defaultTaxColumn } from "@/lib/payroll/rules";
import { approveSalary, createSalaryDraft } from "@/lib/payroll/service";
import {
  fetchTaxTableRows,
  lookupTableTax,
  parseRowstoreRow,
  storeTaxTableRows,
  type RowstoreRow
} from "@/lib/payroll/tax-tables";

const dbName = new URL(process.env.DATABASE_URL ?? "postgresql://x/none").pathname.slice(1);
if (!dbName.endsWith("_test")) {
  throw new Error(`Refusing to run payroll tests against "${dbName}". Use a database whose name ends in _test.`);
}

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const born = (iso: string) => day(iso);

// Rows as Skatteverket's row store returns them (2026, table 33).
const FIXTURE_ROWS: RowstoreRow[] = [
  { "år": "2026", tabellnr: "33", "antal dgr": "30B", "inkomst fr.o.m.": "1", "inkomst t.o.m.": "2000", "kolumn 1": "0", "kolumn 2": "0", "kolumn 3": "0", "kolumn 4": "0", "kolumn 5": "0", "kolumn 6": "0", "kolumn 7": "" },
  { "år": "2026", tabellnr: "33", "antal dgr": "30B", "inkomst fr.o.m.": "30001", "inkomst t.o.m.": "30200", "kolumn 1": "5928", "kolumn 2": "5796", "kolumn 3": "2692", "kolumn 4": "5928", "kolumn 5": "9175", "kolumn 6": "9175", "kolumn 7": "" },
  { "år": "2026", tabellnr: "33", "antal dgr": "30%", "inkomst fr.o.m.": "80001", "inkomst t.o.m.": "81000", "kolumn 1": "33", "kolumn 2": "33", "kolumn 3": "29", "kolumn 4": "29", "kolumn 5": "39", "kolumn 6": "39", "kolumn 7": "" },
  // A row of another kind is ignored.
  { "år": "2026", tabellnr: "33", "antal dgr": "15B", "inkomst fr.o.m.": "1", "inkomst t.o.m.": "1000", "kolumn 1": "0" }
];

let businessId = "";

const seedAccounts = () =>
  swedishSoleTraderDefaultAccounts.map((a) => ({ code: a.code, name: a.name, type: a.type, vatCode: a.vatCode, isSystem: a.isSystem ?? false }));

const createEmployee = (data: Partial<Parameters<typeof prisma.employee.create>[0]["data"]> & { personalNumber: string; firstName: string }) =>
  prisma.employee.create({
    data: {
      businessId,
      lastName: "Testsson",
      salaryType: "MONTHLY",
      taxMode: "TABLE",
      taxTable: "33",
      workplaceAddress: "Storgatan 1",
      workplaceCity: "Uppsala",
      bankClearingNumber: "8327",
      bankAccountNumber: "9417901234",
      ...data
    } as Parameters<typeof prisma.employee.create>[0]["data"]
  });

const lookup = (params: { year: number; tableNumber: number; column: number; income: number }) => lookupTableTax(params);

const baseInput = (overrides: Partial<PayrollInput> = {}): PayrollInput => ({
  periodYear: 2026,
  periodMonth: 11,
  birthDate: born("1982-02-25"),
  salaryType: "MONTHLY",
  monthlySalary: 30100,
  hours: null,
  hourlyRate: null,
  holidayPayRate: 0,
  pensionRate: 0,
  tax: { mode: "TABLE", table: 33, column: null, adjustmentRate: null, adjustmentAmount: null },
  ...overrides
});

const lineShape = (lines: Array<{ debit: unknown; credit: unknown; account: { code: string } }>) =>
  lines
    .map((line) => (Number(line.debit) > 0 ? `${line.account.code} D ${Number(line.debit).toFixed(2)}` : `${line.account.code} C ${Number(line.credit).toFixed(2)}`))
    .sort()
    .join(" | ");

before(async () => {
  const business = await prisma.business.create({
    data: {
      name: "Payroll Test",
      fiscalYearStart: day("2026-01-01"),
      locale: "sv",
      personnummer: "19800101-0001",
      invoiceSenderAddress: "Storgatan 1\n753 20 Uppsala",
      accounts: { create: seedAccounts() }
    }
  });
  businessId = business.id;
  const parsed = FIXTURE_ROWS.map(parseRowstoreRow).filter((row) => row !== null);
  await storeTaxTableRows(2026, parsed, { source: "test fixture" });
});

after(async () => {
  await prisma.$disconnect();
});

// ─── Personnummer ────────────────────────────────────────────────────────────

test("personnummer: check digit, century, samordningsnummer and masking", () => {
  assert.equal(parsePersonnummer("19820225-2386")?.twelveDigits, "198202252386");
  assert.equal(parsePersonnummer("820225-2386", day("2026-01-01"))?.twelveDigits, "198202252386");
  assert.equal(parsePersonnummer("071127-2385", day("2026-01-01"))?.twelveDigits, "200711272385");
  assert.equal(parsePersonnummer("360311-9045", day("2026-01-01"))?.twelveDigits, "193603119045");
  assert.equal(parsePersonnummer("19820225-2387"), null, "wrong check digit");
  assert.equal(parsePersonnummer("19821325-2386"), null, "no month 13");
  const coordination = parsePersonnummer("19820285-2383");
  assert.ok(coordination, "a samordningsnummer is accepted");
  assert.equal(coordination.isCoordinationNumber, true);
  assert.equal(coordination.birthDate.toISOString().slice(0, 10), "1982-02-25");
  assert.equal(maskPersonnummer("19820225-2386"), "19820225-****");
});

// ─── Tax tables ──────────────────────────────────────────────────────────────

test("tax table lookup: amount rows, percent rows and missing tables", async () => {
  const row = await lookupTableTax({ year: 2026, tableNumber: 33, column: 1, income: 30100.75 });
  assert.equal(row.kind, "B");
  assert.equal(row.income, 30100, "öre are dropped before the lookup");
  assert.equal(row.tax, 5928);
  assert.equal((await lookupTableTax({ year: 2026, tableNumber: 33, column: 3, income: 30200 })).tax, 2692);

  const percent = await lookupTableTax({ year: 2026, tableNumber: 33, column: 1, income: 80500 });
  assert.equal(percent.kind, "P");
  assert.equal(percent.value, 33);
  assert.equal(percent.tax, Math.floor(80500 * 0.33));

  assert.equal((await lookupTableTax({ year: 2026, tableNumber: 33, column: 1, income: 0 })).tax, 0);
  await assert.rejects(lookupTableTax({ year: 2026, tableNumber: 99, column: 1, income: 30000 }), /does not exist/);
  await assert.rejects(lookupTableTax({ year: 2026, tableNumber: 33, column: 1, income: 50000 }), /no row/);
});

test("tax table import reads Skatteverket's open data (skipped without network)", async (t) => {
  let rows;
  try {
    rows = await fetchTaxTableRows(2026, { tableNumber: 33 });
  } catch {
    t.skip("Skatteverket's open data could not be reached");
    return;
  }
  assert.ok(rows.length > 400, `expected a full table, got ${rows.length} rows`);
  const row = rows.find((candidate) => candidate.kind === "B" && candidate.incomeFrom === 30001);
  assert.ok(row, "the 30 001 kr row exists");
  assert.equal(row.columns[0], 5928);
  assert.ok(rows.some((candidate) => candidate.kind === "P" && candidate.incomeTo === null), "the top row has no upper limit");
});

test("tax column comes from the birth year", () => {
  assert.equal(defaultTaxColumn(born("1960-01-01"), 2026), 1);
  assert.equal(defaultTaxColumn(born("1959-12-31"), 2026), 3, "had turned 66 when 2026 began");
  assert.equal(defaultTaxColumn(born("1936-03-11"), 2026), 3);
  assert.equal(defaultTaxColumn(null, 2026), 1);
});

test("each tax mode withholds what Skatteverket's rules say", async () => {
  const table = await calculatePayroll(baseInput(), lookup);
  assert.equal(table.taxAmount, 5928);
  assert.equal(table.taxColumn, 1);
  assert.equal(table.netPay, 30100 - 5928);

  const older = await calculatePayroll(baseInput({ birthDate: born("1959-05-01") }), lookup);
  assert.equal(older.taxColumn, 3);
  assert.equal(older.taxAmount, 2692);

  const withBonus = await calculatePayroll(baseInput({ bonusAmount: 10000 }), lookup);
  // Annual income 30 100 × 12 = 361 200 kr: engångsbelopp 26 % (SKVFS 2025:21).
  assert.equal(withBonus.oneOffTaxAmount, 2600);
  assert.equal(withBonus.taxAmount, 5928 + 2600);

  const percent = await calculatePayroll(baseInput({ tax: { mode: "ADJUSTED_PERCENT", table: null, column: null, adjustmentRate: 0.25, adjustmentAmount: null } }), lookup);
  assert.equal(percent.taxAmount, Math.floor(30100 * 0.25));

  const fixed = await calculatePayroll(baseInput({ tax: { mode: "ADJUSTED_AMOUNT", table: null, column: null, adjustmentRate: null, adjustmentAmount: 4000 } }), lookup);
  assert.equal(fixed.taxAmount, 4000);

  const sink = await calculatePayroll(baseInput({ tax: { mode: "SINK", table: null, column: null, adjustmentRate: null, adjustmentAmount: null } }), lookup);
  assert.equal(sink.taxAmount, Math.floor(30100 * 0.225));

  const aSink = await calculatePayroll(baseInput({ tax: { mode: "A_SINK", table: null, column: null, adjustmentRate: null, adjustmentAmount: null } }), lookup);
  assert.equal(aSink.taxAmount, Math.floor(30100 * 0.15));

  const noCard = await calculatePayroll(baseInput({ tax: { mode: "NO_TAX_CARD", table: null, column: null, adjustmentRate: null, adjustmentAmount: null } }), lookup);
  assert.equal(noCard.taxAmount, Math.floor(30100 * 0.3));
});

test("hourly pay with 12 % holiday pay, benefits and allowances", async () => {
  const result = await calculatePayroll(
    baseInput({
      salaryType: "HOURLY",
      monthlySalary: null,
      hours: 160,
      hourlyRate: 160,
      overtimeAmount: 700,
      holidayPayRate: 0.12,
      benefitsAmount: 500,
      taxFreeMileageAmount: 250,
      tax: { mode: "ADJUSTED_PERCENT", table: null, column: null, adjustmentRate: 0.3, adjustmentAmount: null }
    }),
    lookup
  );
  assert.equal(result.baseSalary, 25600);
  assert.equal(result.holidayPayAmount, 3156, "12 % of 25 600 + 700");
  assert.equal(result.cashTaxable, 25600 + 700 + 3156);
  assert.equal(result.taxableGross, result.cashTaxable + 500, "benefits are taxed");
  assert.equal(result.taxAmount, Math.floor(result.taxableGross * 0.3));
  assert.equal(result.netPay, Math.round((result.cashTaxable - result.taxAmount + 250) * 100) / 100, "tax-free mileage is paid on top");
  assert.equal(result.contributionAmount, Math.round(result.taxableGross * 0.3142 * 100) / 100, "no contributions on tax-free mileage");
});

// ─── Employer contributions ──────────────────────────────────────────────────

test("employer contribution rates by age (2026)", () => {
  assert.equal(contributionCategoryFor(born("1982-02-25"), 2026, 11), "FULL");
  assert.equal(contributionCategoryFor(born("1959-01-01"), 2026, 11), "FULL", "66 when 2026 began");
  assert.equal(contributionCategoryFor(born("1958-12-31"), 2026, 11), "PENSIONER", "67 when 2026 began");
  assert.equal(contributionCategoryFor(born("1938-01-01"), 2026, 11), "PENSIONER");
  assert.equal(contributionCategoryFor(born("1937-12-31"), 2026, 11), "NONE");
  assert.equal(contributionCategoryFor(born("2007-11-27"), 2026, 3), "FULL", "the youth reduction starts in April 2026");
  assert.equal(contributionCategoryFor(born("2007-11-27"), 2026, 4), "YOUTH");
  assert.equal(contributionCategoryFor(born("2003-01-01"), 2026, 6), "YOUTH");
  assert.equal(contributionCategoryFor(born("2002-12-31"), 2026, 6), "FULL");
  assert.equal(contributionCategoryFor(born("2008-01-01"), 2026, 6), "FULL");

  assert.equal(calculateContributions({ base: 30000, birthDate: born("1982-02-25"), periodYear: 2026, periodMonth: 11 }).amount, 9426);
  assert.equal(calculateContributions({ base: 30000, birthDate: born("1950-01-01"), periodYear: 2026, periodMonth: 11 }).amount, 3063);
  assert.equal(calculateContributions({ base: 30000, birthDate: born("1930-01-01"), periodYear: 2026, periodMonth: 11 }).amount, 0);

  const youth = calculateContributions({ base: 28300, birthDate: born("2007-11-27"), periodYear: 2026, periodMonth: 4 });
  assert.equal(youth.reducedBase, 25000);
  assert.equal(youth.normalBase, 3300);
  assert.equal(youth.amount, Math.round((25000 * 0.2081 + 3300 * 0.3142) * 100) / 100);

  const second = calculateContributions({ base: 10000, birthDate: born("2007-11-27"), periodYear: 2026, periodMonth: 4, youthBaseUsed: 20000 });
  assert.equal(second.reducedBase, 5000, "the 25 000 kr ceiling is per person and month");
});

// ─── Due dates ───────────────────────────────────────────────────────────────

test("AGI due dates match Skatteverket's 2026 table", () => {
  const expected: Array<[number, number, string]> = [
    [2025, 12, "2026-01-19"],
    [2026, 1, "2026-02-12"],
    [2026, 2, "2026-03-12"],
    [2026, 3, "2026-04-13"],
    [2026, 4, "2026-05-12"],
    [2026, 5, "2026-06-12"],
    [2026, 6, "2026-07-13"],
    [2026, 7, "2026-08-17"],
    [2026, 8, "2026-09-14"],
    [2026, 9, "2026-10-12"],
    [2026, 10, "2026-11-12"],
    [2026, 11, "2026-12-14"],
    [2026, 12, "2027-01-18"]
  ];
  for (const [year, month, due] of expected) {
    assert.equal(agiDueDate(year, month).toISOString().slice(0, 10), due, `${year}-${month}`);
  }
});

// ─── Booking ─────────────────────────────────────────────────────────────────

test("salary lines always balance", () => {
  const lines = buildSalaryLines({
    salaryType: "HOURLY",
    baseSalary: 25600,
    overtimeAmount: 700,
    bonusAmount: 0,
    holidayPayAmount: 3156,
    taxableMileageAmount: 0,
    taxableTravelAmount: 120,
    taxFreeMileageAmount: 250,
    taxFreeTravelAmount: 0,
    taxAmount: 8873,
    contributionAmount: 9292.67,
    pensionAmount: 500,
    netPay: 29576 - 8873 + 250
  });
  const debit = lines.reduce((sum, line) => sum + Math.round(line.debit * 100), 0);
  const credit = lines.reduce((sum, line) => sum + Math.round(line.credit * 100), 0);
  assert.equal(debit, credit);
  assert.ok(lines.some((line) => line.code === "7210"), "hourly pay on 7210");
  assert.ok(lines.some((line) => line.code === "7285"), "holiday pay for hourly staff on 7285");
});

test("approve, book and pay a salary, then pay Skatteverket", async () => {
  const employee = await createEmployee({ firstName: "Anna", personalNumber: "19820225-2386", monthlySalary: 30100 });
  const { entry } = await createSalaryDraft({
    businessId,
    employeeId: employee.id,
    items: { payrollDate: "2026-11-25", monthlySalary: 30100, benefitsAmount: 0 }
  });
  assert.equal(entry.status, "DRAFT");
  assert.equal(Number(entry.preliminaryTaxAmount), 5928);
  assert.equal(Number(entry.employerContributionAmount), 9457.42);
  assert.equal(entry.periodMonth, 11);

  await assert.rejects(prisma.$transaction((tx) => bookSalaryPayment(tx, { businessId, salaryEntryId: entry.id })), /Approve/);
  await approveSalary({ businessId, salaryEntryId: entry.id });
  const { transactionId } = await prisma.$transaction((tx) => bookSalaryPayment(tx, { businessId, salaryEntryId: entry.id }));

  const transaction = await prisma.transaction.findUniqueOrThrow({
    where: { id: transactionId },
    include: { lines: { include: { account: { select: { code: true, name: true } } } } }
  });
  assert.equal(transaction.source, "SALARY");
  assert.equal(
    lineShape(transaction.lines),
    "1930 C 24172.00 | 2710 C 5928.00 | 2731 C 9457.42 | 7010 D 30100.00 | 7510 D 9457.42"
  );
  const account7510 = transaction.lines.find((line) => line.account.code === "7510")!.account;
  assert.match(account7510.name, /^Arbetsgivaravgifter/, "the seeded 7510 name is aligned with BAS");
  const paid = await prisma.salaryEntry.findUniqueOrThrow({ where: { id: entry.id } });
  assert.equal(paid.status, "PAID");

  // Payslip.
  const payslip = await buildPayslipData(entry.id, businessId, "sv");
  assert.equal(payslip.netSalary, 24172);
  assert.equal(payslip.personalNumber, "19820225-2386");
  assert.match(payslip.bankAccount, /\*\*\*\*1234$/);
  const pdf = renderPayslipPdf(payslip, "sv");
  assert.equal(pdf.subarray(0, 8).toString("latin1"), "%PDF-1.4");

  // AGI and payment.
  const declaration = await buildDeclaration(businessId, 2026, 11);
  assert.equal(declaration.lines.length, 1);
  assert.equal(declaration.totals.totalTax, 5928);
  assert.equal(declaration.totals.totalContrib, 9457, "487 is rounded down to whole kronor");
  assert.equal(declaration.dueDate, "2026-12-14");
  await prisma.employerDeclaration.create({ data: { businessId, periodYear: 2026, periodMonth: 11, status: "DRAFT" } });
  const payment = await prisma.$transaction((tx) =>
    bookTaxPayment(tx, {
      businessId,
      periodYear: 2026,
      periodMonth: 11,
      paymentDate: day("2026-12-10"),
      fromAccount: "1930",
      bookedTax: declaration.totals.bookedTax,
      bookedContributions: declaration.totals.bookedContrib,
      amountToPay: declaration.totals.toPay
    })
  );
  const paymentLines = await prisma.journalLine.findMany({ where: { transactionId: payment.id }, include: { account: { select: { code: true } } } });
  assert.equal(lineShape(paymentLines), "1930 C 15385.00 | 2710 D 5928.00 | 2731 D 9457.42 | 3740 C 0.42");

  // Liabilities are cleared.
  for (const code of ["2710", "2731"]) {
    const sum = await prisma.journalLine.aggregate({ where: { account: { businessId, code } }, _sum: { debit: true, credit: true } });
    assert.equal(Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0), 0, `${code} is settled`);
  }
  await assert.rejects(
    prisma.$transaction((tx) => voidSalaryPayment(tx, { businessId, salaryEntryId: entry.id, reason: "Wrong amount" })),
    /already been booked as paid/
  );
});

test("a booked salary is corrected by a reversal, never changed", async () => {
  const employee = await createEmployee({ firstName: "Bo", personalNumber: "19820225-2386", monthlySalary: 30100 });
  const { entry } = await createSalaryDraft({ businessId, employeeId: employee.id, items: { payrollDate: "2026-10-25", monthlySalary: 30100 } });
  await approveSalary({ businessId, salaryEntryId: entry.id });
  const { transactionId } = await prisma.$transaction((tx) => bookSalaryPayment(tx, { businessId, salaryEntryId: entry.id }));
  await assert.rejects(prisma.journalLine.updateMany({ where: { transactionId }, data: { debit: 1 } }), /LEDGER_IMMUTABLE/);

  const { reversal } = await prisma.$transaction((tx) => voidSalaryPayment(tx, { businessId, salaryEntryId: entry.id, reason: "Wrong month" }));
  assert.equal(reversal.reversesTransactionId, transactionId);
  const back = await prisma.salaryEntry.findUniqueOrThrow({ where: { id: entry.id } });
  assert.equal(back.status, "DRAFT");
  assert.equal(back.transactionId, null);
  const original = await prisma.transaction.findUniqueOrThrow({ where: { id: transactionId } });
  assert.ok(original.voidedAt, "the original is kept and marked cancelled");
});

// ─── AGI ─────────────────────────────────────────────────────────────────────

test("AGI totals match Skatteverket's example file 15 (different ages, April 2026)", async () => {
  // Exempelfil_15_Olika_aldrar_v1.1.18.1.xml: HU 487 = 18881, 497 = 28140.
  // IU 1 has a car benefit (013 2500 and fuel 018 1200, counted as 1200 / 1.2):
  // here the same 3 500 kr of benefits.
  const people = [
    { firstName: "Alder1", personalNumber: "19820225-2386", cash: 28500, benefits: 3500, tax: 9300 },
    { firstName: "Alder2", personalNumber: "19440609-8824", cash: 25350, benefits: 0, tax: 7590 },
    { firstName: "Alder3", personalNumber: "19360311-9045", cash: 16700, benefits: 0, tax: 3250 },
    { firstName: "Alder5", personalNumber: "20071127-2385", cash: 25800, benefits: 2500, tax: 8000 }
  ];
  for (const person of people) {
    const employee = await createEmployee({
      firstName: person.firstName,
      personalNumber: person.personalNumber,
      taxMode: "ADJUSTED_AMOUNT",
      taxAdjustmentAmount: person.tax,
      monthlySalary: person.cash
    });
    const { entry } = await createSalaryDraft({
      businessId,
      employeeId: employee.id,
      items: { payrollDate: "2026-04-25", monthlySalary: person.cash, benefitsAmount: person.benefits }
    });
    await approveSalary({ businessId, salaryEntryId: entry.id });
  }
  const declaration = await buildDeclaration(businessId, 2026, 4);
  assert.equal(declaration.lines.length, 4);
  assert.equal(declaration.totals.totalTax, 28140, "497");
  assert.equal(declaration.totals.totalContrib, 18881, "487");
  assert.deepEqual(
    declaration.lines.map((line) => line.contributionCategory).sort(),
    ["FULL", "NONE", "PENSIONER", "YOUTH"]
  );
  assert.equal(declaration.dueDate, "2026-05-12");

  const xml = buildAgiXml(declaration, { name: "Ägare Testsson", phone: "070-1234567", email: "agare@example.se" }, new Date("2026-05-02T10:00:00Z"));
  assert.match(xml, /<agd:SummaArbAvgSlf faltkod="487">18881<\/agd:SummaArbAvgSlf>/);
  assert.match(xml, /<agd:SummaSkatteavdr faltkod="497">28140<\/agd:SummaSkatteavdr>/);
  assert.match(xml, /<agd:BetalningsmottagarId faltkod="215">200711272385<\/agd:BetalningsmottagarId>/);
  assert.match(xml, /<agd:KontantErsattningUlagAG faltkod="011">28500<\/agd:KontantErsattningUlagAG>/);
  assert.match(xml, /<agd:SkatteplOvrigaFormanerUlagAG faltkod="012">3500<\/agd:SkatteplOvrigaFormanerUlagAG>/);
  assert.match(xml, /<agd:AgRegistreradId faltkod="201">198001010001<\/agd:AgRegistreradId>/);
  assert.match(xml, /<agd:ArbetsplatsensOrt faltkod="246">Uppsala<\/agd:ArbetsplatsensOrt>/);
  assert.match(xml, /Inte validerad av Skatteverket/);
  assert.equal((xml.match(/<agd:IU>/g) ?? []).length, 4);
});

test("a draft is left out of the AGI and two payments to one person become one IU", async () => {
  const employee = await createEmployee({ firstName: "Cecilia", personalNumber: "20071127-2385", taxMode: "ADJUSTED_PERCENT", taxAdjustmentRate: 0.2 });
  const first = await createSalaryDraft({ businessId, employeeId: employee.id, items: { payrollDate: "2026-06-10", monthlySalary: 20000 } });
  const second = await createSalaryDraft({ businessId, employeeId: employee.id, items: { payrollDate: "2026-06-25", monthlySalary: 10000 } });
  assert.equal(Number(second.entry.employerContributionAmount), Math.round((5000 * 0.2081 + 5000 * 0.3142) * 100) / 100, "the ceiling counts the first payment");
  await createSalaryDraft({ businessId, employeeId: employee.id, items: { payrollDate: "2026-06-28", monthlySalary: 999 } });
  await approveSalary({ businessId, salaryEntryId: first.entry.id });
  await approveSalary({ businessId, salaryEntryId: second.entry.id });

  const declaration = await buildDeclaration(businessId, 2026, 6);
  const lines = declaration.lines.filter((line) => line.employeeId === employee.id);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].cashPay, 30000);
  assert.equal(declaration.unfinishedCount, 1);
  assert.equal(declaration.totals.totalContrib, Math.floor(25000 * 0.2081) + Math.floor(5000 * 0.3142));
});
