/**
 * Swedish personnummer and samordningsnummer.
 *
 * Payroll needs the full number twice: the birth date decides the tax table
 * column and the employer contribution rate, and the AGI identifies every
 * employee by the twelve-digit number (field 215, type IDENTITET in
 * arbetsgivardeklaration_component_1.1.xsd).
 *
 * The number is sensitive. Never log it, and show it masked in lists
 * (maskPersonnummer). Format and check digit: Skatteverket, "Personnummer"
 * (SKV 704) and "Samordningsnummer" (day of birth plus 60).
 */

export type ParsedPersonnummer = {
  /** Twelve digits, YYYYMMDDNNNC, as the AGI wants it. */
  twelveDigits: string;
  /** Birth date (UTC midnight). For a samordningsnummer the 60 is taken off the day. */
  birthDate: Date;
  isCoordinationNumber: boolean;
};

const luhnValid = (tenDigits: string): boolean => {
  let sum = 0;
  for (let index = 0; index < tenDigits.length; index += 1) {
    let digit = Number(tenDigits[index]) * (index % 2 === 0 ? 2 : 1);
    if (digit > 9) digit -= 9;
    sum += digit;
  }
  return sum % 10 === 0;
};

const validDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
};

/**
 * Parses YYYYMMDD-NNNC, YYYYMMDDNNNC, YYMMDD-NNNC or YYMMDD+NNNC (the plus
 * marks someone aged 100 or more). With ten digits the century is chosen so
 * the person is under 100 on `reference`, unless the plus says otherwise.
 * Returns null when the number is not a valid personnummer.
 */
export const parsePersonnummer = (raw: string, reference: Date = new Date()): ParsedPersonnummer | null => {
  const value = raw.trim();
  const plus = value.includes("+");
  const digits = value.replace(/[^0-9]/g, "");
  let century: number;
  let rest: string;

  if (digits.length === 12) {
    century = Number(digits.slice(0, 2));
    rest = digits.slice(2);
    if (century !== 19 && century !== 20) return null;
  } else if (digits.length === 10) {
    rest = digits;
    const yy = Number(digits.slice(0, 2));
    const refYear = reference.getUTCFullYear();
    let year = Math.floor(refYear / 100) * 100 + yy;
    if (year > refYear) year -= 100;
    if (plus) year -= 100;
    century = Math.floor(year / 100);
  } else {
    return null;
  }

  if (!luhnValid(rest)) return null;
  const year = century * 100 + Number(rest.slice(0, 2));
  const month = Number(rest.slice(2, 4));
  let day = Number(rest.slice(4, 6));
  const isCoordinationNumber = day > 60;
  if (isCoordinationNumber) day -= 60;
  const birthDate = validDate(year, month, day);
  if (!birthDate) return null;

  return { twelveDigits: `${century}${rest}`, birthDate, isCoordinationNumber };
};

/** "19820225-****": enough to tell people apart, not enough to identify them. */
export const maskPersonnummer = (raw: string | null | undefined): string => {
  if (!raw) return "-";
  const parsed = parsePersonnummer(raw);
  if (parsed) return `${parsed.twelveDigits.slice(0, 8)}-****`;
  const digits = raw.replace(/[^0-9]/g, "");
  return digits.length > 4 ? `${digits.slice(0, digits.length - 4)}****` : "****";
};

/** "19820225-2386", the readable form for a payslip the employee receives. */
export const formatPersonnummer = (raw: string): string => {
  const parsed = parsePersonnummer(raw);
  if (!parsed) return raw;
  return `${parsed.twelveDigits.slice(0, 8)}-${parsed.twelveDigits.slice(8)}`;
};

/** Masks a bank account number, keeping the last four digits. */
export const maskAccountNumber = (raw: string | null | undefined): string => {
  if (!raw) return "-";
  const digits = raw.replace(/\s/g, "");
  return digits.length > 4 ? `****${digits.slice(-4)}` : "****";
};
