export const dynamic = "force-dynamic";

import { ReconciliationWorkspace } from "@/components/reconciliation/ReconciliationWorkspace";
import { ensureBusiness, getBusinessAccess } from "@/lib/data/business";
import { prisma } from "@/lib/db";
import { getRequestLocale } from "@/lib/i18n/locale";
import { isForbiddenCounterAccount } from "@/lib/reconciliation/choices";
import { loadWorkspace } from "@/lib/reconciliation/workspace";
import { swedishToday } from "@/lib/tax/vat-periods";

export default async function ReconciliationPage() {
  const locale = await getRequestLocale();
  const sv = locale === "sv";
  const copy = sv
    ? {
        title: "Bankavstämning",
        subtitle:
          "Här kontrollerar du att allt som har hänt på företagskontot också finns i bokföringen. Hämta kontoutdraget från banken, gå igenom raderna med hjälp av förslagen och jämför till sist saldot med bankkontot 1930."
      }
    : {
        title: "Bank reconciliation",
        subtitle:
          "Here you check that everything that happened on the business account is also in your books. Import the statement from your bank, go through the lines with the help of the suggestions, and finally compare the balance with the bank account 1930."
      };

  const business = await ensureBusiness();
  const [access, workspace, accounts] = await Promise.all([
    getBusinessAccess(),
    loadWorkspace(business.id),
    prisma.account.findMany({
      where: { businessId: business.id, isActive: true },
      select: { code: true, name: true, type: true },
      orderBy: { code: "asc" }
    })
  ]);

  return (
    <section className="page">
      <h1 className="title">{copy.title}</h1>
      <p className="subtitle" style={{ maxWidth: "80ch" }}>{copy.subtitle}</p>
      <ReconciliationWorkspace
        locale={locale}
        workspace={workspace}
        canWrite={access.canWrite}
        accounts={accounts.filter((account) => !isForbiddenCounterAccount(account.code))}
        today={swedishToday()}
      />
    </section>
  );
}
