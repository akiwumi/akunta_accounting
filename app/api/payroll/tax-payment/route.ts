import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { buildDeclaration, saveDeclarationDraft } from "@/lib/payroll/declarations";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { bookTaxPayment, PayrollError } from "@/lib/payroll/posting";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const schema = z.object({
  year: z.number().int().min(2020).max(2099),
  month: z.number().int().min(1).max(12),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fromAccount: z.enum(["1930", "1630"]).default("1930")
});

/**
 * POST /api/payroll/tax-payment
 * Books the payment of the month's withheld tax and employer contributions
 * to Skatteverket: debit 2710 and 2731, credit 1930 (or 1630). The amount is
 * what the AGI asks for (487 + 497). Every salary in the month must be paid.
 */
export async function POST(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const input = schema.parse(await readJson(request));
    const payload = await buildDeclaration(businessId, input.year, input.month);
    const unpaid = await prisma.salaryEntry.count({
      where: { businessId, periodYear: input.year, periodMonth: input.month, status: { not: "PAID" } }
    });
    if (unpaid > 0) throw new PayrollError("Book every salary of the month as paid before you book the payment to Skatteverket.");
    await saveDeclarationDraft(businessId, input.year, input.month);
    const transaction = await prisma.$transaction((tx) =>
      bookTaxPayment(tx, {
        businessId,
        userId,
        periodYear: input.year,
        periodMonth: input.month,
        paymentDate: new Date(`${input.paymentDate}T00:00:00.000Z`),
        fromAccount: input.fromAccount,
        bookedTax: payload.totals.bookedTax,
        bookedContributions: payload.totals.bookedContrib,
        amountToPay: payload.totals.toPay
      })
    );
    return NextResponse.json(
      { transactionId: transaction.id, verificationNumber: transaction.verificationNumber, amount: payload.totals.toPay },
      { status: 201 }
    );
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
