/**
 * Plain-language help for a first-time employer, in Swedish and English.
 * Safe to import in client components: no server code here.
 */

export type Bilingual = { sv: string; en: string };

export const TAX_MODE_HELP: Record<string, { title: Bilingual; body: Bilingual }> = {
  TABLE: {
    title: { sv: "Skattetabell (vanligast)", en: "Tax table (most common)" },
    body: {
      sv: "Den anställda bor i Sverige och har en vanlig A-skatt. Tabellnumret beror på kommunen hen bor i och står på hens skattebesked. Fråga den anställda eller använd Skatteverkets tjänst Fråga om skatteavdrag. Kolumnen väljs från personnumret: kolumn 1 för de flesta, kolumn 3 om personen hade fyllt 66 år när året började.",
      en: "The employee lives in Sweden and has ordinary A-tax. The table number depends on the municipality they live in and is on their tax notice. Ask the employee or use Skatteverket's service Fråga om skatteavdrag. The column is chosen from the personnummer: column 1 for most people, column 3 if the person had turned 66 when the year began."
    }
  },
  ADJUSTED_PERCENT: {
    title: { sv: "Jämkning med procent", en: "Adjustment with a fixed rate" },
    body: {
      sv: "Den anställda har fått ett beslut om jämkning från Skatteverket som säger att en viss procent ska dras. Använd procenten i beslutet. Den gäller hela lönen, även bonus.",
      en: "The employee has an adjustment decision (jämkning) from Skatteverket saying a set percentage is withheld. Use the percentage in the decision. It applies to all pay, bonus included."
    }
  },
  ADJUSTED_AMOUNT: {
    title: { sv: "Jämkning med belopp", en: "Adjustment with a fixed amount" },
    body: {
      sv: "Beslutet från Skatteverket säger att ett visst belopp ska dras varje månad. Akunta drar det beloppet oavsett hur stor lönen är.",
      en: "The decision from Skatteverket says a set amount is withheld every month. Akunta withholds that amount whatever the pay."
    }
  },
  SINK: {
    title: { sv: "SINK, bor utomlands", en: "SINK, lives abroad" },
    body: {
      sv: "För den som bor utomlands och har fått ett SINK-beslut. Skatten är 22,5 % av lönen 2026 och dras utan tabell. Be om en kopia av beslutet innan du betalar ut.",
      en: "For someone who lives abroad and has a SINK decision. The tax is 22.5 % of the pay in 2026, without a table. Ask for a copy of the decision before you pay."
    }
  },
  A_SINK: {
    title: { sv: "A-SINK, artist eller idrottare", en: "A-SINK, artist or athlete" },
    body: {
      sv: "För artister och idrottare som bor utomlands. Skatten är 15 %. Verksamhetens art måste fyllas i för hand i AGI:n.",
      en: "For artists and athletes living abroad. The tax is 15 %. The type of activity must be added by hand in the AGI."
    }
  },
  NO_TAX_CARD: {
    title: { sv: "Ingen skattetabell än, 30 %", en: "No tax table yet, 30 %" },
    body: {
      sv: "Om den anställda inte har visat vilken skattetabell som gäller måste du dra 30 % i skatt. Byt till tabell så snart du vet den.",
      en: "If the employee has not shown which tax table applies, you must withhold 30 % tax. Switch to a table as soon as you know it."
    }
  }
};

export const CONTRIBUTION_HELP: Record<string, Bilingual> = {
  FULL: { sv: "Full avgift 31,42 %", en: "Full rate 31.42 %" },
  YOUTH: { sv: "19 till 23 år: 20,81 % upp till 25 000 kr", en: "Aged 19 to 23: 20.81 % up to 25 000 kr" },
  PENSIONER: { sv: "Fyllt 67: bara ålderspensionsavgift 10,21 %", en: "Turned 67: old-age pension fee only, 10.21 %" },
  NONE: { sv: "Född 1937 eller tidigare: ingen avgift", en: "Born 1937 or earlier: no contributions" }
};

export const SALARY_TYPE_HELP: Record<string, Bilingual> = {
  MONTHLY: {
    sv: "Samma lön varje månad. Bokförs på konto 7010. Semester tas ut med lön enligt semesterlagen, som Akunta inte räknar ut.",
    en: "The same pay every month. Booked on account 7010. Holiday is taken with pay under the Annual Leave Act, which Akunta does not calculate."
  },
  HOURLY: {
    sv: "Betalt per timme. Bokförs på konto 7210. Välj semesterersättning 12 % om den ska betalas ut med varje lön.",
    en: "Paid by the hour. Booked on account 7210. Choose 12 % holiday pay if it is paid with every salary."
  }
};

export const NOT_HANDLED: Bilingual[] = [
  { sv: "Sjuklön och karensavdrag", en: "Sick pay and the qualifying deduction" },
  { sv: "Semesterlön och semestertillägg för månadsanställda, och semesterlöneskuld", en: "Holiday pay and holiday supplement for monthly staff, and the holiday pay liability" },
  { sv: "Föräldraledighet och frånvarouppgifter i AGI:n", en: "Parental leave and absence reporting in the AGI" },
  { sv: "Bilförmån med drivmedel (ruta 013 och 018) och bostadsförmån", en: "Company car with fuel (fields 013 and 018) and housing benefit" },
  { sv: "Engångsskatt för andra kolumner än 1 (Akunta drar 30 %)", en: "One-off payment tax for columns other than 1 (Akunta withholds 30 %)" },
  { sv: "Särskild löneskatt på pensionskostnader", en: "Special payroll tax on pension costs" },
  { sv: "Löneväxling, löneutmätning och nettolöneavdrag", en: "Salary exchange, wage garnishment and net deductions" },
  { sv: "Utsänd personal, socialförsäkringskonventioner och A1-intyg", en: "Posted workers, social security conventions and A1 certificates" },
  { sv: "Regionalt stöd och FoU-avdrag", en: "Regional support and the R&D deduction" },
  { sv: "Arbetsgivare med en omsättning över 40 miljoner kronor (andra datum)", en: "Employers with a turnover over 40 million kronor (other dates)" },
  { sv: "Skatteverkets regel om ersättning under 1 000 kr per år (avgifterna dras ändå)", en: "Skatteverket's rule on pay under 1 000 kr a year (contributions are still charged)" }
];
