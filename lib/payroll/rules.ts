/**
 * Swedish payroll rules by year: employer contributions, the special tax
 * rates and which tax table column applies.
 *
 * Sources (read November 2026):
 *  - Arbetsgivaravgifter 2026, rates and age groups:
 *    https://www.skatteverket.se/arbetsgivaravgifter
 *    Full rate 31.42 %. Only the ålderspensionsavgift, 10.21 %, for people
 *    who had turned 67 when the year began and are born 1938 or later
 *    (2026: born 1938 to 1958). Nothing for people born 1937 or earlier.
 *  - Temporary reduction for 19 to 23 year olds, paid 1 April 2026 to
 *    30 September 2027: 20.81 % on pay up to 25 000 kr per calendar month,
 *    31.42 % above that. 2026: born 2003 to 2007.
 *    https://skatteverket.se/omoss/pressochmedia/nyheter/2026/nyheter/lagrearbetsgivaravgifterforungdomar.5.70685bee19c85dd5dd02b10.html
 *    Prop. 2025/26:66, and the AGI technical description 1.1.18.2,
 *    "Bilaga Summering och beräkningsregler" (age keys Alder_1, Alder_2,
 *    Alder_3, Alder_5 and percentages P_001, P_003, P_004, P_072).
 *  - Växa-stöd is removed from the AGI from January 2026 (technical
 *    description 1.1.18), so it is not offered.
 *  - SINK 22.5 % from 1 January 2026 (was 25 %): https://www.skatteverket.se/sink
 *    A-SINK 15 %.
 *    2027: 20 % according to prop. 2025/26:306. Marked provisional below.
 *  - No A-skattsedel shown: the employer withholds 30 %. Skatteförfarandelagen
 *    (2011:1244) 11 kap. 13 §, https://www.skatteverket.se/foretag/arbetsgivare/arbetsgivaravgifterochskatteavdrag/skatteavdrag
 *  - Tax table columns: SKV 433 2026 (teknisk beskrivning för skattetabeller,
 *    utgåva 36) section 3. Column 1 for pay to someone who had not turned 66
 *    when the year began, column 3 for someone who had. Born 1937 or earlier
 *    also use column 3.
 *  - Engångsbelopp (bonus and other one-off pay), column 1: SKVFS 2025:21 § 2.
 *  - AGI due dates: the 12th of the month after payment, the 17th in January
 *    and August, moved to the next weekday when it falls on a weekend or
 *    holiday (lag 1930:173 om beräkning av lagstadgad tid). Matches the 2026
 *    table on https://skatteverket.se/foretag/arbetsgivare/lamnaarbetsgivardeklaration/narskajaglamnaarbetsgivardeklaration.4.361dc8c15312eff6fd13c11.html
 *    for employers with a turnover up to 40 million kronor.
 */

export const TAX_MODES = ["TABLE", "ADJUSTED_PERCENT", "ADJUSTED_AMOUNT", "SINK", "A_SINK", "NO_TAX_CARD"] as const;
export type TaxMode = (typeof TAX_MODES)[number];

export const SALARY_TYPES = ["MONTHLY", "HOURLY"] as const;
export type SalaryType = (typeof SALARY_TYPES)[number];

export const HOLIDAY_PAY_MODES = ["NONE", "PERCENT_12"] as const;
export type HolidayPayMode = (typeof HOLIDAY_PAY_MODES)[number];

export type ContributionCategory = "FULL" | "YOUTH" | "PENSIONER" | "NONE";

type OneOffBracket = { from: number; to: number | null; rate: number };

export type PayrollYearRules = {
  year: number;
  /** True when a rate is announced but not yet confirmed by Skatteverket. */
  provisional: boolean;
  fullRate: number;
  pensionerRate: number;
  /** Born in this year or earlier: no contributions at all. */
  noContributionBornUpTo: number;
  /** Born in this year or earlier (and after noContributionBornUpTo): pensioner rate. */
  pensionerBornUpTo: number;
  youth: null | {
    /** First and last payment month, as YYYYMM. */
    fromPeriod: number;
    toPeriod: number;
    bornFrom: number;
    bornTo: number;
    rate: number;
    monthlyCeiling: number;
  };
  sinkRate: number;
  aSinkRate: number;
  noTaxCardRate: number;
  /** Born in this year or earlier: tax table column 3 instead of 1. */
  column3BornUpTo: number;
  /** Engångsbelopp percentages for tax table column 1, by expected annual income. */
  oneOffColumn1: OneOffBracket[] | null;
};

const ONE_OFF_2026_COLUMN_1: OneOffBracket[] = [
  { from: 0, to: 25041, rate: 0 },
  { from: 25042, to: 82800, rate: 0.1 },
  { from: 82801, to: 192000, rate: 0.21 },
  { from: 192001, to: 477600, rate: 0.26 },
  { from: 477601, to: 660000, rate: 0.34 },
  { from: 660001, to: null, rate: 0.54 }
];

const RULES: Record<number, PayrollYearRules> = {
  2025: {
    year: 2025,
    provisional: false,
    fullRate: 0.3142,
    pensionerRate: 0.1021,
    noContributionBornUpTo: 1937,
    pensionerBornUpTo: 1958,
    youth: null,
    sinkRate: 0.25,
    aSinkRate: 0.15,
    noTaxCardRate: 0.3,
    column3BornUpTo: 1958,
    oneOffColumn1: null
  },
  2026: {
    year: 2026,
    provisional: false,
    fullRate: 0.3142,
    pensionerRate: 0.1021,
    noContributionBornUpTo: 1937,
    pensionerBornUpTo: 1958,
    youth: { fromPeriod: 202604, toPeriod: 202612, bornFrom: 2003, bornTo: 2007, rate: 0.2081, monthlyCeiling: 25000 },
    sinkRate: 0.225,
    aSinkRate: 0.15,
    noTaxCardRate: 0.3,
    column3BornUpTo: 1959,
    oneOffColumn1: ONE_OFF_2026_COLUMN_1
  },
  2027: {
    year: 2027,
    provisional: true,
    fullRate: 0.3142,
    pensionerRate: 0.1021,
    noContributionBornUpTo: 1937,
    pensionerBornUpTo: 1959,
    youth: { fromPeriod: 202701, toPeriod: 202709, bornFrom: 2004, bornTo: 2008, rate: 0.2081, monthlyCeiling: 25000 },
    sinkRate: 0.2,
    aSinkRate: 0.15,
    noTaxCardRate: 0.3,
    column3BornUpTo: 1960,
    oneOffColumn1: null
  }
};

export class PayrollRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollRuleError";
  }
}

export const SUPPORTED_PAYROLL_YEARS = Object.keys(RULES).map(Number);

export const rulesFor = (year: number): PayrollYearRules => {
  const rules = RULES[year];
  if (!rules) {
    throw new PayrollRuleError(
      `Akunta does not have the payroll rates for ${year} yet. Supported years: ${SUPPORTED_PAYROLL_YEARS.join(", ")}.`
    );
  }
  return rules;
};

/** Which employer contribution applies, from the birth year and the payment month. */
export const contributionCategoryFor = (
  birthDate: Date | null,
  periodYear: number,
  periodMonth: number
): ContributionCategory => {
  const rules = rulesFor(periodYear);
  if (!birthDate) return "FULL";
  const born = birthDate.getUTCFullYear();
  if (born <= rules.noContributionBornUpTo) return "NONE";
  if (born <= rules.pensionerBornUpTo) return "PENSIONER";
  const period = periodYear * 100 + periodMonth;
  const youth = rules.youth;
  if (youth && period >= youth.fromPeriod && period <= youth.toPeriod && born >= youth.bornFrom && born <= youth.bornTo) {
    return "YOUTH";
  }
  return "FULL";
};

export type ContributionResult = {
  category: ContributionCategory;
  amount: number;
  /** Part of the base taxed at the youth rate. */
  reducedBase: number;
  reducedRate: number;
  /** Part of the base at the full or pensioner rate. */
  normalBase: number;
  normalRate: number;
  /** Effective rate on the whole base, for display. */
  effectiveRate: number;
};

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Employer contributions on one payment.
 *
 * `youthBaseUsed` is the part of the 25 000 kr monthly ceiling that earlier
 * payments to the same person in the same month have already used, so two
 * payments in one month are treated like one (the AGI sums per person).
 */
export const calculateContributions = (params: {
  base: number;
  birthDate: Date | null;
  periodYear: number;
  periodMonth: number;
  youthBaseUsed?: number;
}): ContributionResult => {
  const rules = rulesFor(params.periodYear);
  const base = Math.max(0, params.base);
  const category = contributionCategoryFor(params.birthDate, params.periodYear, params.periodMonth);

  if (category === "NONE") {
    return { category, amount: 0, reducedBase: 0, reducedRate: 0, normalBase: base, normalRate: 0, effectiveRate: 0 };
  }
  if (category === "PENSIONER") {
    const amount = round2(base * rules.pensionerRate);
    return { category, amount, reducedBase: 0, reducedRate: 0, normalBase: base, normalRate: rules.pensionerRate, effectiveRate: rules.pensionerRate };
  }
  if (category === "YOUTH" && rules.youth) {
    const room = Math.max(0, rules.youth.monthlyCeiling - (params.youthBaseUsed ?? 0));
    const reducedBase = Math.min(base, room);
    const normalBase = round2(base - reducedBase);
    const amount = round2(reducedBase * rules.youth.rate + normalBase * rules.fullRate);
    return {
      category,
      amount,
      reducedBase,
      reducedRate: rules.youth.rate,
      normalBase,
      normalRate: rules.fullRate,
      effectiveRate: base > 0 ? amount / base : rules.youth.rate
    };
  }
  const amount = round2(base * rules.fullRate);
  return { category: "FULL", amount, reducedBase: 0, reducedRate: 0, normalBase: base, normalRate: rules.fullRate, effectiveRate: rules.fullRate };
};

/** Tax table column for salary when the employee's tax decision does not say otherwise. */
export const defaultTaxColumn = (birthDate: Date | null, year: number): number => {
  if (!birthDate) return 1;
  return birthDate.getUTCFullYear() <= rulesFor(year).column3BornUpTo ? 3 : 1;
};

/** Engångsbelopp rate for column 1, or null when Akunta does not have the table. */
export const oneOffRateFor = (year: number, column: number, expectedAnnualIncome: number): number | null => {
  const rules = rulesFor(year);
  if (column !== 1 || !rules.oneOffColumn1) return null;
  const income = Math.max(0, Math.floor(expectedAnnualIncome));
  const bracket = rules.oneOffColumn1.find((row) => income >= row.from && (row.to === null || income <= row.to));
  return bracket ? bracket.rate : null;
};

// ─── Due dates ───────────────────────────────────────────────────────────────

const easterSunday = (year: number): Date => {
  // Anonymous Gregorian algorithm (Meeus/Jones/Butcher).
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
};

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Weekdays that do not count as working days for a deadline. */
const nonWorkingWeekdays = (year: number): Set<string> => {
  const easter = easterSunday(year);
  const offset = (days: number) => new Date(easter.getTime() + days * 86_400_000);
  const midsummerEve = [19, 20, 21, 22, 23, 24, 25]
    .map((day) => new Date(Date.UTC(year, 5, day)))
    .find((date) => date.getUTCDay() === 5)!;
  return new Set(
    [
      new Date(Date.UTC(year, 0, 1)),
      new Date(Date.UTC(year, 0, 6)),
      offset(-2),
      offset(1),
      new Date(Date.UTC(year, 4, 1)),
      offset(39),
      new Date(Date.UTC(year, 5, 6)),
      midsummerEve,
      new Date(Date.UTC(year, 11, 24)),
      new Date(Date.UTC(year, 11, 25)),
      new Date(Date.UTC(year, 11, 26)),
      new Date(Date.UTC(year, 11, 31))
    ].map(iso)
  );
};

/**
 * Last day to file the AGI and pay the tax and contributions for salaries
 * paid in periodYear/periodMonth, for employers with a turnover up to
 * 40 million kronor.
 */
export const agiDueDate = (periodYear: number, periodMonth: number): Date => {
  const dueYear = periodMonth === 12 ? periodYear + 1 : periodYear;
  const dueMonth = periodMonth === 12 ? 1 : periodMonth + 1;
  const day = dueMonth === 1 || dueMonth === 8 ? 17 : 12;
  let date = new Date(Date.UTC(dueYear, dueMonth - 1, day));
  for (;;) {
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !nonWorkingWeekdays(date.getUTCFullYear()).has(iso(date))) return date;
    date = new Date(date.getTime() + 86_400_000);
  }
};
