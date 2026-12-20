"use client";

import { formatMoney } from "@/lib/data/format";
import { type LineItemDraft, rotRutDraftLines } from "@/lib/invoices/drafts";
import {
  computeRotRut,
  equalRotRutShares,
  parseOrgNumber,
  parsePersonnummer,
  ROT_RUT_MAX_BUYERS,
  rotRutErrorText,
  rotRutRateFor,
  rotRutRuleFor,
  type RotRutType
} from "@/lib/invoices/rotrut";
import { type Locale } from "@/lib/i18n/locale";

/** One buyer as typed. */
export type RotRutBuyerDraft = {
  key: string;
  name: string;
  personnummer: string;
  /** Percent as typed. Empty for everyone: an equal split. */
  share: string;
  /** What the buyer has left this year according to Skatteverket's e-service, as typed. Empty: not known. */
  allowanceLeft: string;
};

/** What the invoice form holds for ROT/RUT while the user is typing. */
export type RotRutDraft = {
  type: RotRutType;
  buyers: RotRutBuyerDraft[];
  housing: "property" | "apartment";
  propertyDesignation: string;
  brfOrgNumber: string;
  apartmentNumber: string;
  subcontractor: boolean;
  staffingAgency: boolean;
};

let buyerKey = 0;
const newBuyer = (): RotRutBuyerDraft => {
  buyerKey += 1;
  return { key: `buyer-${buyerKey}`, name: "", personnummer: "", share: "", allowanceLeft: "" };
};

export const emptyRotRutDraft = (): RotRutDraft => ({
  type: "ROT",
  buyers: [newBuyer()],
  housing: "property",
  propertyDesignation: "",
  brfOrgNumber: "",
  apartmentNumber: "",
  subcontractor: false,
  staffingAgency: false
});

const toNumber = (value: string) => {
  const parsed = Number(value.replace(/\s+/g, "").replace(",", "."));
  return value.trim() && Number.isFinite(parsed) ? parsed : null;
};

/** The shares in use: as typed, or equal when none is typed. */
export const rotRutDraftShares = (draft: RotRutDraft): number[] => {
  const typed = draft.buyers.map((buyer) => toNumber(buyer.share));
  return typed.every((share) => share === null) ? equalRotRutShares(draft.buyers.length) : typed.map((share) => share ?? 0);
};

/** The reduction as the form shows it. The server also subtracts what this business has already requested for each person this year. */
export const rotRutDraftComputation = (draft: RotRutDraft, items: LineItemDraft[], issueDate: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(issueDate) ? issueDate : new Date().toISOString().slice(0, 10);
  const shares = rotRutDraftShares(draft);
  return computeRotRut({
    type: draft.type,
    date,
    lines: rotRutDraftLines(items, draft.type),
    buyers: draft.buyers.map((buyer, index) => ({ share: shares[index], capLeft: toNumber(buyer.allowanceLeft) }))
  });
};

/** The ROT/RUT part of the invoice request body. */
export const rotRutPayload = (draft: RotRutDraft) => {
  const sharesTyped = draft.buyers.some((buyer) => buyer.share.trim());
  return {
    type: draft.type,
    buyers: draft.buyers.map((buyer) => ({
      ...(buyer.name.trim() ? { name: buyer.name.trim() } : {}),
      personnummer: buyer.personnummer.trim(),
      ...(sharesTyped ? { share: toNumber(buyer.share) ?? 0 } : {}),
      ...(toNumber(buyer.allowanceLeft) !== null ? { allowanceLeft: toNumber(buyer.allowanceLeft) } : {})
    })),
    ...(draft.type === "ROT"
      ? draft.housing === "apartment"
        ? { housing: "apartment" as const, brfOrgNumber: draft.brfOrgNumber.trim(), apartmentNumber: draft.apartmentNumber.trim() }
        : { housing: "property" as const, propertyDesignation: draft.propertyDesignation.trim() }
      : {}),
    subcontractor: draft.subcontractor,
    staffingAgency: draft.staffingAgency
  };
};

type RotRutFormProps = {
  locale: Locale;
  /** Null: the customer gets neither. */
  value: RotRutDraft | null;
  onChange: (value: RotRutDraft | null) => void;
  /** False: the business is not approved for F-skatt, so the question is not asked. */
  fSkatt: boolean;
  /** True: fakturametoden, where the whole invoice is booked on the invoice date. */
  accrual: boolean;
  currency: string;
  /** Switches the invoice to Swedish kronor. */
  onUseSek?: () => void;
  /** The customer's name, used for the first buyer when no name is typed. */
  customerName?: string;
  /** False: a read-only member, who sees nothing to fill in. */
  canWrite?: boolean;
  issueDate: string;
  dueDate: string;
  items: LineItemDraft[];
};

/**
 * "Does the customer get ROT or RUT on this invoice?" and, when the answer
 * is yes, the buyers' details and what everyone pays, worked out live.
 */
export const RotRutForm = ({
  locale,
  value,
  onChange,
  fSkatt,
  accrual,
  currency,
  onUseSek,
  customerName,
  canWrite = true,
  issueDate,
  dueDate,
  items
}: RotRutFormProps) => {
  const sv = locale === "sv";
  const numberLocale = sv ? "sv-SE" : "en-GB";
  const money = (amount: number) => formatMoney(amount, "SEK", numberLocale);

  if (!fSkatt || !canWrite) return null;

  const copy = sv
    ? {
        question: "Kunden får rot- eller rutavdrag på den här fakturan",
        currencyTitle: "Rot och rut fungerar bara i svenska kronor",
        currency: (code: string) =>
          `Fakturan är i ${code}. Skatteverket betalar ut avdraget i kronor och alla belopp i begäran anges i hela kronor, så en faktura med rot eller rut måste vara i SEK.`,
        useSek: "Byt fakturan till SEK",
        accrual:
          "Fakturametoden: hela fakturan, även momsen i Skatteverkets del, bokförs på fakturadatumet. Skatteverkets del ligger på konto 1513 tills utbetalningen kommer.",
        which: "Vilket avdrag?",
        rot: "Rot: reparation, ombyggnad, tillbyggnad",
        rut: "Rut: städning, trädgård, flytt och andra hushållsnära tjänster",
        buyers: "Köpare",
        buyersHint:
          "Den eller de som ska få avdraget. Bor och äger flera personer bostaden kan de dela på avdraget, var och en med sin del och sitt eget tak för året.",
        buyer: (n: number) => `Köpare ${n}`,
        name: "Namn",
        personnummer: "Personnummer",
        share: "Andel, %",
        allowance: "Kvar av årets avdrag (frivilligt)",
        allowanceHint: 'Det personen har kvar enligt Skatteverkets e-tjänst "Mina skattereduktioner". Lämna tomt om du inte vet.',
        addBuyer: "Lägg till en köpare till",
        removeBuyer: "Ta bort",
        sharesSum: (sum: string) => `Andelarna blir ${sum} %. De måste bli 100 % tillsammans.`,
        personHint: "Personnummer skrivs på fakturan och i begäran till Skatteverket, och visas inte i listor.",
        home: "Var utfördes arbetet?",
        house: "Hus eller ägarlägenhet",
        flat: "Bostadsrätt",
        designation: "Fastighetsbeteckning",
        designationHint: "Till exempel Sollentuna Eken 12. Kunden hittar den i sitt lagfartsbevis eller hos Lantmäteriet.",
        brf: "Bostadsrättsföreningens organisationsnummer",
        apartment: "Lägenhetsnummer",
        apartmentHint: "Föreningens nummer på lägenheten, vanligen fyra siffror.",
        helpers: "Skatteverket frågar efter det här från 1 januari 2027:",
        subcontractor: "Jag anlitade en underentreprenör för arbetet",
        staffing: "Jag anlitade ett bemanningsföretag för arbetet",
        total: "Fakturan totalt",
        labour: "Varav arbete (inkl. moms)",
        reduction: (percent: number) => `Skattereduktion, ${percent} % av arbetet`,
        perBuyer: (name: string, amount: string) => `${name}: ${amount}`,
        capped: "begränsat av årets tak",
        customerPays: "Kunden betalar",
        youRequest: "Du begär från Skatteverket",
        noLabour: "Ingen rad är markerad som arbete ännu, så det blir inget avdrag.",
        cap: (word: string, cap: string, total: string) =>
          `En person kan få högst ${cap} i ${word}avdrag per år, och rot och rut tillsammans högst ${total}. Akunta räknar bort det du redan har begärt för samma person i år, men ser inte vad personen har fått av andra företag. Fråga kunden och skriv in det som är kvar. Betalar Skatteverket ut mindre än du begär får kunden betala mellanskillnaden till dig.`,
        steps:
          "Så går det till: kunden betalar sin del elektroniskt (inte kontant). När betalningen är registrerad här hämtar du en fil, med en rad per köpare, och skickar in begäran i Skatteverkets e-tjänst. Akunta visar när och hur.",
        rateChange: (issue: number, due: number) =>
          `Obs: avdraget är ${issue} % för betalningar på fakturadatumet men ${due} % på förfallodatumet. Det är dagen kunden betalar som avgör.`
      }
    : {
        question: "The customer gets ROT or RUT on this invoice",
        currencyTitle: "ROT and RUT only work in Swedish kronor",
        currency: (code: string) =>
          `This invoice is in ${code}. Skatteverket pays the reduction in kronor and every amount in the request is in whole kronor, so an invoice with ROT or RUT must be in SEK.`,
        useSek: "Change the invoice to SEK",
        accrual:
          "Invoice method (fakturametoden): the whole invoice, including the VAT in Skatteverket's part, is booked on the invoice date. Skatteverket's part stays on account 1513 until the payout arrives.",
        which: "Which reduction?",
        rot: "ROT: repairs, conversion, extension",
        rut: "RUT: cleaning, gardening, moving and other household services",
        buyers: "Buyers",
        buyersHint:
          "The person or people who get the reduction. When several people own and live in the home they can share it, each with their own part and their own yearly cap.",
        buyer: (n: number) => `Buyer ${n}`,
        name: "Name",
        personnummer: "Personnummer",
        share: "Share, %",
        allowance: "Left of this year's reduction (optional)",
        allowanceHint: 'What the person has left according to Skatteverket\'s e-service "Mina skattereduktioner". Leave it empty if you do not know.',
        addBuyer: "Add another buyer",
        removeBuyer: "Remove",
        sharesSum: (sum: string) => `The shares add up to ${sum} %. They must add up to 100 %.`,
        personHint: "Personnummer are printed on the invoice and in the request to Skatteverket, and not shown in lists.",
        home: "Where was the work done?",
        house: "House or owner-occupied flat",
        flat: "Flat in a housing society (bostadsrätt)",
        designation: "Property designation (fastighetsbeteckning)",
        designationHint: "For example Sollentuna Eken 12. The customer finds it in the title deed or at Lantmäteriet.",
        brf: "The housing society's organisation number",
        apartment: "Apartment number",
        apartmentHint: "The society's number for the flat, usually four digits.",
        helpers: "Skatteverket asks for this from 1 January 2027:",
        subcontractor: "I used a subcontractor for the work",
        staffing: "I used a staffing agency for the work",
        total: "Invoice total",
        labour: "Of which labour (incl. VAT)",
        reduction: (percent: number) => `Tax reduction, ${percent} % of the labour`,
        perBuyer: (name: string, amount: string) => `${name}: ${amount}`,
        capped: "limited by the yearly cap",
        customerPays: "The customer pays",
        youRequest: "You request from Skatteverket",
        noLabour: "No line is marked as labour yet, so there is no reduction.",
        cap: (word: string, cap: string, total: string) =>
          `One person can get at most ${cap} in ${word} per year, and ROT and RUT together at most ${total}. Akunta subtracts what you have already requested for the same person this year, but cannot see what they got from other businesses. Ask the customer and enter what is left. If Skatteverket pays less than you request, the customer pays you the difference.`,
        steps:
          "How it works: the customer pays their part electronically (not in cash). Once the payment is registered here you download a file, with one entry per buyer, and send the request in Skatteverket's e-service. Akunta shows you when and how.",
        rateChange: (issue: number, due: number) =>
          `Note: the reduction is ${issue} % for payments on the invoice date but ${due} % on the due date. The day the customer pays decides.`
      };

  const toggle = (
    <label>
      <input type="checkbox" checked={value !== null} onChange={(event) => onChange(event.target.checked ? emptyRotRutDraft() : null)} />{" "}
      <strong>{copy.question}</strong>
    </label>
  );
  if (!value) return toggle;

  // Explain instead of refusing: the reason, and the one click that fixes it.
  if (currency !== "SEK") {
    return (
      <div className="stack">
        {toggle}
        <div className="note stack" role="status">
          <strong>{copy.currencyTitle}</strong>
          <span>{copy.currency(currency)}</span>
          {onUseSek && (
            <button type="button" className="secondary" onClick={onUseSek}>
              {copy.useSek}
            </button>
          )}
        </div>
      </div>
    );
  }

  const set = (patch: Partial<RotRutDraft>) => onChange({ ...value, ...patch });
  const setBuyer = (index: number, patch: Partial<RotRutBuyerDraft>) => {
    const buyers = value.buyers.map((buyer, at) => (at === index ? { ...buyer, ...patch } : buyer));
    // Two buyers: typing one share fills in the other.
    if (patch.share !== undefined && buyers.length === 2) {
      const typed = toNumber(patch.share);
      const other = index === 0 ? 1 : 0;
      buyers[other] = { ...buyers[other], share: typed === null ? "" : String(Math.max(0, Math.round((100 - typed) * 100) / 100)) };
    }
    set({ buyers });
  };
  const addBuyer = () => {
    // Shares go back to an equal split; the first buyer keeps the customer's name.
    const buyers = [...value.buyers.map((buyer) => ({ ...buyer, share: "" })), newBuyer()];
    if (!buyers[0].name.trim() && customerName?.trim()) buyers[0] = { ...buyers[0], name: customerName.trim() };
    set({ buyers });
  };
  const removeBuyer = (index: number) => set({ buyers: value.buyers.filter((_buyer, at) => at !== index).map((buyer) => ({ ...buyer, share: "" })) });

  const date = /^\d{4}-\d{2}-\d{2}$/.test(issueDate) ? issueDate : new Date().toISOString().slice(0, 10);
  const result = rotRutDraftComputation(value, items, issueDate);
  const percent = Math.round(result.rate * 100);
  const dueRate = /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? rotRutRateFor(value.type, dueDate) : result.rate;
  const word = value.type === "ROT" ? "rot" : sv ? "rut" : "RUT";
  const several = value.buyers.length > 1;
  const shares = rotRutDraftShares(value);
  const shareSum = Math.round(shares.reduce((sum, share) => sum + share, 0) * 100) / 100;

  // Problems are shown as soon as something has been typed, never on an empty field.
  const personError = (input: string) => {
    const person = input.trim() ? parsePersonnummer(input) : null;
    return person && !person.ok ? rotRutErrorText(`personnummer_${person.reason}`, sv ? "sv" : "en") : null;
  };
  const brf = value.brfOrgNumber.trim() ? parseOrgNumber(value.brfOrgNumber) : null;
  const brfError = brf && !brf.ok ? rotRutErrorText("brf_org_number", sv ? "sv" : "en") : null;
  const buyerLabel = (index: number) => value.buyers[index].name.trim() || copy.buyer(index + 1);

  return (
    <div className="stack">
      {toggle}
      {accrual && <p className="note">{copy.accrual}</p>}

      <fieldset className="stack" style={{ border: "none", padding: 0, margin: 0 }}>
        <legend className="label" style={{ padding: 0, marginBottom: 6 }}>
          {copy.which}
        </legend>
        <label>
          <input type="radio" name="rot-rut-type" checked={value.type === "ROT"} onChange={() => set({ type: "ROT" })} /> {copy.rot}
        </label>
        <label>
          <input type="radio" name="rot-rut-type" checked={value.type === "RUT"} onChange={() => set({ type: "RUT" })} /> {copy.rut}
        </label>
      </fieldset>

      <fieldset className="stack" style={{ border: "none", padding: 0, margin: 0 }}>
        <legend className="label" style={{ padding: 0, marginBottom: 6 }}>
          {copy.buyers}
        </legend>
        <p className="note">{copy.buyersHint}</p>
        {value.buyers.map((buyer, index) => {
          const error = personError(buyer.personnummer);
          const part = result.buyers[index];
          return (
            <div key={buyer.key} className="stack" style={{ gap: 6 }}>
              {several && <strong>{copy.buyer(index + 1)}</strong>}
              <div className="row">
                {(several || buyer.name) && (
                  <label className="stack">
                    {copy.name}
                    <input
                      value={buyer.name}
                      onChange={(event) => setBuyer(index, { name: event.target.value })}
                      maxLength={120}
                      autoComplete="off"
                      required={several}
                    />
                  </label>
                )}
                <label className="stack">
                  {copy.personnummer}
                  <input
                    value={buyer.personnummer}
                    onChange={(event) => setBuyer(index, { personnummer: event.target.value })}
                    placeholder={sv ? "ÅÅÅÅMMDD-XXXX" : "YYYYMMDD-XXXX"}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={13}
                    aria-invalid={Boolean(error)}
                    required
                  />
                </label>
                {several && (
                  <label className="stack">
                    {copy.share}
                    <input
                      value={buyer.share}
                      onChange={(event) => setBuyer(index, { share: event.target.value })}
                      placeholder={String(shares[index])}
                      inputMode="decimal"
                      maxLength={6}
                    />
                  </label>
                )}
                <label className="stack">
                  {copy.allowance}
                  <input
                    value={buyer.allowanceLeft}
                    onChange={(event) => setBuyer(index, { allowanceLeft: event.target.value })}
                    inputMode="numeric"
                    maxLength={9}
                  />
                </label>
              </div>
              {error && <p className="error">{error}</p>}
              {several && value.buyers.length > 1 && (
                <button type="button" className="secondary" onClick={() => removeBuyer(index)} aria-label={`${copy.removeBuyer} ${buyerLabel(index)}`}>
                  {copy.removeBuyer}
                </button>
              )}
              {several && part && (
                <p className="note" aria-live="polite">
                  {copy.perBuyer(buyerLabel(index), money(part.deduction))}
                  {part.capped ? ` (${copy.capped})` : ""}
                </p>
              )}
            </div>
          );
        })}
        {several && Math.abs(shareSum - 100) > 0.005 && <p className="error">{copy.sharesSum(String(shareSum))}</p>}
        {value.buyers.length < ROT_RUT_MAX_BUYERS && (
          <button type="button" className="secondary" onClick={addBuyer}>
            {copy.addBuyer}
          </button>
        )}
        <p className="note">{copy.allowanceHint}</p>
        <p className="note">{copy.personHint}</p>
      </fieldset>

      {value.type === "ROT" && (
        <>
          <fieldset className="stack" style={{ border: "none", padding: 0, margin: 0 }}>
            <legend className="label" style={{ padding: 0, marginBottom: 6 }}>
              {copy.home}
            </legend>
            <label>
              <input type="radio" name="rot-housing" checked={value.housing === "property"} onChange={() => set({ housing: "property" })} />{" "}
              {copy.house}
            </label>
            <label>
              <input type="radio" name="rot-housing" checked={value.housing === "apartment"} onChange={() => set({ housing: "apartment" })} />{" "}
              {copy.flat}
            </label>
          </fieldset>
          {value.housing === "property" ? (
            <>
              <label className="stack">
                {copy.designation}
                <input
                  value={value.propertyDesignation}
                  onChange={(event) => set({ propertyDesignation: event.target.value })}
                  maxLength={40}
                  required
                />
              </label>
              <p className="note">{copy.designationHint}</p>
            </>
          ) : (
            <>
              <div className="row">
                <label className="stack">
                  {copy.brf}
                  <input
                    value={value.brfOrgNumber}
                    onChange={(event) => set({ brfOrgNumber: event.target.value })}
                    placeholder="769600-1234"
                    inputMode="numeric"
                    maxLength={13}
                    aria-invalid={Boolean(brfError)}
                    required
                  />
                </label>
                <label className="stack">
                  {copy.apartment}
                  <input
                    value={value.apartmentNumber}
                    onChange={(event) => set({ apartmentNumber: event.target.value })}
                    placeholder="1102"
                    maxLength={25}
                    required
                  />
                </label>
              </div>
              {brfError ? <p className="error">{brfError}</p> : <p className="note">{copy.apartmentHint}</p>}
            </>
          )}
        </>
      )}

      <div className="invoiceTotals" aria-live="polite">
        <p>
          {copy.total}: <strong>{money(result.grossAmount)}</strong>
        </p>
        <p>
          {copy.labour}: <strong>{money(result.labourAmount)}</strong>
        </p>
        <p>
          {copy.reduction(percent)}: <strong>{money(-result.deduction)}</strong>
        </p>
        {several &&
          result.buyers.map((part, index) => (
            <p key={value.buyers[index].key}>
              {copy.perBuyer(buyerLabel(index), money(part.deduction))}
              {part.capped ? ` (${copy.capped})` : ""}
            </p>
          ))}
        <p>
          {copy.customerPays}: <strong>{money(result.customerPays)}</strong>
        </p>
        <p>
          {copy.youRequest}: <strong>{money(result.deduction)}</strong>
        </p>
      </div>
      {result.labourAmount <= 0 && <p className="error">{copy.noLabour}</p>}
      {dueRate !== result.rate && <p className="error">{copy.rateChange(percent, Math.round(dueRate * 100))}</p>}
      <p className="note">{copy.cap(word, money(result.cap), money(rotRutRuleFor(date).totalCap))}</p>
      <p className="note">{copy.steps}</p>

      <div className="stack" style={{ gap: 6 }}>
        <p className="note">{copy.helpers}</p>
        <label>
          <input type="checkbox" checked={value.subcontractor} onChange={(event) => set({ subcontractor: event.target.checked })} />{" "}
          {copy.subcontractor}
        </label>
        <label>
          <input type="checkbox" checked={value.staffingAgency} onChange={(event) => set({ staffingAgency: event.target.checked })} />{" "}
          {copy.staffing}
        </label>
      </div>
    </div>
  );
};
