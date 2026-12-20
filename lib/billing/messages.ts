// All billing copy, Swedish and English. Safe to import from client components.
// House rules: British English, no em dashes and no semicolons.

import type { Locale } from "@/lib/i18n/locale";
import type { BillingState, PlanLimits } from "@/lib/billing/plans";

const en = {
  title: "Billing",
  subtitle: "Your plan, payments and receipts from Akunta. You can change or cancel whenever you like.",
  ownerOnly:
    "Only the owner of the business can see and change the subscription. Everything in the books stays available to you whatever the subscription says.",
  plan: "Plan",
  status: "Status",
  states: {
    trial: "Free trial",
    active: "Active",
    cancelling: "Cancelled, ends at the end of the period",
    past_due: "Payment failed",
    expired: "Ended",
    none: "No subscription"
  } satisfies Record<BillingState, string>,
  trialDaysLeft: (days: number) => (days === 1 ? "1 day left" : `${days} days left`),
  trialEnds: (date: string) => `Trial ends on ${date}`,
  trialNoCard: "No card is needed during the trial. Subscribe whenever you are ready and the days you have left are kept.",
  trialWithCard: (date: string) => `Your first payment is taken on ${date}. Cancel before then and you pay nothing.`,
  endsOn: (date: string) => `Your subscription ends on ${date}. You keep full access until then.`,
  renewsOn: (date: string) => `Renews on ${date}`,
  pastDue:
    "We could not take the last payment. Stripe tries again over the next few days. Update your card to sort it out. Nothing is locked in the meantime.",
  expired:
    "Your subscription has ended. You can still view and export all your books. Subscribe again to add new bookkeeping.",
  none: "Your trial is over. You can still view and export all your books. Subscribe to add new bookkeeping.",
  interval: { month: "Monthly", year: "Annual" },
  perMonth: "per month",
  perYear: "per year",
  exVat: "excl. moms",
  incVat: "incl. moms",
  priceLine: (exVat: string, incVat: string, per: string) => `${exVat} ${per} excl. moms (${incVat} incl. 25% moms)`,
  nextCharge: "Next payment",
  nextChargeNone: "No payment is scheduled.",
  estimated: "Worked out from the plan price.",
  paymentMethod: "Payment method",
  noPaymentMethod: "No card on file.",
  cardLine: (brand: string, last4: string, month: number, year: number) =>
    `${brand} ending ${last4}, expires ${String(month).padStart(2, "0")}/${String(year).slice(-2)}`,
  otherMethod: (type: string) => `Paying by ${type}`,
  usage: "Usage",
  usageHelp: "Everything is included in your plan. These numbers are here so you can see what you use.",
  unlimited: "Unlimited",
  usageLabels: {
    receiptsPerMonth: "Receipts this month",
    invoicesPerMonth: "Invoices this month",
    employees: "Active employees",
    members: "People with access"
  } satisfies Record<keyof PlanLimits, string>,
  invoices: "Invoices from Akunta",
  invoicesHelp: "Akunta's invoices to you. Keep them as verifications for your own bookkeeping.",
  invoicesNone: "No invoices yet.",
  invoicesUnavailable: "Invoices are shown here once payments are set up.",
  columns: {
    number: "Number",
    date: "Date",
    exVat: "Excl. moms",
    vat: "Moms",
    total: "Total",
    status: "Status",
    pdf: "PDF"
  },
  invoiceStatus: { paid: "Paid", open: "Unpaid", void: "Void", uncollectible: "Not collected" },
  download: "Download",
  view: "View",
  actions: "Change your subscription",
  subscribeMonthly: "Subscribe monthly",
  subscribeAnnual: "Subscribe annually",
  annualSaving: "Two months free",
  switchToAnnual: "Switch to annual",
  switchToMonthly: "Switch to monthly",
  updateCard: "Update card",
  cancel: "Cancel subscription",
  cancelHelp: "You keep access until the end of the period you have paid for. Nothing is deleted.",
  resume: "Keep my subscription",
  manage: "Billing details and receipts",
  working: "Opening…",
  checkoutSuccess: "Thank you. Your subscription is being set up and shows here within a minute.",
  checkoutCancelled: "Checkout was cancelled. Nothing was charged.",
  notConfigured:
    "Payments are not set up in this environment, so the plan below comes from the database and the buttons are switched off.",
  stripeUnavailable: "Stripe did not answer just now, so some details are missing. Reload the page to try again.",
  taxMissing:
    "Stripe has no moms set up (STRIPE_TAX_RATE_ID or STRIPE_AUTOMATIC_TAX). Invoices would be sent without 25% moms.",
  booksNote: "Whatever happens to the subscription, you can always view and export your books.",
  errors: {
    generic: "Something went wrong. Nothing was changed. Try again in a moment.",
    badRequest: "That request was not understood.",
    notConfigured: "Payments are not set up in this environment.",
    alreadySubscribed: "You already have a subscription. Change it with the buttons on this page.",
    noCustomer: "There is no billing account yet. Subscribe first.",
    noSubscription: "There is no subscription to change."
  },
  banner: {
    past_due: "We could not take your last payment for Akunta. Update your card to keep things running. Nothing is locked.",
    expired: "Your Akunta subscription has ended. You can still view and export your books.",
    trial_over: "Your free trial is over. You can still view and export your books.",
    trial_ending: (days: number) =>
      days <= 0 ? "Your free trial ends today." : days === 1 ? "Your free trial ends tomorrow." : `Your free trial ends in ${days} days.`,
    ownerAction: "Go to billing",
    askOwner: "Ask the owner of the business to look at billing.",
    dismiss: "Dismiss"
  }
};

type BillingCopy = typeof en;

const sv: BillingCopy = {
  title: "Prenumeration",
  subtitle: "Din plan, dina betalningar och kvitton från Akunta. Du kan ändra eller avsluta när du vill.",
  ownerOnly:
    "Bara företagets ägare kan se och ändra prenumerationen. Allt i bokföringen är tillgängligt för dig oavsett prenumerationen.",
  plan: "Plan",
  status: "Status",
  states: {
    trial: "Gratis provperiod",
    active: "Aktiv",
    cancelling: "Uppsagd, slutar vid periodens slut",
    past_due: "Betalningen misslyckades",
    expired: "Avslutad",
    none: "Ingen prenumeration"
  },
  trialDaysLeft: (days: number) => (days === 1 ? "1 dag kvar" : `${days} dagar kvar`),
  trialEnds: (date: string) => `Provperioden slutar ${date}`,
  trialNoCard: "Du behöver inget kort under provperioden. Prenumerera när du är redo, så behåller du dagarna som är kvar.",
  trialWithCard: (date: string) => `Första betalningen dras ${date}. Avslutar du innan dess betalar du ingenting.`,
  endsOn: (date: string) => `Prenumerationen slutar ${date}. Du har full tillgång fram till dess.`,
  renewsOn: (date: string) => `Förnyas ${date}`,
  pastDue:
    "Vi kunde inte dra den senaste betalningen. Stripe försöker igen de närmaste dagarna. Uppdatera ditt kort så löser det sig. Inget är låst under tiden.",
  expired:
    "Prenumerationen har avslutats. Du kan fortfarande se och exportera all bokföring. Prenumerera igen för att bokföra nytt.",
  none: "Provperioden är slut. Du kan fortfarande se och exportera all bokföring. Prenumerera för att bokföra nytt.",
  interval: { month: "Månadsvis", year: "Årsvis" },
  perMonth: "per månad",
  perYear: "per år",
  exVat: "exkl. moms",
  incVat: "inkl. moms",
  priceLine: (exVat: string, incVat: string, per: string) => `${exVat} ${per} exkl. moms (${incVat} inkl. 25 % moms)`,
  nextCharge: "Nästa betalning",
  nextChargeNone: "Ingen betalning är planerad.",
  estimated: "Uträknat från planens pris.",
  paymentMethod: "Betalsätt",
  noPaymentMethod: "Inget kort registrerat.",
  cardLine: (brand: string, last4: string, month: number, year: number) =>
    `${brand} som slutar på ${last4}, går ut ${String(month).padStart(2, "0")}/${String(year).slice(-2)}`,
  otherMethod: (type: string) => `Betalar med ${type}`,
  usage: "Användning",
  usageHelp: "Allt ingår i din plan. Siffrorna finns här så att du ser vad du använder.",
  unlimited: "Obegränsat",
  usageLabels: {
    receiptsPerMonth: "Kvitton denna månad",
    invoicesPerMonth: "Fakturor denna månad",
    employees: "Aktiva anställda",
    members: "Personer med åtkomst"
  },
  invoices: "Fakturor från Akunta",
  invoicesHelp: "Akuntas fakturor till dig. Spara dem som verifikationer i din egen bokföring.",
  invoicesNone: "Inga fakturor ännu.",
  invoicesUnavailable: "Fakturor visas här när betalningar är uppsatta.",
  columns: {
    number: "Nummer",
    date: "Datum",
    exVat: "Exkl. moms",
    vat: "Moms",
    total: "Totalt",
    status: "Status",
    pdf: "PDF"
  },
  invoiceStatus: { paid: "Betald", open: "Obetald", void: "Makulerad", uncollectible: "Ej indriven" },
  download: "Ladda ner",
  view: "Visa",
  actions: "Ändra prenumerationen",
  subscribeMonthly: "Prenumerera månadsvis",
  subscribeAnnual: "Prenumerera årsvis",
  annualSaving: "Två månader gratis",
  switchToAnnual: "Byt till årsvis",
  switchToMonthly: "Byt till månadsvis",
  updateCard: "Uppdatera kort",
  cancel: "Avsluta prenumerationen",
  cancelHelp: "Du har tillgång till slutet av perioden du har betalat för. Inget raderas.",
  resume: "Behåll prenumerationen",
  manage: "Faktureringsuppgifter och kvitton",
  working: "Öppnar…",
  checkoutSuccess: "Tack. Prenumerationen ställs in och syns här inom en minut.",
  checkoutCancelled: "Betalningen avbröts. Inget har dragits.",
  notConfigured:
    "Betalningar är inte uppsatta i den här miljön, så planen nedan kommer från databasen och knapparna är avstängda.",
  stripeUnavailable: "Stripe svarade inte just nu, så vissa uppgifter saknas. Ladda om sidan för att försöka igen.",
  taxMissing:
    "Stripe har ingen moms inställd (STRIPE_TAX_RATE_ID eller STRIPE_AUTOMATIC_TAX). Fakturor skulle skickas utan 25 % moms.",
  booksNote: "Vad som än händer med prenumerationen kan du alltid se och exportera din bokföring.",
  errors: {
    generic: "Något gick fel. Inget ändrades. Försök igen om en stund.",
    badRequest: "Begäran gick inte att tolka.",
    notConfigured: "Betalningar är inte uppsatta i den här miljön.",
    alreadySubscribed: "Du har redan en prenumeration. Ändra den med knapparna på den här sidan.",
    noCustomer: "Det finns inget faktureringskonto ännu. Prenumerera först.",
    noSubscription: "Det finns ingen prenumeration att ändra."
  },
  banner: {
    past_due: "Vi kunde inte dra din senaste betalning för Akunta. Uppdatera ditt kort så fortsätter allt som vanligt. Inget är låst.",
    expired: "Din prenumeration på Akunta har avslutats. Du kan fortfarande se och exportera din bokföring.",
    trial_over: "Din gratis provperiod är slut. Du kan fortfarande se och exportera din bokföring.",
    trial_ending: (days: number) =>
      days <= 0 ? "Din provperiod slutar i dag." : days === 1 ? "Din provperiod slutar i morgon." : `Din provperiod slutar om ${days} dagar.`,
    ownerAction: "Till prenumerationen",
    askOwner: "Be företagets ägare att titta på prenumerationen.",
    dismiss: "Stäng"
  }
};

export const billingCopy = (locale: Locale | string | null | undefined): BillingCopy => (locale === "sv" ? sv : en);
export type { BillingCopy };
