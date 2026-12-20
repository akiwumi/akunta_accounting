/**
 * Arbetsgivardeklaration på individnivå (AGI), one per month.
 *
 * The month is the month the salaries were PAID (redovisningsperiod, field
 * 006). Each employee gets one individuppgift (IU) with the month's sums,
 * and the employer one huvuduppgift (HU) with the totals.
 *
 * Field codes and the summing rules come from Skatteverket's technical
 * description 1.1.18.2 for the arbetsgivardeklaration:
 *   https://www.skatteverket.se/foretag/arbetsgivare/lamnaarbetsgivardeklaration/tekniskbeskrivningochtesttjanst.4.309a41aa1672ad0c8377c8b.html
 *   "Bilaga Fältlista 1.1.18.1" and "Bilaga Summering och beräkningsregler".
 *
 * IU: 215 personnummer, 570 specifikationsnummer, 006 period, 011 kontant
 * bruttolön, 012 övriga skattepliktiga förmåner, 001 avdragen preliminärskatt
 * (274 for SINK, 275 for A-SINK with 112 verksamhetens art), 050 bilersättning
 * and 051 traktamente ticked when tax-free allowances were paid, 245/246 the
 * workplace address.
 * HU: 201 arbetsgivarens id, 006 period, 487 summa arbetsgivaravgifter och
 * SLF, 497 summa skatteavdrag.
 *
 * Amounts in the AGI are whole kronor, öre dropped. Skatteverket works out the
 * contributions itself from each IU and the person's age: by age group
 * (UlagNormArbAvgFK420 at 31.42 %, UlagPensionarFK422 at 10.21 %,
 * UlagUngdom1923IK7001 at 20.81 % up to 25 000 kr per person and month), each
 * group's fee rounded down to whole kronor. 487 below follows the same rule.
 */

import { prisma } from "@/lib/db";
import { asNumber, round2 } from "@/lib/accounting/math";
import { parsePersonnummer } from "@/lib/payroll/personnummer";
import { agiDueDate, contributionCategoryFor, rulesFor, type ContributionCategory } from "@/lib/payroll/rules";

export type DeclarationLine = {
  employeeId: string;
  employeeName: string;
  /** Twelve digits. Sensitive: only for the XML file, never for lists or logs. */
  personalNumber: string;
  specificationNumber: number;
  contributionCategory: ContributionCategory;
  /** 011 Kontant bruttolön m.m. */
  cashPay: number;
  /** 012 Övriga skattepliktiga förmåner */
  benefits: number;
  /** 001 Avdragen preliminärskatt */
  taxWithheld: number;
  /** 274 Avdragen skatt, SINK */
  sinkTax: number;
  /** 275 Avdragen skatt, A-SINK */
  aSinkTax: number;
  /** 050 and 051 */
  mileageAllowance: boolean;
  travelAllowance: boolean;
  workplaceAddress: string | null;
  workplaceCity: string | null;
  /** Kept for lib/integrations/skatteverket/arbetsgivardeklaration.ts: 011 + 012. */
  taxableGross: number;
  /** Contributions on this IU before the HU rounding, for display. */
  employerContrib: number;
  salaryEntryIds: string[];
};

export type DeclarationPayload = {
  businessId: string;
  /** Twelve digits (201 AgRegistreradId). */
  orgNumber: string;
  periodYear: number;
  periodMonth: number;
  dueDate: string;
  lines: DeclarationLine[];
  /** Contributions per age group, as Skatteverket sums them. */
  contributionGroups: Array<{ key: string; label: { sv: string; en: string }; base: number; rate: number; fee: number }>;
  totals: {
    /** Sum of 011 and 012. */
    totalGross: number;
    /** 497 Summa skatteavdrag. */
    totalTax: number;
    /** 487 Summa arbetsgivaravgifter och SLF. */
    totalContrib: number;
    /** 487 + 497, what to pay to the skattekonto. */
    toPay: number;
    /** What the salaries booked, to compare with the AGI. */
    bookedTax: number;
    bookedContrib: number;
  };
  /** Salaries in the month that are not yet approved or paid, which the AGI leaves out. */
  unfinishedCount: number;
  problems: Array<{ sv: string; en: string }>;
};

const floorKr = (value: number) => Math.floor(round2(value));

/** Employer id for field 201: the owner's personnummer for an enskild firma, else the organisation number. */
export const employerIdentity = (business: { personnummer: string | null; invoiceSenderOrgNumber: string | null; vatNumber: string | null }) => {
  const fromPnr = business.personnummer ? parsePersonnummer(business.personnummer) : null;
  if (fromPnr) return fromPnr.twelveDigits;
  const candidates = [business.invoiceSenderOrgNumber, business.vatNumber?.replace(/^SE/i, "").slice(0, 10)];
  for (const candidate of candidates) {
    const digits = (candidate ?? "").replace(/[^0-9]/g, "");
    if (digits.length === 12) return digits;
    if (digits.length === 10) return `16${digits}`;
  }
  return "";
};

export const buildDeclaration = async (businessId: string, year: number, month: number): Promise<DeclarationPayload> => {
  const business = await prisma.business.findUnique({ where: { id: businessId } });
  if (!business) throw new Error("Business not found.");
  const rules = rulesFor(year);
  const problems: DeclarationPayload["problems"] = [];

  const orgNumber = employerIdentity(business);
  if (!orgNumber) {
    problems.push({
      sv: "Ditt personnummer eller organisationsnummer saknas i inställningarna. Det behövs som arbetsgivarens id i AGI:n.",
      en: "Your personnummer or organisation number is missing in the settings. The AGI needs it as the employer's id."
    });
  }

  const entries = await prisma.salaryEntry.findMany({
    where: { businessId, periodYear: year, periodMonth: month },
    include: { employee: true },
    orderBy: [{ employee: { lastName: "asc" } }, { payrollDate: "asc" }]
  });
  const included = entries.filter((entry) => entry.status === "APPROVED" || entry.status === "PAID");
  const unfinishedCount = entries.length - included.length;

  const byEmployee = new Map<string, DeclarationLine>();
  for (const entry of included) {
    const pnr = parsePersonnummer(entry.employee.personalNumber, entry.payrollDate);
    let line = byEmployee.get(entry.employeeId);
    if (!line) {
      if (!pnr) {
        problems.push({
          sv: `Personnumret för ${entry.employee.firstName} ${entry.employee.lastName} är inte giltigt.`,
          en: `The personnummer for ${entry.employee.firstName} ${entry.employee.lastName} is not valid.`
        });
      }
      line = {
        employeeId: entry.employeeId,
        employeeName: `${entry.employee.firstName} ${entry.employee.lastName}`.trim(),
        personalNumber: pnr?.twelveDigits ?? entry.employee.personalNumber.replace(/[^0-9]/g, ""),
        specificationNumber: 1,
        contributionCategory: contributionCategoryFor(pnr?.birthDate ?? null, year, month),
        cashPay: 0,
        benefits: 0,
        taxWithheld: 0,
        sinkTax: 0,
        aSinkTax: 0,
        mileageAllowance: false,
        travelAllowance: false,
        workplaceAddress: entry.employee.workplaceAddress,
        workplaceCity: entry.employee.workplaceCity,
        taxableGross: 0,
        employerContrib: 0,
        salaryEntryIds: []
      };
      byEmployee.set(entry.employeeId, line);
    }
    const benefits = asNumber(entry.benefitsAmount);
    const cash = round2(asNumber(entry.taxableGross) - benefits);
    line.cashPay = round2(line.cashPay + cash);
    line.benefits = round2(line.benefits + benefits);
    const tax = asNumber(entry.preliminaryTaxAmount);
    if (entry.taxMode === "SINK") line.sinkTax += tax;
    else if (entry.taxMode === "A_SINK") line.aSinkTax += tax;
    else line.taxWithheld += tax;
    if (asNumber(entry.taxFreeMileageAmount) > 0) line.mileageAllowance = true;
    if (asNumber(entry.taxFreeTravelAmount) > 0) line.travelAllowance = true;
    line.salaryEntryIds.push(entry.id);
  }

  const fallbackAddress = business.invoiceSenderAddress?.split(/\n|,/).map((part) => part.trim()).filter(Boolean) ?? [];
  const lines = [...byEmployee.values()].map((line) => {
    const cashPay = floorKr(line.cashPay);
    const benefits = floorKr(line.benefits);
    if (!line.workplaceAddress || !line.workplaceCity) {
      line.workplaceAddress = line.workplaceAddress ?? fallbackAddress[0] ?? null;
      line.workplaceCity = line.workplaceCity ?? fallbackAddress[fallbackAddress.length - 1]?.replace(/^\d{3}\s?\d{2}\s*/, "") ?? null;
    }
    if (!line.workplaceAddress || !line.workplaceCity) {
      problems.push({
        sv: `Arbetsplatsens adress och ort saknas för ${line.employeeName} (ruta 245 och 246).`,
        en: `The workplace address and town are missing for ${line.employeeName} (fields 245 and 246).`
      });
    }
    return {
      ...line,
      cashPay,
      benefits,
      taxWithheld: floorKr(line.taxWithheld),
      sinkTax: floorKr(line.sinkTax),
      aSinkTax: floorKr(line.aSinkTax),
      taxableGross: cashPay + benefits
    };
  });

  // Contributions as Skatteverket sums them: by age group over all IUs.
  const groups = {
    FULL: { base: 0, rate: rules.fullRate },
    PENSIONER: { base: 0, rate: rules.pensionerRate },
    YOUTH: { base: 0, rate: rules.youth?.rate ?? rules.fullRate }
  };
  for (const line of lines) {
    const base = line.taxableGross;
    if (line.contributionCategory === "NONE") {
      line.employerContrib = 0;
    } else if (line.contributionCategory === "PENSIONER") {
      groups.PENSIONER.base += base;
      line.employerContrib = round2(base * rules.pensionerRate);
    } else if (line.contributionCategory === "YOUTH" && rules.youth) {
      const reduced = Math.min(base, rules.youth.monthlyCeiling);
      groups.YOUTH.base += reduced;
      groups.FULL.base += base - reduced;
      line.employerContrib = round2(reduced * rules.youth.rate + (base - reduced) * rules.fullRate);
    } else {
      groups.FULL.base += base;
      line.employerContrib = round2(base * rules.fullRate);
    }
  }
  const contributionGroups = [
    { key: "420", label: { sv: "Full arbetsgivaravgift", en: "Full employer contributions" }, ...groups.FULL },
    { key: "422", label: { sv: "Fyllt 67 år, född 1938 eller senare", en: "Aged 67 or over, born 1938 or later" }, ...groups.PENSIONER },
    { key: "7001", label: { sv: "19 till 23 år, upp till 25 000 kr", en: "Aged 19 to 23, up to 25 000 kr" }, ...groups.YOUTH }
  ]
    .filter((group) => group.base > 0)
    .map((group) => ({ ...group, fee: Math.floor(round2(group.base * group.rate)) }));

  const totalContrib = contributionGroups.reduce((sum, group) => sum + group.fee, 0);
  const totalTax = lines.reduce((sum, line) => sum + line.taxWithheld + line.sinkTax + line.aSinkTax, 0);
  const totalGross = lines.reduce((sum, line) => sum + line.taxableGross, 0);

  return {
    businessId,
    orgNumber,
    periodYear: year,
    periodMonth: month,
    dueDate: agiDueDate(year, month).toISOString().slice(0, 10),
    lines,
    contributionGroups,
    totals: {
      totalGross,
      totalTax,
      totalContrib,
      toPay: totalContrib + totalTax,
      bookedTax: round2(included.reduce((sum, entry) => sum + asNumber(entry.preliminaryTaxAmount), 0)),
      bookedContrib: round2(included.reduce((sum, entry) => sum + asNumber(entry.employerContributionAmount), 0))
    },
    unfinishedCount,
    problems
  };
};

export const saveDeclarationDraft = async (businessId: string, year: number, month: number): Promise<string> => {
  const payload = await buildDeclaration(businessId, year, month);
  const existing = await prisma.employerDeclaration.findUnique({
    where: { businessId_periodYear_periodMonth: { businessId, periodYear: year, periodMonth: month } }
  });
  // The stored copy leaves out personnummer: the XML is built fresh from the employees.
  const stored = JSON.stringify({ ...payload, lines: payload.lines.map(({ personalNumber: _omit, ...rest }) => rest) });
  const data = {
    totalGross: payload.totals.totalGross,
    totalTax: payload.totals.totalTax,
    totalContrib: payload.totals.totalContrib,
    payloadJson: stored
  };
  if (existing && existing.status !== "DRAFT") return existing.id;
  const decl = existing
    ? await prisma.employerDeclaration.update({ where: { id: existing.id }, data })
    : await prisma.employerDeclaration.create({ data: { businessId, periodYear: year, periodMonth: month, status: "DRAFT", ...data } });
  return decl.id;
};
