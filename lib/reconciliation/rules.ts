/**
 * Remembered booking choices. When a line from "Spotify" is booked as
 * software on 6540, the next Spotify line is suggested the same way.
 */

import { type Prisma } from "@prisma/client";

import { asNumber } from "@/lib/accounting/math";
import { type ChoiceId, type Flow } from "@/lib/reconciliation/choices";
import { counterpartyKey, patternMatches } from "@/lib/reconciliation/text";

type Db = Prisma.TransactionClient;

export type RuleView = {
  id: string;
  pattern: string;
  flow: Flow;
  kind: ChoiceId;
  accountCode: string;
  vatRate: number;
  timesUsed: number;
};

export const toRuleView = (rule: {
  id: string;
  pattern: string;
  flow: string;
  kind: string;
  accountCode: string;
  vatRate: unknown;
  timesUsed: number;
}): RuleView => ({
  id: rule.id,
  pattern: rule.pattern,
  flow: rule.flow === "IN" ? "IN" : "OUT",
  kind: rule.kind as ChoiceId,
  accountCode: rule.accountCode,
  vatRate: asNumber(rule.vatRate),
  timesUsed: rule.timesUsed
});

/** The rule for a line: same direction, every word of the pattern in the text. The most specific and most used wins. */
export const findRule = (
  rules: RuleView[],
  line: { amount: number; description: string; counterparty: string | null }
): RuleView | null => {
  const flow: Flow = line.amount > 0 ? "IN" : "OUT";
  const hits = rules.filter((rule) => rule.flow === flow && patternMatches(rule.pattern, line.description, line.counterparty));
  hits.sort((a, b) => b.pattern.split(" ").length - a.pattern.split(" ").length || b.timesUsed - a.timesUsed);
  return hits[0] ?? null;
};

/** Stores or updates the rule for the payee of this line. Does nothing when the text has no usable words. */
export const rememberRule = async (
  db: Db,
  input: {
    businessId: string;
    line: { amount: number; description: string; counterparty: string | null };
    kind: ChoiceId;
    accountCode: string;
    vatRate: number;
  }
) => {
  const pattern = counterpartyKey(input.line.description, input.line.counterparty);
  if (!pattern) return null;
  const flow: Flow = input.line.amount > 0 ? "IN" : "OUT";
  return db.bankRule.upsert({
    where: { businessId_pattern_flow: { businessId: input.businessId, pattern, flow } },
    create: {
      businessId: input.businessId,
      pattern,
      flow,
      kind: input.kind,
      accountCode: input.accountCode,
      vatRate: input.vatRate
    },
    update: {
      kind: input.kind,
      accountCode: input.accountCode,
      vatRate: input.vatRate,
      timesUsed: { increment: 1 },
      lastUsedAt: new Date()
    }
  });
};
