export const dynamic = "force-dynamic";

import { BillingActions } from "@/components/billing/BillingActions";
import { getBillingOverview } from "@/lib/billing/overview";
import { billingCopy } from "@/lib/billing/messages";
import { priceWithVat } from "@/lib/billing/plans";
import { ensureBusiness, getBusinessAccess } from "@/lib/data/business";
import { formatMoney } from "@/lib/data/format";
import { getRequestLocale } from "@/lib/i18n/locale";

type SearchParams = Promise<{ checkout?: string; portal?: string }>;

export default async function BillingPage({ searchParams }: { searchParams: SearchParams }) {
  const locale = await getRequestLocale();
  const sv = locale === "sv";
  const copy = billingCopy(locale);
  const intlLocale = sv ? "sv-SE" : "en-GB";
  const money = (value: number, currency = "SEK") => formatMoney(value, currency, intlLocale);
  const date = (value: Date) =>
    new Intl.DateTimeFormat(intlLocale, { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Stockholm" }).format(value);
  const shortDate = (value: Date) => value.toISOString().slice(0, 10);

  const business = await ensureBusiness();
  const access = await getBusinessAccess();

  if (!access.isOwner) {
    return (
      <section className="page">
        <h1 className="title">{copy.title}</h1>
        <p className="subtitle" style={{ maxWidth: "70ch" }}>{copy.ownerOnly}</p>
      </section>
    );
  }

  const params = await searchParams;
  const overview = await getBillingOverview(business.id);
  const { status } = overview.usage;
  const plan = status.plan;

  const monthPrice = priceWithVat(plan.price.month);
  const yearPrice = priceWithVat(plan.price.year);
  const prices = {
    month: copy.priceLine(money(monthPrice.exVat), money(monthPrice.total), copy.perMonth),
    year: copy.priceLine(money(yearPrice.exVat), money(yearPrice.total), copy.perYear)
  };

  const stateLine = (() => {
    switch (status.state) {
      case "trial":
        if (status.hasStripeSubscription && status.trialEndsAt) return copy.trialWithCard(date(status.trialEndsAt));
        return copy.trialNoCard;
      case "cancelling":
        return status.periodEndsAt ? copy.endsOn(date(status.periodEndsAt)) : copy.cancelHelp;
      case "active":
        return status.periodEndsAt ? copy.renewsOn(date(status.periodEndsAt)) : null;
      case "past_due":
        return copy.pastDue;
      case "expired":
        return copy.expired;
      case "none":
        return copy.none;
    }
  })();

  // A trial cancelled before it ends shows as a trial that will not renew.
  const trialCancelled = status.state === "trial" && status.cancelAtPeriodEnd;

  const dl = { display: "grid", gridTemplateColumns: "minmax(10rem, max-content) 1fr", gap: "10px 24px", margin: 0 } as const;
  const dt = { color: "var(--muted)" } as const;
  const dd = { margin: 0 } as const;
  const num = { textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" } as const;

  return (
    <section className="page">
      <h1 className="title">{copy.title}</h1>
      <p className="subtitle">{copy.subtitle}</p>

      {params.checkout === "success" ? <p className="note" role="status">{copy.checkoutSuccess}</p> : null}
      {params.checkout === "cancelled" ? <p className="note" role="status">{copy.checkoutCancelled}</p> : null}
      {!overview.stripeConfigured ? <p className="note" role="status">{copy.notConfigured}</p> : null}
      {overview.stripeUnavailable ? <p className="note" role="status">{copy.stripeUnavailable}</p> : null}
      {overview.taxMissing ? (
        <p className="note" role="alert" style={{ color: "var(--warn)" }}>{copy.taxMissing}</p>
      ) : null}

      <article className="card stack" id="plan" style={{ padding: 24 }}>
        <dl style={dl}>
          <dt style={dt}>{copy.plan}</dt>
          <dd style={dd}>
            <strong>{plan.name}</strong>
            {status.interval ? ` · ${copy.interval[status.interval]}` : null}
            <span className="note" style={{ display: "block" }}>
              {status.interval === "year" ? prices.year : prices.month}
            </span>
          </dd>

          <dt style={dt}>{copy.status}</dt>
          <dd style={dd}>
            <span className={`badge${status.state === "past_due" || status.state === "expired" || status.state === "none" ? " warn" : status.state === "active" ? " good" : ""}`}>
              {trialCancelled ? copy.states.cancelling : copy.states[status.state]}
            </span>
            {status.state === "trial" && status.trialDaysLeft !== null ? (
              <span className="note"> {copy.trialDaysLeft(status.trialDaysLeft)}</span>
            ) : null}
            {stateLine ? <span className="note" style={{ display: "block", marginTop: 6, maxWidth: "70ch" }}>{trialCancelled && status.trialEndsAt ? copy.endsOn(date(status.trialEndsAt)) : stateLine}</span> : null}
          </dd>

          <dt style={dt}>{copy.nextCharge}</dt>
          <dd style={dd}>
            {overview.nextCharge ? (
              <>
                {date(overview.nextCharge.date)}: <strong>{money(overview.nextCharge.total, overview.nextCharge.currency)}</strong>{" "}
                <span className="note">
                  ({money(overview.nextCharge.exVat, overview.nextCharge.currency)} {copy.exVat} + {money(overview.nextCharge.vat, overview.nextCharge.currency)} moms)
                </span>
                {overview.nextCharge.estimated ? <span className="note" style={{ display: "block" }}>{copy.estimated}</span> : null}
              </>
            ) : (
              <span className="note">{copy.nextChargeNone}</span>
            )}
          </dd>

          <dt style={dt}>{copy.paymentMethod}</dt>
          <dd style={dd}>
            {overview.paymentMethod?.kind === "card"
              ? copy.cardLine(
                  overview.paymentMethod.brand.charAt(0).toUpperCase() + overview.paymentMethod.brand.slice(1),
                  overview.paymentMethod.last4,
                  overview.paymentMethod.expMonth,
                  overview.paymentMethod.expYear
                )
              : overview.paymentMethod?.kind === "other"
                ? copy.otherMethod(overview.paymentMethod.type)
                : <span className="note">{copy.noPaymentMethod}</span>}
          </dd>
        </dl>
      </article>

      <article className="card stack" id="change" style={{ padding: 24 }}>
        <h2 style={{ margin: 0 }}>{copy.actions}</h2>
        <BillingActions
          locale={locale}
          state={status.state}
          hasStripeSubscription={status.hasStripeSubscription}
          hasCustomer={overview.hasCustomer}
          interval={status.interval}
          cancelAtPeriodEnd={status.cancelAtPeriodEnd}
          stripeConfigured={overview.stripeConfigured}
          canCheckout={overview.canCheckout}
          prices={prices}
        />
        <p className="note" style={{ margin: 0 }}>{copy.booksNote}</p>
      </article>

      <article className="card stack" id="usage" style={{ padding: 24 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 style={{ margin: 0 }}>{copy.usage}</h2>
          <p className="note" style={{ margin: 0 }}>{copy.usageHelp}</p>
        </div>
        <dl style={dl}>
          {overview.usage.items.map((item) => (
            <div key={item.key} style={{ display: "contents" }}>
              <dt style={dt}>{copy.usageLabels[item.key]}</dt>
              <dd style={{ ...dd, fontVariantNumeric: "tabular-nums" }}>
                {item.used.toLocaleString(intlLocale)}
                <span className="note"> / {item.limit === null ? copy.unlimited : item.limit.toLocaleString(intlLocale)}</span>
              </dd>
            </div>
          ))}
        </dl>
      </article>

      <article className="card stack" id="invoices" style={{ padding: 24 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h2 style={{ margin: 0 }}>{copy.invoices}</h2>
          <p className="note" style={{ margin: 0 }}>{copy.invoicesHelp}</p>
        </div>
        {!overview.stripeConfigured ? (
          <p className="note">{copy.invoicesUnavailable}</p>
        ) : overview.invoices.length === 0 ? (
          <p className="note">{copy.invoicesNone}</p>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{copy.columns.number}</th>
                  <th scope="col">{copy.columns.date}</th>
                  <th scope="col" style={{ textAlign: "right" }}>{copy.columns.exVat}</th>
                  <th scope="col" style={{ textAlign: "right" }}>{copy.columns.vat}</th>
                  <th scope="col" style={{ textAlign: "right" }}>{copy.columns.total}</th>
                  <th scope="col">{copy.columns.status}</th>
                  <th scope="col">{copy.columns.pdf}</th>
                </tr>
              </thead>
              <tbody>
                {overview.invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td style={{ fontVariantNumeric: "tabular-nums" }}>{invoice.number ?? "–"}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{shortDate(invoice.date)}</td>
                    <td style={num}>{money(invoice.exVat, invoice.currency)}</td>
                    <td style={num}>
                      {money(invoice.vat, invoice.currency)}
                      {invoice.vatPercent !== null ? <span className="note"> ({invoice.vatPercent} %)</span> : null}
                    </td>
                    <td style={num}><strong>{money(invoice.total, invoice.currency)}</strong></td>
                    <td>
                      <span className={`badge${invoice.status === "paid" ? " good" : invoice.status === "open" ? " warn" : ""}`}>
                        {copy.invoiceStatus[invoice.status]}
                      </span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {invoice.pdfUrl ? (
                        <a className="textLink" href={invoice.pdfUrl} target="_blank" rel="noopener noreferrer">
                          {copy.download}
                        </a>
                      ) : invoice.hostedUrl ? (
                        <a className="textLink" href={invoice.hostedUrl} target="_blank" rel="noopener noreferrer">
                          {copy.view}
                        </a>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
    </section>
  );
}
