/**
 * Words for the reconciliation screen, in Swedish and British English.
 * No em dashes and no semicolons in anything the user reads.
 */

import { type Locale } from "@/lib/i18n/locale";

const sv = {
  importTitle: "1. Hämta kontoutdraget",
  importHelp:
    "Logga in på din internetbank, öppna företagskontot och välj att exportera eller ladda ner transaktionerna. Välj CSV, Excel eller camt.053 (ISO 20022). Det fungerar med Swedbank, SEB, Handelsbanken, Nordea, Danske Bank, Länsförsäkringar, Skandia och ICA Banken.",
  importAgain: "Du kan importera samma period igen. Rader som redan finns hoppas över.",
  chooseFile: "Välj fil",
  importing: "Läser filen...",
  importButton: "Importera",
  imported: (added: number, found: number) =>
    added === found ? `${added} nya rader har lagts till.` : `${added} av ${found} rader var nya och har lagts till.`,
  duplicates: (count: number) => `${count} ${count === 1 ? "rad fanns" : "rader fanns"} redan och hoppades över.`,
  skipped: (count: number) => `${count} ${count === 1 ? "rad kunde" : "rader kunde"} inte läsas.`,
  skippedRow: (row: number, reason: string) => `Rad ${row}: ${reason}`,
  closingFromFile: (amount: string, date: string) => `Filen visar saldot ${amount} den ${date}. Det används i avstämningen nedan.`,
  recentImports: "Senaste importer",
  importLine: (file: string, added: number, duplicates: number) => `${file}: ${added} nya, ${duplicates} fanns redan`,

  progressTitle: "2. Gå igenom raderna",
  progress: (done: number, total: number) => `${done} av ${total} rader klara`,
  progressHelp:
    "Varje rad på kontoutdraget ska antingen matchas mot något som redan är bokfört, bokföras nu eller hoppas över med en anledning. Akunta föreslår vad som passar.",
  allDone: "Alla rader är klara. Bra jobbat!",
  noLines: "Inga rader ännu. Importera ett kontoutdrag ovan för att börja.",
  statMatched: "matchade",
  statBooked: "bokförda",
  statIgnored: "överhoppade",
  acceptSure: (count: number) => `Godkänn ${count} säkra ${count === 1 ? "matchning" : "matchningar"}`,
  acceptSureHelp: "Bara förslag där belopp, datum och referens eller namn stämmer.",
  acceptedSure: (count: number) => `${count} ${count === 1 ? "rad" : "rader"} godkändes.`,
  acceptFailed: (count: number) => `${count} gick inte att godkänna. Titta på dem en i taget.`,

  balanceTitle: "3. Stäm av saldot",
  balanceHelp:
    "Skriv in saldot som banken visar för ett datum, till exempel sista dagen i månaden. Akunta jämför det med bankkontot 1930 i bokföringen.",
  balanceDate: "Datum",
  balanceAmount: "Saldo enligt banken",
  balanceSave: "Jämför",
  balanceFromFile: "hämtat från filen",
  bankPerStatement: (date: string) => `Banken den ${date}`,
  books: "Bokföringen, konto 1930",
  difference: "Skillnad",
  agrees: (date: string) => `Banken och bokföringen stämmer överens den ${date}.`,
  explainedBy: "Skillnaden förklaras av",
  unmatchedLines: (count: number) => `${count} ${count === 1 ? "rad" : "rader"} på kontoutdraget som inte är klara än`,
  ignoredLines: (count: number) => `${count} ${count === 1 ? "rad" : "rader"} som du har hoppat över`,
  booksWithoutLine: (count: number) => `${count} ${count === 1 ? "post" : "poster"} i bokföringen som inte finns på kontoutdraget`,
  unexplained: "Inte förklarat",
  unexplainedHelp:
    "Den här delen förklaras inte av raderna du har importerat. Kontrollera att kontoutdraget täcker hela perioden från första bokföringen och att det ingående saldot på 1930 stämmer.",
  showEntries: "Visa posterna",
  noBalance: "Inget saldo inskrivet ännu.",

  tabTodo: (count: number) => `Att göra (${count})`,
  tabDone: (count: number) => `Klara (${count})`,
  showMore: (count: number) => `Visa ${count} till`,

  moneyIn: "In",
  moneyOut: "Ut",
  reference: "Referens",
  suggested: "Förslag",
  confidence: { high: "Säker", medium: "Trolig", low: "Möjlig" },
  suggestionTransaction: (ver: string, title: string) => `Redan bokfört som verifikation ${ver}: ${title}`,
  suggestionInvoice: (number: string, customer: string) => `Betalning av faktura ${number} från ${customer}`,
  suggestionReceipt: (label: string) => `Kvitto som väntar på att bokföras: ${label}`,
  leavesToPay: (amount: string) => `Delbetalning. Kvar att betala efter detta: ${amount}`,
  acceptTransaction: "Ja, det är den",
  acceptInvoice: "Registrera betalningen",
  acceptReceipt: "Bokför kvittot",
  reasons: {
    amount_exact: "samma belopp",
    amount_close: "nästan samma belopp",
    amount_part: "delbelopp",
    reference: "referensen stämmer",
    same_day: "samma dag",
    near_date: "nära i tid",
    text: "namnet stämmer",
    due_date: "nära förfallodagen"
  } as Record<string, string>,
  otherMatches: (count: number) => `Visa ${count} ${count === 1 ? "annat förslag" : "andra förslag"}`,
  open: "Öppna",

  bookTitle: "Inget matchar? Berätta vad det var",
  bookTitleWithSuggestion: "Inte rätt? Bokför raden själv",
  ruleHint: (pattern: string, times: number) =>
    `Förra ${times === 1 ? "gången" : `${times} gångerna`} bokförde du "${pattern}" så här.`,
  guessHint: "Akunta har gissat utifrån texten. Ändra om det inte stämmer.",
  account: "Vad köptes?",
  anyAccount: "Konto",
  vat: "Moms",
  vatNone: "Ingen moms",
  description: "Text i bokföringen",
  remember: (payee: string) => `Kom ihåg det här för ${payee} nästa gång`,
  book: "Bokför",
  booking: "Bokför...",
  ignore: "Hoppa över raden",
  ignoreTitle: "Varför ska raden inte bokföras?",
  ignoreReasons: [
    "Överföring mellan mina egna konton",
    "Redan bokfört på annat sätt",
    "Raden finns två gånger",
    "Annan anledning"
  ],
  ignoreOther: "Skriv anledningen",
  ignoreConfirm: "Hoppa över",
  cancel: "Avbryt",
  notAllowed: "Du har läsbehörighet och kan inte ändra något här.",
  vatOnlyOnResult: "Moms kan bara bokas på en försäljning eller en kostnad. Välj ingen moms eller ett intäkts- eller kostnadskonto.",

  doneMatched: (ver: string) => `Matchad mot verifikation ${ver}`,
  doneBooked: (ver: string) => `Bokförd som verifikation ${ver}`,
  doneInvoice: (ver: string) => `Fakturabetalning, verifikation ${ver}`,
  doneReceipt: (ver: string) => `Kvitto bokfört, verifikation ${ver}`,
  doneIgnored: (reason: string) => `Överhoppad: ${reason}`,
  undo: "Ångra",
  undoBookedConfirm:
    "Ångra bokningen? Verifikationen tas inte bort. Akunta bokför en rättelse som tar ut den, och raden kommer tillbaka till Att göra.",
  undoPaymentHint: "Ångras från fakturan eller huvudboken. Raden kommer sedan tillbaka hit.",

  errors: {
    LINE_DONE: "Raden har redan hanterats. Ladda om sidan.",
    ALREADY_LINKED: "Posten är redan matchad mot en annan rad.",
    AMOUNT_DIFFERS: "Beloppen stämmer inte överens.",
    WRONG_DIRECTION: "Valet passar inte åt det hållet pengarna gick.",
    CANDIDATE_GONE: "Det du valde finns inte längre eller är redan bokfört.",
    ACCOUNT: "Kontot kan inte användas här.",
    VAT_ACCOUNT: "Moms kan bara bokas på en försäljning eller en kostnad. Välj ingen moms eller ett intäkts- eller kostnadskonto.",
    CURRENCY: "Raden är i en annan valuta.",
    REASON: "Skriv en kort anledning.",
    REOPEN_PAYMENT: "Det här ångras från fakturan eller huvudboken.",
    FILE: "Filen kunde inte läsas. Exportera den som CSV, Excel eller camt.053.",
    LOCKED: "Datumet ligger i en låst period. Inget bokfördes.",
    FORBIDDEN: "Du har inte behörighet att ändra här.",
    JOURNAL_LOCKED: "Datumet ligger i en låst period. Inget bokfördes.",
    JOURNAL_ACCOUNT_INACTIVE: "Kontot är inaktivt. Aktivera det i kontoplanen eller välj ett annat konto.",
    ACCOUNT_NOT_FOUND: "Kontot finns inte i kontoplanen. Lägg till det först.",
    INPUT: "Något i formuläret saknas eller är fel.",
    NOT_FOUND: "Raden hittades inte. Ladda om sidan.",
    LINE_OPEN: "Raden finns redan under Att göra.",
    LEDGER: "En bokförd verifikation kan inte ändras. Inget bokfördes.",
    INVOICE_already_paid: "Fakturan är redan betald.",
    INVOICE_void: "Fakturan är makulerad.",
    AUTH: "Du är inte inloggad längre. Logga in igen.",
    SERVER: "Något gick fel. Inget bokfördes."
  } as Record<string, string>
};

const en: typeof sv = {
  importTitle: "1. Get your bank statement",
  importHelp:
    "Sign in to your online bank, open the business account and choose export or download for the transactions. Pick CSV, Excel or camt.053 (ISO 20022). This works with Swedbank, SEB, Handelsbanken, Nordea, Danske Bank, Länsförsäkringar, Skandia and ICA Banken.",
  importAgain: "You can import the same period again. Lines already imported are skipped.",
  chooseFile: "Choose file",
  importing: "Reading the file...",
  importButton: "Import",
  imported: (added, found) =>
    added === found ? `${added} new lines were added.` : `${added} of ${found} lines were new and have been added.`,
  duplicates: (count) => `${count} ${count === 1 ? "line was" : "lines were"} already imported and ${count === 1 ? "was" : "were"} skipped.`,
  skipped: (count) => `${count} ${count === 1 ? "line" : "lines"} could not be read.`,
  skippedRow: (row, reason) => `Row ${row}: ${reason}`,
  closingFromFile: (amount, date) => `The file shows a balance of ${amount} on ${date}. It is used in the balance check below.`,
  recentImports: "Recent imports",
  importLine: (file, added, duplicates) => `${file}: ${added} new, ${duplicates} already there`,

  progressTitle: "2. Go through the lines",
  progress: (done, total) => `${done} of ${total} lines done`,
  progressHelp:
    "Each line on the statement is either matched to something already in the books, booked now, or skipped with a reason. Akunta suggests what fits.",
  allDone: "Every line is done. Well done!",
  noLines: "No lines yet. Import a bank statement above to start.",
  statMatched: "matched",
  statBooked: "booked",
  statIgnored: "skipped",
  acceptSure: (count) => `Accept ${count} sure ${count === 1 ? "match" : "matches"}`,
  acceptSureHelp: "Only suggestions where the amount, the date and the reference or name agree.",
  acceptedSure: (count) => `${count} ${count === 1 ? "line was" : "lines were"} accepted.`,
  acceptFailed: (count) => `${count} could not be accepted. Look at them one at a time.`,

  balanceTitle: "3. Check the balance",
  balanceHelp:
    "Enter the balance your bank shows for a date, for example the last day of the month. Akunta compares it with the bank account 1930 in your books.",
  balanceDate: "Date",
  balanceAmount: "Balance per bank",
  balanceSave: "Compare",
  balanceFromFile: "read from the file",
  bankPerStatement: (date) => `Bank on ${date}`,
  books: "Books, account 1930",
  difference: "Difference",
  agrees: (date) => `The bank and the books agree on ${date}.`,
  explainedBy: "The difference is explained by",
  unmatchedLines: (count) => `${count} ${count === 1 ? "line" : "lines"} on the statement not done yet`,
  ignoredLines: (count) => `${count} ${count === 1 ? "line" : "lines"} you skipped`,
  booksWithoutLine: (count) => `${count} ${count === 1 ? "entry" : "entries"} in the books that ${count === 1 ? "is" : "are"} not on the statement`,
  unexplained: "Not explained",
  unexplainedHelp:
    "This part is not explained by the lines you imported. Check that the statement covers the whole period since your books started and that the opening balance on 1930 is right.",
  showEntries: "Show the entries",
  noBalance: "No balance entered yet.",

  tabTodo: (count) => `To do (${count})`,
  tabDone: (count) => `Done (${count})`,
  showMore: (count) => `Show ${count} more`,

  moneyIn: "In",
  moneyOut: "Out",
  reference: "Reference",
  suggested: "Suggestion",
  confidence: { high: "Sure", medium: "Likely", low: "Possible" },
  suggestionTransaction: (ver, title) => `Already in the books as verification ${ver}: ${title}`,
  suggestionInvoice: (number, customer) => `Payment of invoice ${number} from ${customer}`,
  suggestionReceipt: (label) => `Receipt waiting to be booked: ${label}`,
  leavesToPay: (amount) => `Part payment. Left to pay after this: ${amount}`,
  acceptTransaction: "Yes, that is it",
  acceptInvoice: "Register the payment",
  acceptReceipt: "Book the receipt",
  reasons: {
    amount_exact: "same amount",
    amount_close: "almost the same amount",
    amount_part: "part of the amount",
    reference: "reference matches",
    same_day: "same day",
    near_date: "close in time",
    text: "name matches",
    due_date: "close to the due date"
  },
  otherMatches: (count) => `Show ${count} other ${count === 1 ? "suggestion" : "suggestions"}`,
  open: "Open",

  bookTitle: "Nothing matches? Say what it was",
  bookTitleWithSuggestion: "Not right? Book the line yourself",
  ruleHint: (pattern, times) => `The last ${times === 1 ? "time" : `${times} times`} you booked "${pattern}" like this.`,
  guessHint: "Akunta guessed from the text. Change it if it is wrong.",
  account: "What was bought?",
  anyAccount: "Account",
  vat: "VAT",
  vatNone: "No VAT",
  description: "Text in the books",
  remember: (payee) => `Remember this for ${payee} next time`,
  book: "Book",
  booking: "Booking...",
  ignore: "Skip this line",
  ignoreTitle: "Why should the line not be booked?",
  ignoreReasons: ["Transfer between my own accounts", "Already booked another way", "The line appears twice", "Another reason"],
  ignoreOther: "Write the reason",
  ignoreConfirm: "Skip",
  cancel: "Cancel",
  notAllowed: "You have read-only access and cannot change anything here.",
  vatOnlyOnResult: "VAT can only be booked on a sale or a cost. Choose no VAT, or an income or cost account.",

  doneMatched: (ver) => `Matched to verification ${ver}`,
  doneBooked: (ver) => `Booked as verification ${ver}`,
  doneInvoice: (ver) => `Invoice payment, verification ${ver}`,
  doneReceipt: (ver) => `Receipt booked, verification ${ver}`,
  doneIgnored: (reason) => `Skipped: ${reason}`,
  undo: "Undo",
  undoBookedConfirm:
    "Undo the booking? The verification is not deleted. Akunta books a correction that cancels it, and the line goes back to To do.",
  undoPaymentHint: "Undone from the invoice or the ledger. The line then comes back here.",

  errors: {
    LINE_DONE: "The line has already been handled. Reload the page.",
    ALREADY_LINKED: "That entry is already matched to another line.",
    AMOUNT_DIFFERS: "The amounts do not agree.",
    WRONG_DIRECTION: "That choice does not fit the way the money went.",
    CANDIDATE_GONE: "What you chose is no longer there or is already booked.",
    ACCOUNT: "That account cannot be used here.",
    VAT_ACCOUNT: "VAT can only be booked on a sale or a cost. Choose no VAT, or an income or cost account.",
    CURRENCY: "The line is in another currency.",
    REASON: "Write a short reason.",
    REOPEN_PAYMENT: "This is undone from the invoice or the ledger.",
    FILE: "The file could not be read. Export it as CSV, Excel or camt.053.",
    LOCKED: "The date falls within a locked period. Nothing was booked.",
    FORBIDDEN: "You are not allowed to make changes here.",
    JOURNAL_LOCKED: "The date falls within a locked period. Nothing was booked.",
    JOURNAL_ACCOUNT_INACTIVE: "The account is inactive. Reactivate it in the chart of accounts or choose another account.",
    ACCOUNT_NOT_FOUND: "The account is not in the chart of accounts. Add it first.",
    INPUT: "Something in the form is missing or wrong.",
    NOT_FOUND: "The line was not found. Reload the page.",
    LINE_OPEN: "The line is already under To do.",
    LEDGER: "A booked verification cannot be changed. Nothing was booked.",
    INVOICE_already_paid: "The invoice is already paid.",
    INVOICE_void: "The invoice is cancelled.",
    AUTH: "You are no longer signed in. Sign in again.",
    SERVER: "Something went wrong. Nothing was booked."
  }
};

export type ReconciliationCopy = typeof sv;

export const reconciliationCopy = (locale: Locale): ReconciliationCopy => (locale === "sv" ? sv : en);

/**
 * The message to show for a failed request: the English text from the server
 * when the page is in English (it is more specific), otherwise the Swedish
 * text for the error code.
 */
export const errorMessage = (
  copy: ReconciliationCopy,
  locale: Locale,
  body: { error?: string; code?: string } | null
): string => {
  if (!body) return copy.errors.SERVER;
  if (locale === "en" && body.error) return body.error;
  return (body.code && copy.errors[body.code]) || copy.errors.SERVER;
};
