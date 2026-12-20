/**
 * The AGI as an XML file to upload in Skatteverket's e-service
 * ("Lämna arbetsgivardeklaration", fil).
 *
 * Built after Skatteverket's schema arbetsgivardeklaration_1.1.xsd and
 * arbetsgivardeklaration_component_1.1.xsd (technical description 1.1.18.2)
 * and its example file "Exempelfil_01_Vanliga_lontagare". The elements of an
 * HU and an IU are an xs:all, so their order does not matter.
 *
 * NOT VALIDATED BY SKATTEVERKET. Akunta has not run these files through
 * Skatteverket's test service. Upload them only after checking the preview in
 * the e-service, and file by hand there if the upload is refused.
 */

import { type DeclarationPayload } from "@/lib/payroll/declarations";

const escapeXml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const text50 = (value: string) => escapeXml(value.replace(/\s+/g, " ").trim().slice(0, 50));

export type AgiContact = { name: string; phone: string; email: string };

export class AgiXmlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgiXmlError";
  }
}

const field = (name: string, code: string, value: string | number) =>
  `        <agd:${name} faltkod="${code}">${typeof value === "number" ? String(value) : value}</agd:${name}>`;

export const buildAgiXml = (payload: DeclarationPayload, contact: AgiContact, createdAt: Date = new Date()): string => {
  if (!/^\d{12}$/.test(payload.orgNumber)) {
    throw new AgiXmlError("The employer's personnummer or organisation number is missing or not twelve digits.");
  }
  if (!contact.name.trim() || !contact.phone.trim() || !/.+@.+\..+/.test(contact.email)) {
    throw new AgiXmlError("The AGI file needs a contact person with name, phone and email.");
  }
  const period = `${payload.periodYear}${String(payload.periodMonth).padStart(2, "0")}`;
  const id = payload.orgNumber;
  const created = createdAt.toISOString().slice(0, 19);
  const contactXml = [
    `      <agd:Namn>${text50(contact.name)}</agd:Namn>`,
    `      <agd:Telefon>${escapeXml(contact.phone.trim().slice(0, 20))}</agd:Telefon>`,
    `      <agd:Epostadress>${escapeXml(contact.email.trim())}</agd:Epostadress>`
  ].join("\n");

  const blankett = (body: string) =>
    [
      "  <agd:Blankett>",
      "    <agd:Arendeinformation>",
      `      <agd:Arendeagare>${id}</agd:Arendeagare>`,
      `      <agd:Period>${period}</agd:Period>`,
      "    </agd:Arendeinformation>",
      "    <agd:Blankettinnehall>",
      body,
      "    </agd:Blankettinnehall>",
      "  </agd:Blankett>"
    ].join("\n");

  const hu = blankett(
    [
      "      <agd:HU>",
      "        <agd:ArbetsgivareHUGROUP>",
      `          <agd:AgRegistreradId faltkod="201">${id}</agd:AgRegistreradId>`,
      "        </agd:ArbetsgivareHUGROUP>",
      field("RedovisningsPeriod", "006", period),
      field("SummaArbAvgSlf", "487", payload.totals.totalContrib),
      field("SummaSkatteavdr", "497", payload.totals.totalTax),
      "      </agd:HU>"
    ].join("\n")
  );

  const ius = payload.lines.map((line) => {
    if (!/^\d{12}$/.test(line.personalNumber)) {
      throw new AgiXmlError(`The personnummer for ${line.employeeName} is not valid.`);
    }
    const parts = [
      "      <agd:IU>",
      "        <agd:ArbetsgivareIUGROUP>",
      `          <agd:AgRegistreradId faltkod="201">${id}</agd:AgRegistreradId>`,
      "        </agd:ArbetsgivareIUGROUP>",
      "        <agd:BetalningsmottagareIUGROUP>",
      "          <agd:BetalningsmottagareIDChoice>",
      `            <agd:BetalningsmottagarId faltkod="215">${line.personalNumber}</agd:BetalningsmottagarId>`,
      "          </agd:BetalningsmottagareIDChoice>",
      "        </agd:BetalningsmottagareIUGROUP>",
      field("RedovisningsPeriod", "006", period),
      field("Specifikationsnummer", "570", String(line.specificationNumber).padStart(3, "0"))
    ];
    if (line.workplaceAddress) parts.push(field("ArbetsplatsensGatuadress", "245", text50(line.workplaceAddress)));
    if (line.workplaceCity) parts.push(field("ArbetsplatsensOrt", "246", text50(line.workplaceCity)));
    if (line.cashPay > 0) parts.push(field("KontantErsattningUlagAG", "011", line.cashPay));
    if (line.benefits > 0) parts.push(field("SkatteplOvrigaFormanerUlagAG", "012", line.benefits));
    if (line.sinkTax > 0) parts.push(field("AvdrSkattSINK", "274", line.sinkTax));
    if (line.aSinkTax > 0) parts.push(field("AvdrSkattASINK", "275", line.aSinkTax));
    // 001 is reported even when it is 0, so the IU shows that no tax was withheld.
    if (line.sinkTax === 0 && line.aSinkTax === 0) parts.push(field("AvdrPrelSkatt", "001", line.taxWithheld));
    if (line.mileageAllowance) parts.push(field("Bilersattning", "050", 1));
    if (line.travelAllowance) parts.push(field("Traktamente", "051", 1));
    parts.push("      </agd:IU>");
    return blankett(parts.join("\n"));
  });

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
    "<!-- Skapad av Akunta. Inte validerad av Skatteverket. Kontrollera förhandsgranskningen i e-tjänsten innan du skickar in. -->",
    '<Skatteverket omrade="Arbetsgivardeklaration" xmlns="http://xmls.skatteverket.se/se/skatteverket/da/instans/schema/1.1" xmlns:agd="http://xmls.skatteverket.se/se/skatteverket/da/komponent/schema/1.1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xmls.skatteverket.se/se/skatteverket/da/instans/schema/1.1 http://xmls.skatteverket.se/se/skatteverket/da/arbetsgivardeklaration/arbetsgivardeklaration_1.1.xsd">',
    "  <agd:Avsandare>",
    "    <agd:Programnamn>Akunta</agd:Programnamn>",
    `    <agd:Organisationsnummer>${id}</agd:Organisationsnummer>`,
    "    <agd:TekniskKontaktperson>",
    contactXml.replace(/^ {6}/gm, "      "),
    "    </agd:TekniskKontaktperson>",
    `    <agd:Skapad>${created}</agd:Skapad>`,
    "  </agd:Avsandare>",
    "  <agd:Blankettgemensamt>",
    "    <agd:Arbetsgivare>",
    `      <agd:AgRegistreradId>${id}</agd:AgRegistreradId>`,
    "      <agd:Kontaktperson>",
    contactXml.replace(/^ {6}/gm, "        "),
    "      </agd:Kontaktperson>",
    "    </agd:Arbetsgivare>",
    "  </agd:Blankettgemensamt>",
    hu,
    ...ius,
    "</Skatteverket>",
    ""
  ].join("\n");
};
