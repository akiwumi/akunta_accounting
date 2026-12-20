// Everything the /billing page shows, gathered server-side. Stripe is asked
// for the live details (card, invoices, next charge). When Stripe is not set
// up, or does not answer, the page still shows the plan from the database.

import type Stripe from "stripe";

import { prisma } from "@/lib/db";
import { getPlanUsage, priceWithVat, type PlanUsage } from "@/lib/billing/plans";
import { getStripe, isStripeConfigured, priceIdFor, taxSetup } from "@/lib/billing/stripe";

export type InvoiceSummary = {
  id: string;
  number: string | null;
  date: Date;
  periodLabel: { start: Date; end: Date } | null;
  currency: string;
  /** Amounts in major units (kronor). */
  exVat: number;
  vat: number;
  total: number;
  /** Effective moms rate in percent, rounded, or null when there is no moms. */
  vatPercent: number | null;
  status: "paid" | "open" | "void" | "uncollectible";
  pdfUrl: string | null;
  hostedUrl: string | null;
};

export type PaymentMethodSummary =
  | { kind: "card"; brand: string; last4: string; expMonth: number; expYear: number }
  | { kind: "other"; type: string };

export type NextCharge = {
  date: Date;
  currency: string;
  exVat: number;
  vat: number;
  total: number;
  /** Worked out from the plan price because Stripe could not be asked. */
  estimated: boolean;
};

export type BillingOverview = {
  stripeConfigured: boolean;
  /** Prices are set up for checkout. */
  canCheckout: { month: boolean; year: boolean };
  /** Stripe is configured but a request failed. */
  stripeUnavailable: boolean;
  /** Stripe is set up without any way to add moms. */
  taxMissing: boolean;
  hasCustomer: boolean;
  usage: PlanUsage;
  nextCharge: NextCharge | null;
  paymentMethod: PaymentMethodSummary | null;
  invoices: InvoiceSummary[];
};

const minor = (amount: number | null | undefined) => (amount ?? 0) / 100;

/** Pure: a Stripe invoice as the page shows it, with moms separated out. */
export const summariseInvoice = (invoice: Stripe.Invoice): InvoiceSummary | null => {
  if (!invoice.id || invoice.status === "draft" || invoice.status == null) return null;
  const total = minor(invoice.total);
  const taxFromLines = (invoice.total_taxes ?? []).reduce((sum, tax) => sum + tax.amount, 0);
  const exVatMinor =
    invoice.total_excluding_tax ?? (invoice.total_taxes ? invoice.total - taxFromLines : invoice.total);
  const exVat = minor(exVatMinor);
  const vat = Math.round((total - exVat) * 100) / 100;
  const line = invoice.lines?.data?.[0];
  return {
    id: invoice.id,
    number: invoice.number,
    date: new Date((invoice.status_transitions?.finalized_at ?? invoice.created) * 1000),
    periodLabel: line?.period ? { start: new Date(line.period.start * 1000), end: new Date(line.period.end * 1000) } : null,
    currency: invoice.currency.toUpperCase(),
    exVat,
    vat,
    total,
    vatPercent: exVat > 0 && vat > 0 ? Math.round((vat / exVat) * 100) : null,
    status: invoice.status,
    pdfUrl: invoice.invoice_pdf ?? null,
    hostedUrl: invoice.hosted_invoice_url ?? null
  };
};

const summarisePaymentMethod = (pm: Stripe.PaymentMethod | string | null | undefined): PaymentMethodSummary | null => {
  if (!pm || typeof pm === "string") return null;
  if (pm.type === "card" && pm.card) {
    return {
      kind: "card",
      brand: pm.card.display_brand ?? pm.card.brand,
      last4: pm.card.last4,
      expMonth: pm.card.exp_month,
      expYear: pm.card.exp_year
    };
  }
  return { kind: "other", type: pm.type };
};

/** Next charge from the plan price, for when Stripe cannot be asked. */
export const estimateNextCharge = (usage: PlanUsage): NextCharge | null => {
  const { status } = usage;
  if (!status.hasStripeSubscription || status.cancelAtPeriodEnd) return null;
  if (status.state !== "active" && status.state !== "trial" && status.state !== "past_due") return null;
  const date = status.state === "trial" ? status.trialEndsAt : status.periodEndsAt;
  if (!date) return null;
  const amount = priceWithVat(status.plan.price[status.interval ?? "month"]);
  return { date, currency: status.plan.currency, ...amount, estimated: true };
};

export const getBillingOverview = async (businessId: string, now: Date = new Date()): Promise<BillingOverview> => {
  const [usage, row] = await Promise.all([
    getPlanUsage(businessId, now),
    prisma.subscription.findUnique({ where: { businessId } })
  ]);
  const stripeConfigured = isStripeConfigured();
  const tax = taxSetup();

  const overview: BillingOverview = {
    stripeConfigured,
    canCheckout: { month: stripeConfigured && Boolean(priceIdFor("month")), year: stripeConfigured && Boolean(priceIdFor("year")) },
    stripeUnavailable: false,
    taxMissing: stripeConfigured && !tax.taxRateId && !tax.automatic,
    hasCustomer: Boolean(row?.stripeCustomerId),
    usage,
    nextCharge: estimateNextCharge(usage),
    paymentMethod: null,
    invoices: []
  };

  const stripe = getStripe();
  if (!stripe || !row?.stripeCustomerId) return overview;
  const customerId = row.stripeCustomerId;

  const failed = () => {
    overview.stripeUnavailable = true;
  };

  const [subscription, customer, invoices] = await Promise.all([
    row.stripeSubscriptionId
      ? stripe.subscriptions.retrieve(row.stripeSubscriptionId, { expand: ["default_payment_method"] }).catch(() => {
          failed();
          return null;
        })
      : Promise.resolve(null),
    stripe.customers.retrieve(customerId, { expand: ["invoice_settings.default_payment_method"] }).catch(() => {
      failed();
      return null;
    }),
    stripe.invoices.list({ customer: customerId, limit: 24 }).catch(() => {
      failed();
      return null;
    })
  ]);

  const customerPm = customer && !customer.deleted ? customer.invoice_settings?.default_payment_method : null;
  overview.paymentMethod =
    summarisePaymentMethod(subscription?.default_payment_method) ?? summarisePaymentMethod(customerPm);

  overview.invoices = (invoices?.data ?? [])
    .map(summariseInvoice)
    .filter((invoice): invoice is InvoiceSummary => invoice !== null);

  const live = subscription && ["trialing", "active", "past_due"].includes(subscription.status);
  if (live && !subscription.cancel_at_period_end && !subscription.cancel_at) {
    try {
      const preview = await stripe.invoices.createPreview({ customer: customerId, subscription: subscription.id });
      const summary = summariseInvoice({ ...preview, id: preview.id ?? "upcoming", status: "open" } as Stripe.Invoice);
      const date = preview.next_payment_attempt ?? preview.period_end;
      if (summary && date) {
        overview.nextCharge = {
          date: new Date(date * 1000),
          currency: summary.currency,
          exVat: summary.exVat,
          vat: summary.vat,
          total: summary.total,
          estimated: false
        };
      }
    } catch {
      failed();
    }
  }

  return overview;
};
