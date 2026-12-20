/**
 * The plain-language choices for booking a bank line that matches nothing.
 *
 * Each choice knows which way the money went, which account it books on and
 * how: "cash" choices are sales and purchases (with VAT) booked through
 * createCashMethodTransaction, "journal" choices are movements without VAT
 * (owner withdrawals, tax account, interest) booked through createJournalEntry.
 *
 * Pure data, safe to import from client components.
 */

export type Flow = "IN" | "OUT";

export type ChoiceId =
  | "sale"
  | "owner_deposit"
  | "tax_refund"
  | "interest_income"
  | "other_in"
  | "purchase"
  | "bank_fee"
  | "owner_withdrawal"
  | "tax_payment"
  | "interest_expense"
  | "other_out";

export type BookingChoice = {
  id: ChoiceId;
  flow: Flow;
  mechanism: "cash" | "journal" | "any";
  /** Account booked against 1930. Null: the user picks one. */
  accountCode: string | null;
  /** VAT rates the user may pick. [0] when there is no VAT. */
  vatRates: number[];
  defaultVatRate: number;
  label: { sv: string; en: string };
  help: { sv: string; en: string };
};

export const VAT_RATES = [0.25, 0.12, 0.06, 0];

export const BOOKING_CHOICES: BookingChoice[] = [
  {
    id: "sale",
    flow: "IN",
    mechanism: "cash",
    accountCode: null,
    vatRates: VAT_RATES,
    defaultVatRate: 0.25,
    label: { sv: "Försäljning", en: "Sale" },
    help: {
      sv: "En kund har betalat för en vara eller tjänst utan att du skickat en faktura i Akunta.",
      en: "A customer paid for goods or a service without an invoice sent from Akunta."
    }
  },
  {
    id: "owner_deposit",
    flow: "IN",
    mechanism: "journal",
    accountCode: "2018",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Egen insättning", en: "Owner deposit" },
    help: {
      sv: "Du har satt in egna pengar på företagets konto.",
      en: "You put your own money into the business account."
    }
  },
  {
    id: "tax_refund",
    flow: "IN",
    mechanism: "journal",
    accountCode: "1630",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Pengar från Skatteverket", en: "Money from Skatteverket" },
    help: {
      sv: "En utbetalning från ditt skattekonto, till exempel momsåterbetalning.",
      en: "A payout from your tax account, for example a VAT refund."
    }
  },
  {
    id: "interest_income",
    flow: "IN",
    mechanism: "journal",
    accountCode: "8310",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Ränta från banken", en: "Interest from the bank" },
    help: { sv: "Ränta som banken har betalat ut.", en: "Interest the bank paid you." }
  },
  {
    id: "other_in",
    flow: "IN",
    mechanism: "any",
    accountCode: null,
    vatRates: VAT_RATES,
    defaultVatRate: 0,
    label: { sv: "Något annat", en: "Something else" },
    help: {
      sv: "Välj själv vilket konto pengarna ska bokas på.",
      en: "Choose the account yourself."
    }
  },
  {
    id: "purchase",
    flow: "OUT",
    mechanism: "cash",
    accountCode: null,
    vatRates: VAT_RATES,
    defaultVatRate: 0.25,
    label: { sv: "Inköp eller kostnad", en: "Purchase or expense" },
    help: {
      sv: "Något du har köpt till företaget. Spara gärna kvittot också.",
      en: "Something you bought for the business. Keep the receipt as well."
    }
  },
  {
    id: "bank_fee",
    flow: "OUT",
    mechanism: "cash",
    accountCode: "6570",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Bankavgift", en: "Bank fee" },
    help: {
      sv: "En avgift som banken har dragit. Bankavgifter har ingen moms.",
      en: "A fee the bank charged. Bank fees carry no VAT."
    }
  },
  {
    id: "owner_withdrawal",
    flow: "OUT",
    mechanism: "journal",
    accountCode: "2013",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Eget uttag", en: "Owner withdrawal" },
    help: {
      sv: "Pengar du har tagit till dig själv eller använt privat. Det är inte en kostnad för företaget.",
      en: "Money you took for yourself or spent privately. It is not a business expense."
    }
  },
  {
    id: "tax_payment",
    flow: "OUT",
    mechanism: "journal",
    accountCode: "1630",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Betalning till Skatteverket", en: "Payment to Skatteverket" },
    help: {
      sv: "Insättning på skattekontot, till exempel F-skatt eller moms.",
      en: "A payment to your tax account, for example F-tax or VAT."
    }
  },
  {
    id: "interest_expense",
    flow: "OUT",
    mechanism: "journal",
    accountCode: "8410",
    vatRates: [0],
    defaultVatRate: 0,
    label: { sv: "Ränta på lån", en: "Loan interest" },
    help: { sv: "Ränta du har betalat på ett lån.", en: "Interest you paid on a loan." }
  },
  {
    id: "other_out",
    flow: "OUT",
    mechanism: "any",
    accountCode: null,
    vatRates: VAT_RATES,
    defaultVatRate: 0,
    label: { sv: "Något annat", en: "Something else" },
    help: {
      sv: "Välj själv vilket konto pengarna ska bokas på.",
      en: "Choose the account yourself."
    }
  }
];

export const choiceById = (id: string): BookingChoice | undefined => BOOKING_CHOICES.find((choice) => choice.id === id);

/** Common accounts for a purchase, in plain words. The first is the default. */
export const PURCHASE_ACCOUNTS: Array<{ code: string; label: { sv: string; en: string } }> = [
  { code: "6540", label: { sv: "Programvara, appar och IT-tjänster", en: "Software, apps and IT services" } },
  { code: "6110", label: { sv: "Kontorsmaterial", en: "Office supplies" } },
  { code: "5410", label: { sv: "Förbrukningsmaterial", en: "Consumables" } },
  { code: "5400", label: { sv: "Verktyg och inventarier under ett halvt prisbasbelopp", en: "Tools and equipment below half a price base amount" } },
  { code: "4000", label: { sv: "Material och varor till kunder", en: "Materials and goods for customers" } },
  { code: "6212", label: { sv: "Mobiltelefon", en: "Mobile phone" } },
  { code: "6230", label: { sv: "Internet", en: "Internet" } },
  { code: "6100", label: { sv: "Marknadsföring och annonser", en: "Marketing and adverts" } },
  { code: "5800", label: { sv: "Resor", en: "Travel" } },
  { code: "5612", label: { sv: "Drivmedel", en: "Fuel" } },
  { code: "5010", label: { sv: "Lokalhyra", en: "Rent for premises" } },
  { code: "6310", label: { sv: "Försäkringar", en: "Insurance" } },
  { code: "6530", label: { sv: "Redovisning och bokföring", en: "Accounting services" } },
  { code: "6560", label: { sv: "Utbildning och kurser", en: "Training and courses" } },
  { code: "6900", label: { sv: "Övriga kostnader", en: "Other expenses" } }
];

/** Income account for a sale at a VAT rate. */
export const saleAccountForVat = (vatRate: number): string => {
  if (vatRate >= 0.25) return "3001";
  if (vatRate >= 0.12) return "3041";
  if (vatRate >= 0.06) return "3046";
  return "3051";
};

/** Accounts a line may never be booked on directly: the bank itself and the VAT accounts. */
export const isForbiddenCounterAccount = (code: string): boolean =>
  code === "1930" || /^26\d\d$/.test(code);

export type GuessedChoice = { choice: ChoiceId; accountCode: string | null; vatRate: number };

/**
 * A first guess from the bank text alone, used when no rule is remembered.
 * Deliberately cautious: only words that leave little doubt.
 */
export const guessChoice = (amount: number, text: string): GuessedChoice => {
  const t = text.toLowerCase();
  if (amount < 0) {
    if (/\b(skatteverket|skattekonto|skv)\b/.test(t)) return { choice: "tax_payment", accountCode: "1630", vatRate: 0 };
    if (/(avgift|bankavg|kontoavg|månadsavg|årsavg|paketavg|kortavg|\bfee\b|\bavg\b)/.test(t)) {
      return { choice: "bank_fee", accountCode: "6570", vatRate: 0 };
    }
    if (/\b(ränta|räntor|interest)\b/.test(t)) return { choice: "interest_expense", accountCode: "8410", vatRate: 0 };
    if (/\b(uttag|bankomat|atm|egen överföring|eget uttag)\b/.test(t)) return { choice: "owner_withdrawal", accountCode: "2013", vatRate: 0 };
    return { choice: "purchase", accountCode: PURCHASE_ACCOUNTS[0].code, vatRate: 0.25 };
  }
  if (/\b(skatteverket|skattekonto|skv)\b/.test(t)) return { choice: "tax_refund", accountCode: "1630", vatRate: 0 };
  if (/\b(ränta|räntor|interest)\b/.test(t)) return { choice: "interest_income", accountCode: "8310", vatRate: 0 };
  if (/\b(insättning|egen insättning|deposit)\b/.test(t)) return { choice: "owner_deposit", accountCode: "2018", vatRate: 0 };
  return { choice: "sale", accountCode: "3001", vatRate: 0.25 };
};
