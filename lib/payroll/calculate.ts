/**
 * One salary payment, worked out in full: pay items, preliminary tax,
 * employer contributions, holiday pay and the net amount to pay out.
 *
 * Everything is in kronor with öre. The tax is in whole kronor because
 * Skatteverket's tables are. The tax lookup is passed in, so the arithmetic
 * can be tested without a database.
 *
 * What goes where (AGI field codes from "Bilaga Fältlista 1.1.18.1"):
 *  - Cash pay subject to employer contributions, field 011
 *    (KontantErsattningUlagAG): salary, overtime, bonus, holiday pay and the
 *    taxable part of mileage and travel allowances.
 *  - Taxable benefits, field 012 (SkatteplOvrigaFormanerUlagAG). Not paid in
 *    cash, but taxed and subject to contributions.
 *  - Tax-free mileage allowance (bilersättning up to 25 kr per mil) and
 *    tax-free travel allowance (traktamente within Skatteverket's limits) are
 *    only ticked, fields 050 and 051. They are paid out but not taxed.
 *  - Withheld tax: field 001, or 274 for SINK and 275 for A-SINK.
 *
 * Tax on a bonus. A bonus is an engångsbelopp: Skatteverket wants it taxed
 * with the engångsbelopp table (percent by expected annual income), not by
 * adding it to the month's pay (SFL 11 kap. 6 §, SKVFS 2025:21). Akunta has
 * that table for column 1. For other columns it withholds 30 % and says so.
 */

import {
  type ContributionCategory,
  type SalaryType,
  type TaxMode,
  calculateContributions,
  defaultTaxColumn,
  oneOffRateFor,
  rulesFor
} from "@/lib/payroll/rules";
import { type TaxTableHit } from "@/lib/payroll/tax-tables";

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const nonNegative = (value: number | null | undefined) => (value !== null && value !== undefined && Number.isFinite(value) && value > 0 ? round2(value) : 0);

export type PayrollTaxSettings = {
  mode: TaxMode;
  /** Table number, e.g. 33. Needed for TABLE. */
  table: number | null;
  /** Column 1-6, or null to choose from the birth date. */
  column: number | null;
  /** Jämkning with a fixed rate (0-1). */
  adjustmentRate: number | null;
  /** Jämkning with a fixed amount per month. */
  adjustmentAmount: number | null;
};

export type PayrollInput = {
  periodYear: number;
  periodMonth: number;
  birthDate: Date | null;
  salaryType: SalaryType;
  /** Monthly salary for the period, or null for hourly staff. */
  monthlySalary: number | null;
  hours: number | null;
  hourlyRate: number | null;
  overtimeAmount?: number;
  bonusAmount?: number;
  benefitsAmount?: number;
  taxableMileageAmount?: number;
  taxableTravelAmount?: number;
  taxFreeMileageAmount?: number;
  taxFreeTravelAmount?: number;
  /** 0.12 to pay semesterersättning with each salary, or 0. */
  holidayPayRate: number;
  pensionRate: number;
  tax: PayrollTaxSettings;
  /** Youth-rate base already used this month by other payments to the same person. */
  youthBaseUsed?: number;
};

export type TaxLookup = (params: { year: number; tableNumber: number; column: number; income: number }) => Promise<TaxTableHit>;

export type ExplanationLine = { sv: string; en: string };

export type PayrollResult = {
  baseSalary: number;
  hours: number | null;
  hourlyRate: number | null;
  overtimeAmount: number;
  bonusAmount: number;
  holidayPayAmount: number;
  benefitsAmount: number;
  taxableMileageAmount: number;
  taxableTravelAmount: number;
  taxFreeMileageAmount: number;
  taxFreeTravelAmount: number;
  /** Cash pay that is taxed and subject to contributions (AGI 011). */
  cashTaxable: number;
  /** cashTaxable plus benefits: what the tax and contributions are worked out on. */
  taxableGross: number;
  /** Tax to withhold, whole kronor. */
  taxAmount: number;
  /** Of taxAmount, the part on the bonus. */
  oneOffTaxAmount: number;
  taxMode: TaxMode;
  taxTable: number | null;
  taxColumn: number | null;
  /** Tax divided by taxable gross, for display. */
  effectiveTaxRate: number;
  contributionCategory: ContributionCategory;
  contributionBase: number;
  contributionAmount: number;
  contributionRate: number;
  youthBaseUsedHere: number;
  pensionAmount: number;
  pensionRate: number;
  /** Paid to the employee's bank account. */
  netPay: number;
  /** Salary, tax-free allowances, contributions and pension. */
  employerCost: number;
  explanation: ExplanationLine[];
  warnings: ExplanationLine[];
};

const kr = (value: number) => `${value.toLocaleString("sv-SE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} kr`;
const pct = (rate: number) => `${(Math.round(rate * 10000) / 100).toLocaleString("sv-SE")} %`;

export class PayrollInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollInputError";
  }
}

export const calculatePayroll = async (input: PayrollInput, lookup: TaxLookup): Promise<PayrollResult> => {
  const rules = rulesFor(input.periodYear);
  const explanation: ExplanationLine[] = [];
  const warnings: ExplanationLine[] = [];

  if (rules.provisional) {
    warnings.push({
      sv: `Satserna för ${input.periodYear} är inte bekräftade av Skatteverket ännu. Kontrollera dem innan du betalar ut.`,
      en: `The ${input.periodYear} rates are not yet confirmed by Skatteverket. Check them before you pay.`
    });
  }

  // ── Pay items ──
  let baseSalary: number;
  let hours: number | null = null;
  let hourlyRate: number | null = null;
  if (input.salaryType === "HOURLY") {
    hours = nonNegative(input.hours);
    hourlyRate = nonNegative(input.hourlyRate);
    baseSalary = round2(hours * hourlyRate);
    explanation.push({
      sv: `Timlön: ${hours} timmar × ${kr(hourlyRate)} = ${kr(baseSalary)}.`,
      en: `Hourly pay: ${hours} hours × ${kr(hourlyRate)} = ${kr(baseSalary)}.`
    });
  } else {
    baseSalary = nonNegative(input.monthlySalary);
    explanation.push({ sv: `Månadslön: ${kr(baseSalary)}.`, en: `Monthly salary: ${kr(baseSalary)}.` });
  }

  const overtimeAmount = nonNegative(input.overtimeAmount);
  const bonusAmount = nonNegative(input.bonusAmount);
  const benefitsAmount = nonNegative(input.benefitsAmount);
  const taxableMileageAmount = nonNegative(input.taxableMileageAmount);
  const taxableTravelAmount = nonNegative(input.taxableTravelAmount);
  const taxFreeMileageAmount = nonNegative(input.taxFreeMileageAmount);
  const taxFreeTravelAmount = nonNegative(input.taxFreeTravelAmount);

  const holidayPayRate = Math.max(0, Math.min(1, input.holidayPayRate || 0));
  const holidayPayAmount = round2((baseSalary + overtimeAmount) * holidayPayRate);
  if (holidayPayAmount > 0) {
    explanation.push({
      sv: `Semesterersättning ${pct(holidayPayRate)} på lön och övertid: ${kr(holidayPayAmount)}. Den betalas ut med lönen i stället för betald semester.`,
      en: `Holiday pay ${pct(holidayPayRate)} on pay and overtime: ${kr(holidayPayAmount)}. It is paid with the salary instead of paid leave.`
    });
  }

  const regularCash = round2(baseSalary + overtimeAmount + holidayPayAmount + taxableMileageAmount + taxableTravelAmount);
  const cashTaxable = round2(regularCash + bonusAmount);
  const taxableGross = round2(cashTaxable + benefitsAmount);
  if (benefitsAmount > 0) {
    explanation.push({
      sv: `Förmåner ${kr(benefitsAmount)} betalas inte ut men beskattas och ger arbetsgivaravgifter.`,
      en: `Benefits of ${kr(benefitsAmount)} are not paid out but are taxed and carry employer contributions.`
    });
  }

  // ── Preliminary tax ──
  let taxAmount = 0;
  let oneOffTaxAmount = 0;
  let taxTable: number | null = null;
  let taxColumn: number | null = null;
  const mode = input.tax.mode;

  if (mode === "TABLE") {
    if (!input.tax.table) {
      throw new PayrollInputError("Choose the employee's tax table (29 to 42). It is on their tax decision from Skatteverket.");
    }
    taxTable = input.tax.table;
    taxColumn = input.tax.column ?? defaultTaxColumn(input.birthDate, input.periodYear);
    const regularTaxable = round2(regularCash + benefitsAmount);
    const hit = await lookup({ year: input.periodYear, tableNumber: taxTable, column: taxColumn, income: regularTaxable });
    taxAmount = hit.tax;
    explanation.push(
      hit.kind === "P"
        ? {
            sv: `Skattetabell ${taxTable}, kolumn ${taxColumn}: för ${kr(hit.income)} är skatten ${hit.value} % av hela beloppet, ${kr(hit.tax)}.`,
            en: `Tax table ${taxTable}, column ${taxColumn}: for ${kr(hit.income)} the tax is ${hit.value} % of the whole amount, ${kr(hit.tax)}.`
          }
        : {
            sv: `Skattetabell ${taxTable}, kolumn ${taxColumn}: för ${kr(hit.income)} (raden ${hit.incomeFrom} till ${hit.incomeTo ?? "uppåt"} kr) är skatten ${kr(hit.tax)}.`,
            en: `Tax table ${taxTable}, column ${taxColumn}: for ${kr(hit.income)} (the row ${hit.incomeFrom} to ${hit.incomeTo ?? "and above"} kr) the tax is ${kr(hit.tax)}.`
          }
    );
    if (input.tax.column === null) {
      explanation.push(
        taxColumn === 3
          ? {
              sv: `Kolumn 3 eftersom personen hade fyllt 66 år när året började.`,
              en: `Column 3 because the person had turned 66 when the year began.`
            }
          : {
              sv: `Kolumn 1 är den vanliga kolumnen för lön till den som inte hade fyllt 66 år när året började.`,
              en: `Column 1 is the usual column for pay to someone who had not turned 66 when the year began.`
            }
      );
    }
    if (bonusAmount > 0) {
      const expectedAnnual = regularTaxable * 12;
      const rate = oneOffRateFor(input.periodYear, taxColumn, expectedAnnual);
      if (rate === null) {
        oneOffTaxAmount = Math.floor(bonusAmount * rules.noTaxCardRate);
        warnings.push({
          sv: `Akunta har inte engångsskattetabellen för kolumn ${taxColumn}. Bonusen beskattas med 30 %. Kontrollera procentsatsen i Skatteverkets tabell för engångsbelopp.`,
          en: `Akunta does not have the one-off payment table for column ${taxColumn}. The bonus is taxed at 30 %. Check the rate in Skatteverket's table for one-off payments.`
        });
      } else {
        oneOffTaxAmount = Math.floor(bonusAmount * rate);
        explanation.push({
          sv: `Bonusen är ett engångsbelopp. Med en årsinkomst på omkring ${kr(Math.floor(expectedAnnual))} är skatten ${pct(rate)}: ${kr(oneOffTaxAmount)}.`,
          en: `The bonus is a one-off payment. With an annual income of about ${kr(Math.floor(expectedAnnual))} the tax is ${pct(rate)}: ${kr(oneOffTaxAmount)}.`
        });
      }
      taxAmount += oneOffTaxAmount;
    }
  } else if (mode === "ADJUSTED_PERCENT") {
    const rate = input.tax.adjustmentRate;
    if (rate === null || rate < 0 || rate > 1) throw new PayrollInputError("Enter the tax rate from the jämkning decision.");
    taxAmount = Math.floor(taxableGross * rate);
    explanation.push({
      sv: `Jämkning: Skatteverket har beslutat att skatten ska vara ${pct(rate)}. ${pct(rate)} av ${kr(taxableGross)} = ${kr(taxAmount)}.`,
      en: `Adjustment (jämkning): Skatteverket has decided the tax is ${pct(rate)}. ${pct(rate)} of ${kr(taxableGross)} = ${kr(taxAmount)}.`
    });
  } else if (mode === "ADJUSTED_AMOUNT") {
    const amount = input.tax.adjustmentAmount;
    if (amount === null || amount < 0) throw new PayrollInputError("Enter the monthly tax amount from the jämkning decision.");
    taxAmount = Math.floor(amount);
    explanation.push({
      sv: `Jämkning: Skatteverket har beslutat att ${kr(taxAmount)} ska dras i skatt varje månad.`,
      en: `Adjustment (jämkning): Skatteverket has decided that ${kr(taxAmount)} is withheld each month.`
    });
  } else if (mode === "SINK" || mode === "A_SINK") {
    const rate = mode === "SINK" ? rules.sinkRate : rules.aSinkRate;
    taxAmount = Math.floor(taxableGross * rate);
    explanation.push(
      mode === "SINK"
        ? {
            sv: `SINK: personen bor utomlands och har ett SINK-beslut. Skatten är ${pct(rate)} av ${kr(taxableGross)} = ${kr(taxAmount)}. Inga tabeller och inga avdrag.`,
            en: `SINK: the person lives abroad and has a SINK decision. The tax is ${pct(rate)} of ${kr(taxableGross)} = ${kr(taxAmount)}. No tables and no deductions.`
          }
        : {
            sv: `A-SINK: artist eller idrottare bosatt utomlands. Skatten är ${pct(rate)} av ${kr(taxableGross)} = ${kr(taxAmount)}.`,
            en: `A-SINK: artist or athlete living abroad. The tax is ${pct(rate)} of ${kr(taxableGross)} = ${kr(taxAmount)}.`
          }
    );
  } else if (mode === "NO_TAX_CARD") {
    taxAmount = Math.floor(taxableGross * rules.noTaxCardRate);
    explanation.push({
      sv: `Personen har inte visat vilken skattetabell som gäller. Då ska du dra 30 %: ${kr(taxAmount)}. Byt till rätt tabell så snart du vet den.`,
      en: `The person has not shown which tax table applies. You must then withhold 30 %: ${kr(taxAmount)}. Switch to the right table as soon as you know it.`
    });
  } else {
    throw new PayrollInputError(`Unknown tax mode ${String(mode)}.`);
  }

  if (taxAmount > Math.floor(cashTaxable)) {
    warnings.push({
      sv: `Skatten är högre än den kontanta lönen. Akunta drar bara det som betalas ut, ${kr(Math.floor(cashTaxable))}. Resten får den anställda betala själv.`,
      en: `The tax is higher than the cash pay. Akunta only withholds what is paid out, ${kr(Math.floor(cashTaxable))}. The employee pays the rest themselves.`
    });
    taxAmount = Math.floor(cashTaxable);
    oneOffTaxAmount = Math.min(oneOffTaxAmount, taxAmount);
  }

  // ── Employer contributions ──
  const contribution = calculateContributions({
    base: taxableGross,
    birthDate: input.birthDate,
    periodYear: input.periodYear,
    periodMonth: input.periodMonth,
    youthBaseUsed: input.youthBaseUsed
  });
  if (!input.birthDate) {
    warnings.push({
      sv: "Personnumret kunde inte läsas, så full arbetsgivaravgift används.",
      en: "The personnummer could not be read, so the full employer contribution is used."
    });
  }
  const contributionText: Record<ContributionCategory, ExplanationLine> = {
    FULL: {
      sv: `Arbetsgivaravgift ${pct(contribution.normalRate)} på ${kr(taxableGross)} = ${kr(contribution.amount)}.`,
      en: `Employer contributions ${pct(contribution.normalRate)} on ${kr(taxableGross)} = ${kr(contribution.amount)}.`
    },
    PENSIONER: {
      sv: `Personen hade fyllt 67 år när året började, så bara ålderspensionsavgiften ${pct(contribution.normalRate)} betalas: ${kr(contribution.amount)}.`,
      en: `The person had turned 67 when the year began, so only the old-age pension fee of ${pct(contribution.normalRate)} is paid: ${kr(contribution.amount)}.`
    },
    NONE: {
      sv: "Personen är född 1937 eller tidigare. Inga arbetsgivaravgifter betalas.",
      en: "The person was born in 1937 or earlier. No employer contributions are paid."
    },
    YOUTH: {
      sv: `Tillfälligt sänkt avgift för 19 till 23 år: ${pct(contribution.reducedRate)} på ${kr(contribution.reducedBase)}${contribution.normalBase > 0 ? ` och ${pct(contribution.normalRate)} på resten, ${kr(contribution.normalBase)}` : ""}. Totalt ${kr(contribution.amount)}.`,
      en: `Temporary lower rate for ages 19 to 23: ${pct(contribution.reducedRate)} on ${kr(contribution.reducedBase)}${contribution.normalBase > 0 ? ` and ${pct(contribution.normalRate)} on the rest, ${kr(contribution.normalBase)}` : ""}. In total ${kr(contribution.amount)}.`
    }
  };
  explanation.push(contributionText[contribution.category]);

  // ── Pension (optional, agreed by the employer) ──
  const pensionRate = Math.max(0, Math.min(1, input.pensionRate || 0));
  const pensionAmount = round2((baseSalary + overtimeAmount + bonusAmount + holidayPayAmount) * pensionRate);
  if (pensionAmount > 0) {
    explanation.push({
      sv: `Tjänstepension ${pct(pensionRate)}: ${kr(pensionAmount)}. Den betalas till pensionsbolaget, inte till den anställda.`,
      en: `Occupational pension ${pct(pensionRate)}: ${kr(pensionAmount)}. It is paid to the pension company, not to the employee.`
    });
  }

  const taxFree = round2(taxFreeMileageAmount + taxFreeTravelAmount);
  if (taxFree > 0) {
    explanation.push({
      sv: `Skattefria ersättningar ${kr(taxFree)} betalas ut utan skatt och avgifter.`,
      en: `Tax-free allowances of ${kr(taxFree)} are paid without tax or contributions.`
    });
  }
  const netPay = round2(cashTaxable - taxAmount + taxFree);
  explanation.push({
    sv: `Att betala ut: ${kr(cashTaxable)} − skatt ${kr(taxAmount)}${taxFree > 0 ? ` + ${kr(taxFree)}` : ""} = ${kr(netPay)}.`,
    en: `To pay out: ${kr(cashTaxable)} − tax ${kr(taxAmount)}${taxFree > 0 ? ` + ${kr(taxFree)}` : ""} = ${kr(netPay)}.`
  });

  return {
    baseSalary,
    hours,
    hourlyRate,
    overtimeAmount,
    bonusAmount,
    holidayPayAmount,
    benefitsAmount,
    taxableMileageAmount,
    taxableTravelAmount,
    taxFreeMileageAmount,
    taxFreeTravelAmount,
    cashTaxable,
    taxableGross,
    taxAmount,
    oneOffTaxAmount,
    taxMode: mode,
    taxTable,
    taxColumn,
    effectiveTaxRate: taxableGross > 0 ? taxAmount / taxableGross : 0,
    contributionCategory: contribution.category,
    contributionBase: taxableGross,
    contributionAmount: contribution.amount,
    contributionRate: contribution.effectiveRate,
    youthBaseUsedHere: contribution.reducedBase,
    pensionAmount,
    pensionRate,
    netPay,
    employerCost: round2(cashTaxable + taxFree + contribution.amount + pensionAmount),
    explanation,
    warnings
  };
};
