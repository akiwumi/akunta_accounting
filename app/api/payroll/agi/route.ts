import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAuthContext } from "@/lib/auth/context";
import { prisma } from "@/lib/db";
import { buildAgiXml } from "@/lib/payroll/agi-xml";
import { buildDeclaration, saveDeclarationDraft } from "@/lib/payroll/declarations";
import { payrollErrorResponse, readJson } from "@/lib/payroll/http";
import { maskPersonnummer } from "@/lib/payroll/personnummer";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const periodSchema = z.object({
  year: z.coerce.number().int().min(2020).max(2099),
  month: z.coerce.number().int().min(1).max(12)
});

/** GET /api/payroll/agi?year&month: the AGI overview (HU and IU), personnummer masked. */
export async function GET(request: Request) {
  try {
    const { businessId, userId } = await requireAuthContext();
    const params = new URL(request.url).searchParams;
    const { year, month } = periodSchema.parse({ year: params.get("year"), month: params.get("month") });
    const payload = await buildDeclaration(businessId, year, month);
    const [business, user] = await Promise.all([
      prisma.business.findUnique({ where: { id: businessId }, select: { invoiceSenderName: true, invoiceSenderEmail: true, invoiceSenderPhone: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, email: true } })
    ]);
    return NextResponse.json({
      payload: { ...payload, orgNumber: maskPersonnummer(payload.orgNumber), lines: payload.lines.map((line) => ({ ...line, personalNumber: maskPersonnummer(line.personalNumber) })) },
      defaultContact: {
        name: user?.fullName ?? business?.invoiceSenderName ?? "",
        email: business?.invoiceSenderEmail ?? user?.email ?? "",
        phone: business?.invoiceSenderPhone ?? ""
      }
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}

const fileSchema = periodSchema.extend({
  contact: z.object({
    name: z.string().trim().min(1).max(50),
    phone: z.string().trim().min(3).max(20),
    email: z.string().trim().email().max(254)
  })
});

/**
 * POST /api/payroll/agi: the AGI as an XML file to upload at Skatteverket.
 * POST because the body carries the contact person. Not validated by
 * Skatteverket: see lib/payroll/agi-xml.ts.
 */
export async function POST(request: Request) {
  try {
    const { businessId } = await requireAuthContext();
    const { year, month, contact } = fileSchema.parse(await readJson(request));
    const payload = await buildDeclaration(businessId, year, month);
    if (payload.lines.length === 0) {
      return NextResponse.json({ error: "There are no approved or paid salaries in this month." }, { status: 422 });
    }
    await saveDeclarationDraft(businessId, year, month);
    const xml = buildAgiXml(payload, contact);
    const period = `${year}${String(month).padStart(2, "0")}`;
    return new Response(xml, {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Content-Disposition": `attachment; filename="arbetsgivardeklaration-${period}-ej-validerad.xml"`,
        "Cache-Control": "private, no-store"
      }
    });
  } catch (error) {
    return payrollErrorResponse(error);
  }
}
