/**
 * Payslip (lönebesked / lönespecifikation) for one salary entry, as data for
 * the payslip screen and as a PDF.
 *
 * What a Swedish payslip normally shows: employer and employee, the pay
 * period and payment day, every pay item with quantity and rate, the tax and
 * how it was worked out (table and column or the rule used), the net amount
 * and where it is paid, and the totals so far this year. The employer
 * contributions are shown for information. They are not deducted from pay.
 *
 * The PDF uses the same small PDF writer as invoices (lib/invoices/pdf-core.ts).
 */

import { prisma } from "@/lib/db";
import { asNumber, round2 } from "@/lib/accounting/math";
import { PAGE_HEIGHT, PAGE_WIDTH, PdfDocument, type Rgb, wrapText } from "@/lib/invoices/pdf-core";
import { formatPersonnummer, maskAccountNumber } from "@/lib/payroll/personnummer";
import { notesOf } from "@/lib/payroll/service";

type Locale = "sv" | "en";

export type PayslipItem = { label: string; quantity: string | null; rate: string | null; amount: number };

export type PayslipData = {
  payslipId: string;
  salaryEntryId: string;
  status: string;
  employeeName: string;
  employeeNumber: string | null;
  /** Readable full number: the payslip is the employee's own document. */
  personalNumber: string;
  employeeAddress: string[];
  employerName: string;
  employerOrgNumber: string | null;
  employerAddress: string[];
  periodFrom: string;
  periodTo: string;
  paymentDate: string;
  earnings: PayslipItem[];
  taxFree: PayslipItem[];
  benefits: PayslipItem[];
  grossSalary: number;
  bonusAmount: number;
  overtimeAmount: number;
  benefitsAmount: number;
  taxableGross: number;
  taxLabel: string;
  preliminaryTaxRate: number;
  taxWithheld: number;
  netSalary: number;
  bankAccount: string;
  employerContribRate: number;
  employerContrib: number;
  pensionRate: number;
  pensionAmount: number;
  totalEmployerCost: number;
  yearToDate: { taxableGross: number; taxWithheld: number; netSalary: number };
  explanation: string[];
  warnings: string[];
};

const money = (value: number, locale: Locale) =>
  new Intl.NumberFormat(locale === "sv" ? "sv-SE" : "en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

const taxLabelFor = (entry: { taxMode: string | null; taxTable: string | null; taxColumn: number | null }, locale: Locale) => {
  const sv = locale === "sv";
  switch (entry.taxMode) {
    case "TABLE":
      return sv ? `Preliminär skatt, tabell ${entry.taxTable} kolumn ${entry.taxColumn}` : `Preliminary tax, table ${entry.taxTable} column ${entry.taxColumn}`;
    case "ADJUSTED_PERCENT":
    case "ADJUSTED_AMOUNT":
      return sv ? "Preliminär skatt enligt jämkningsbeslut" : "Preliminary tax by adjustment decision";
    case "SINK":
      return sv ? "Särskild inkomstskatt (SINK)" : "Special income tax (SINK)";
    case "A_SINK":
      return sv ? "Särskild inkomstskatt (A-SINK)" : "Special income tax (A-SINK)";
    case "NO_TAX_CARD":
      return sv ? "Preliminär skatt 30 % (skattetabell saknas)" : "Preliminary tax 30 % (no tax table given)";
    default:
      return sv ? "Preliminär skatt" : "Preliminary tax";
  }
};

export const buildPayslipData = async (salaryEntryId: string, businessId: string, locale: Locale = "sv"): Promise<PayslipData> => {
  const sv = locale === "sv";
  const entry = await prisma.salaryEntry.findFirst({
    where: { id: salaryEntryId, businessId },
    include: { employee: true }
  });
  if (!entry) throw new Error(`Salary entry ${salaryEntryId} not found.`);
  const business = await prisma.business.findUnique({ where: { id: businessId } });
  if (!business) throw new Error("Business not found.");

  const n = (value: unknown) => asNumber(value);
  const hourly = entry.employee.salaryType === "HOURLY";
  const earnings: PayslipItem[] = [];
  if (hourly) {
    earnings.push({
      label: sv ? "Timlön" : "Hourly pay",
      quantity: entry.hours !== null ? `${n(entry.hours)} ${sv ? "tim" : "h"}` : null,
      rate: entry.hourlyRate !== null ? money(n(entry.hourlyRate), locale) : null,
      amount: n(entry.grossSalary)
    });
  } else {
    earnings.push({ label: sv ? "Månadslön" : "Monthly salary", quantity: null, rate: null, amount: n(entry.grossSalary) });
  }
  const push = (list: PayslipItem[], label: string, amount: number) => {
    if (amount > 0) list.push({ label, quantity: null, rate: null, amount });
  };
  push(earnings, sv ? "Övertid" : "Overtime", n(entry.overtimeAmount));
  push(earnings, sv ? "Bonus (engångsbelopp)" : "Bonus (one-off payment)", n(entry.bonusAmount));
  if (n(entry.holidayPayAmount) > 0) {
    earnings.push({
      label: sv ? "Semesterersättning" : "Holiday pay",
      quantity: null,
      rate: `${Math.round(n(entry.employee.holidayPayRate) * 10000) / 100} %`,
      amount: n(entry.holidayPayAmount)
    });
  }
  push(earnings, sv ? "Bilersättning, skattepliktig" : "Mileage allowance, taxable", n(entry.taxableMileageAmount));
  push(earnings, sv ? "Traktamente, skattepliktigt" : "Travel allowance, taxable", n(entry.taxableTravelAmount));
  const taxFree: PayslipItem[] = [];
  push(taxFree, sv ? "Bilersättning, skattefri" : "Mileage allowance, tax-free", n(entry.taxFreeMileageAmount));
  push(taxFree, sv ? "Traktamente, skattefritt" : "Travel allowance, tax-free", n(entry.taxFreeTravelAmount));
  const benefits: PayslipItem[] = [];
  push(benefits, sv ? "Skattepliktiga förmåner (förmånsvärde)" : "Taxable benefits (benefit value)", n(entry.benefitsAmount));

  const year = entry.periodYear ?? entry.payrollDate.getUTCFullYear();
  const ytdEntries = await prisma.salaryEntry.findMany({
    where: {
      employeeId: entry.employeeId,
      periodYear: year,
      status: { in: ["APPROVED", "PAID"] },
      payrollDate: { lte: entry.payrollDate }
    },
    select: { id: true, taxableGross: true, preliminaryTaxAmount: true, netSalary: true }
  });
  const ytdList = ytdEntries.some((row) => row.id === entry.id) ? ytdEntries : [...ytdEntries, entry];
  const ytd = ytdList.reduce(
    (sum, row) => ({
      taxableGross: round2(sum.taxableGross + n(row.taxableGross)),
      taxWithheld: round2(sum.taxWithheld + n(row.preliminaryTaxAmount)),
      netSalary: round2(sum.netSalary + n(row.netSalary))
    }),
    { taxableGross: 0, taxWithheld: 0, netSalary: 0 }
  );

  const notes = notesOf(entry.calculationJson);
  const employee = entry.employee;
  const bank = employee.bankAccountNumber
    ? `${employee.bankClearingNumber ? `${employee.bankClearingNumber}-` : ""}${maskAccountNumber(employee.bankAccountNumber)}`
    : employee.iban
      ? maskAccountNumber(employee.iban)
      : "-";

  return {
    payslipId: entry.id,
    salaryEntryId: entry.id,
    status: entry.status,
    employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
    employeeNumber: employee.employeeNumber,
    personalNumber: formatPersonnummer(employee.personalNumber),
    employeeAddress: [employee.addressLine1, employee.addressLine2, [employee.postalCode, employee.city].filter(Boolean).join(" ")]
      .map((part) => (part ?? "").trim())
      .filter(Boolean),
    employerName: business.invoiceSenderName?.trim() || business.name,
    employerOrgNumber: business.invoiceSenderOrgNumber,
    employerAddress: (business.invoiceSenderAddress ?? "").split("\n").map((part) => part.trim()).filter(Boolean),
    periodFrom: (entry.periodFrom ?? entry.payrollDate).toISOString().slice(0, 10),
    periodTo: (entry.periodTo ?? entry.payrollDate).toISOString().slice(0, 10),
    paymentDate: (entry.paidAt ?? entry.payrollDate).toISOString().slice(0, 10),
    earnings,
    taxFree,
    benefits,
    grossSalary: n(entry.grossSalary),
    bonusAmount: n(entry.bonusAmount),
    overtimeAmount: n(entry.overtimeAmount),
    benefitsAmount: n(entry.benefitsAmount),
    taxableGross: n(entry.taxableGross),
    taxLabel: taxLabelFor(entry, locale),
    preliminaryTaxRate: n(entry.preliminaryTaxRate),
    taxWithheld: n(entry.preliminaryTaxAmount),
    netSalary: n(entry.netSalary),
    bankAccount: bank,
    employerContribRate: n(entry.employerContributionRate),
    employerContrib: n(entry.employerContributionAmount),
    pensionRate: n(entry.pensionRate),
    pensionAmount: n(entry.pensionAmount),
    totalEmployerCost: round2(n(entry.taxableGross) - n(entry.benefitsAmount) + n(entry.taxFreeMileageAmount) + n(entry.taxFreeTravelAmount) + n(entry.employerContributionAmount) + n(entry.pensionAmount)),
    yearToDate: ytd,
    explanation: notes.explanation.map((line) => (sv ? line.sv : line.en)),
    warnings: notes.warnings.map((line) => (sv ? line.sv : line.en))
  };
};

/** Saves (or refreshes) the Payslip row that records that a payslip exists. */
export const recordPayslip = async (salaryEntryId: string, businessId: string) => {
  const entry = await prisma.salaryEntry.findFirst({ where: { id: salaryEntryId, businessId } });
  if (!entry) throw new Error(`Salary entry ${salaryEntryId} not found.`);
  const data = {
    periodFrom: entry.periodFrom ?? entry.payrollDate,
    periodTo: entry.periodTo ?? entry.payrollDate,
    paymentDate: entry.paidAt ?? entry.payrollDate,
    grossSalary: entry.grossSalary,
    taxableGross: entry.taxableGross,
    taxWithheld: entry.preliminaryTaxAmount,
    employerContrib: entry.employerContributionAmount,
    pensionAmount: entry.pensionAmount,
    netSalary: entry.netSalary,
    generatedAt: new Date()
  };
  return prisma.payslip.upsert({
    where: { salaryEntryId },
    create: { businessId, salaryEntryId, employeeId: entry.employeeId, ...data },
    update: data
  });
};

// ─── PDF ─────────────────────────────────────────────────────────────────────

const MARGIN = 48;
const RIGHT = PAGE_WIDTH - MARGIN;
const INK: Rgb = [0.1, 0.11, 0.12];
const MUTED: Rgb = [0.42, 0.45, 0.48];
const ACCENT: Rgb = [0.05, 0.36, 0.42];
const TINT: Rgb = [0.95, 0.96, 0.96];

export const renderPayslipPdf = (data: PayslipData, locale: Locale = "sv"): Buffer => {
  const sv = locale === "sv";
  const doc = new PdfDocument();
  const m = (value: number) => money(value, locale);
  let y = MARGIN;

  doc.text(data.employerName, MARGIN, y + 12, { size: 14, bold: true, color: ACCENT });
  doc.text(sv ? "LÖNEBESKED" : "PAYSLIP", RIGHT, y + 14, { size: 18, bold: true, align: "right", color: ACCENT });
  y += 30;
  for (const line of [...data.employerAddress, data.employerOrgNumber ? `${sv ? "Org.nr" : "Reg. no."} ${data.employerOrgNumber}` : ""]) {
    if (!line) continue;
    doc.text(line, MARGIN, y, { size: 9, color: MUTED });
    y += 12;
  }
  if (data.status !== "PAID") {
    doc.text(sv ? "PRELIMINÄRT, INTE UTBETALT ÄNNU" : "PRELIMINARY, NOT PAID YET", RIGHT, MARGIN + 34, { size: 8.5, bold: true, align: "right", color: [0.7, 0.3, 0.1] });
  }

  y = Math.max(y, MARGIN + 70) + 10;
  const top = y;
  doc.text(sv ? "ANSTÄLLD" : "EMPLOYEE", MARGIN, y, { size: 7.5, bold: true, color: MUTED });
  y += 14;
  doc.text(data.employeeName, MARGIN, y, { size: 11, bold: true });
  y += 13;
  for (const line of [`${sv ? "Personnummer" : "Personal identity number"} ${data.personalNumber}`, ...(data.employeeNumber ? [`${sv ? "Anställningsnr" : "Employee no."} ${data.employeeNumber}`] : []), ...data.employeeAddress]) {
    doc.text(line, MARGIN, y, { size: 9 });
    y += 12;
  }
  const meta = [
    { label: sv ? "Löneperiod" : "Pay period", value: `${data.periodFrom} ${sv ? "till" : "to"} ${data.periodTo}` },
    { label: sv ? "Utbetalningsdag" : "Payment date", value: data.paymentDate },
    { label: sv ? "Till konto" : "Paid to account", value: data.bankAccount }
  ];
  let metaY = top + 14;
  for (const row of meta) {
    doc.text(row.label, 330, metaY, { size: 9, color: MUTED });
    doc.text(row.value, RIGHT, metaY, { size: 9.5, bold: true, align: "right" });
    metaY += 15;
  }
  y = Math.max(y, metaY) + 18;

  const cols = { quantity: 360, rate: 450, amount: RIGHT };
  const header = () => {
    doc.rect(MARGIN, y - 12, RIGHT - MARGIN, 20, TINT);
    doc.text(sv ? "Lönearter" : "Pay items", MARGIN + 8, y + 1, { size: 8, bold: true, color: MUTED });
    doc.text(sv ? "Antal" : "Qty", cols.quantity, y + 1, { size: 8, bold: true, align: "right", color: MUTED });
    doc.text(sv ? "À-pris" : "Rate", cols.rate, y + 1, { size: 8, bold: true, align: "right", color: MUTED });
    doc.text(sv ? "Belopp" : "Amount", cols.amount - 8, y + 1, { size: 8, bold: true, align: "right", color: MUTED });
    y += 24;
  };
  const row = (item: { label: string; quantity?: string | null; rate?: string | null; amount: number }, options: { bold?: boolean; negative?: boolean } = {}) => {
    doc.text(item.label, MARGIN + 8, y, { size: 9.5, bold: options.bold });
    if (item.quantity) doc.text(item.quantity, cols.quantity, y, { size: 9.5, align: "right" });
    if (item.rate) doc.text(item.rate, cols.rate, y, { size: 9.5, align: "right" });
    doc.text(`${options.negative ? "−" : ""}${m(item.amount)}`, cols.amount - 8, y, { size: 9.5, bold: options.bold, align: "right" });
    y += 16;
  };

  header();
  data.earnings.forEach((item) => row(item));
  y += 4;
  row({ label: sv ? "Bruttolön" : "Gross pay", amount: round2(data.taxableGross - data.benefitsAmount) }, { bold: true });
  if (data.benefits.length) {
    y += 6;
    data.benefits.forEach((item) => row(item));
    doc.text(sv ? "Förmåner betalas inte ut men beskattas." : "Benefits are not paid out but are taxed.", MARGIN + 8, y, { size: 8, color: MUTED });
    y += 14;
  }
  y += 6;
  row({ label: data.taxLabel, amount: data.taxWithheld }, { negative: true });
  data.taxFree.forEach((item) => row(item));
  y += 8;
  doc.rect(MARGIN, y - 14, RIGHT - MARGIN, 26, TINT);
  doc.text(sv ? "Att utbetala" : "Net pay", MARGIN + 8, y + 2, { size: 12, bold: true, color: ACCENT });
  doc.text(`${m(data.netSalary)} kr`, cols.amount - 8, y + 2, { size: 12, bold: true, align: "right" });
  y += 36;

  doc.text(sv ? "HITTILLS I ÅR" : "YEAR TO DATE", MARGIN, y, { size: 7.5, bold: true, color: MUTED });
  doc.text(sv ? "ARBETSGIVARENS KOSTNADER (INFORMATION)" : "EMPLOYER COSTS (INFORMATION)", 330, y, { size: 7.5, bold: true, color: MUTED });
  y += 15;
  const left = [
    [sv ? "Skattepliktig lön" : "Taxable pay", m(data.yearToDate.taxableGross)],
    [sv ? "Avdragen skatt" : "Tax withheld", m(data.yearToDate.taxWithheld)],
    [sv ? "Utbetalt netto" : "Net paid", m(data.yearToDate.netSalary)]
  ];
  const right = [
    [sv ? "Arbetsgivaravgifter" : "Employer contributions", m(data.employerContrib)],
    ...(data.pensionAmount > 0 ? [[sv ? "Tjänstepension" : "Occupational pension", m(data.pensionAmount)]] : []),
    [sv ? "Total kostnad" : "Total cost", m(data.totalEmployerCost)]
  ];
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    if (left[index]) {
      doc.text(left[index][0], MARGIN, y, { size: 9, color: MUTED });
      doc.text(left[index][1], 280, y, { size: 9.5, align: "right" });
    }
    if (right[index]) {
      doc.text(right[index][0], 330, y, { size: 9, color: MUTED });
      doc.text(right[index][1], RIGHT, y, { size: 9.5, align: "right" });
    }
    y += 14;
  }

  y += 14;
  const notes = [...data.explanation, ...data.warnings];
  if (notes.length) {
    doc.text(sv ? "SÅ RÄKNADES LÖNEN" : "HOW THIS PAY WAS WORKED OUT", MARGIN, y, { size: 7.5, bold: true, color: MUTED });
    y += 13;
    for (const note of notes) {
      for (const line of wrapText(note, RIGHT - MARGIN, 8.5)) {
        if (y > PAGE_HEIGHT - 60) {
          doc.addPage();
          y = MARGIN;
        }
        doc.text(line, MARGIN, y, { size: 8.5, color: MUTED });
        y += 11;
      }
      y += 2;
    }
  }

  doc.text(
    sv ? "Spara lönebeskedet. Du kan behöva det för din deklaration eller ett lån." : "Keep this payslip. You may need it for your tax return or a loan.",
    MARGIN,
    PAGE_HEIGHT - 36,
    { size: 8, color: MUTED }
  );
  return doc.build();
};
