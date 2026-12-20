/**
 * Fingerprints that keep a re-imported statement line from being added twice.
 *
 * A line is identified by its date, amount and normalised text. Two identical
 * lines on the same day (two coffees at the same café) are told apart by
 * their order within the day, so importing an overlapping statement again
 * skips exactly the lines that were already there. The running balance is
 * deliberately left out: some exports include it and some do not.
 */

import { createHash } from "node:crypto";

import { normalizeText } from "@/lib/reconciliation/text";

type Fingerprintable = { date: Date; amount: number; description: string };

const baseKey = (line: Fingerprintable) =>
  [line.date.toISOString().slice(0, 10), line.amount.toFixed(2), normalizeText(line.description).replace(/\d+/g, "#")].join("|");

/** One key per line, in the same order. */
export const dedupeKeys = (lines: Fingerprintable[]): string[] => {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const base = baseKey(line);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return createHash("sha256").update(`${base}|${occurrence}`).digest("hex").slice(0, 40);
  });
};
