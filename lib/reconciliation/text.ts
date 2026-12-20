/**
 * Text helpers for bank statement lines. Pure, safe to import anywhere.
 *
 * Bank texts are noisy: "KORTKÖP 241112 SPOTIFY P1A2B3", "Bg 5050-1055 Acme
 * AB", "Swish från 0701234567". The helpers below strip what the banks add
 * around the name so lines can be compared with ledger texts and so a
 * remembered rule recognises the same payee next month.
 */

/** Words banks put around the payee. They say nothing about who was paid. */
const NOISE_WORDS = new Set([
  "kortkop", "kortköp", "kort", "korttransaktion", "kop", "köp", "card", "purchase", "payment", "betalning",
  "betalt", "bet", "inbetalning", "utbetalning", "overforing", "överföring", "transfer", "bg", "pg", "bankgiro",
  "plusgiro", "autogiro", "ag", "swish", "fran", "från", "till", "to", "from", "ref", "referens", "ocr", "ab",
  "hb", "kb", "ltd", "inc", "sek", "kr", "eur", "usd", "the", "och", "and", "av", "pa", "på", "e", "faktura",
  "fakt", "invoice", "lon", "lön", "insattning", "insättning", "uttag", "dkv", "reservation", "reserverat",
  "debitering", "kreditering", "via", "internet", "mobil", "app", "www", "com", "se"
]);

/** Lower case, accents folded except åäö, punctuation to spaces. */
export const normalizeText = (value: string | null | undefined): string =>
  (value ?? "")
    .toLowerCase()
    .replace(/[éèê]/g, "e")
    .replace(/[áàâ]/g, "a")
    .replace(/[ü]/g, "u")
    .replace(/[^a-z0-9åäöæø]+/g, " ")
    .trim();

/** Words of at least two letters, without digits and without bank noise. */
export const meaningfulTokens = (value: string | null | undefined): string[] =>
  normalizeText(value)
    .split(" ")
    .filter((token) => token.length >= 2 && !/\d/.test(token) && !NOISE_WORDS.has(token));

/**
 * The payee in a few words: the key a remembered rule is stored under.
 * "KORTKÖP 241112 SPOTIFY P1A2B3" -> "spotify". Empty when nothing is left.
 */
export const counterpartyKey = (description: string, counterparty?: string | null): string => {
  const source = counterparty && meaningfulTokens(counterparty).length > 0 ? counterparty : description;
  return meaningfulTokens(source).slice(0, 2).join(" ");
};

/** True when every word of the rule's pattern appears in the line's text. */
export const patternMatches = (pattern: string, description: string, counterparty?: string | null): boolean => {
  const wanted = pattern.split(" ").filter(Boolean);
  if (wanted.length === 0) return false;
  const have = new Set([...meaningfulTokens(description), ...meaningfulTokens(counterparty)]);
  return wanted.every((word) => have.has(word));
};

/**
 * How alike two texts are, 0 to 1: the share of the shorter text's words that
 * also appear in the other (a word counts when one starts with the other, so
 * "spotify" matches "spotifyab").
 */
export const textSimilarity = (a: string | null | undefined, b: string | null | undefined): number => {
  const left = [...new Set(meaningfulTokens(a))];
  const right = [...new Set(meaningfulTokens(b))];
  if (left.length === 0 || right.length === 0) return 0;
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  const hits = short.filter((word) =>
    long.some((other) => other === word || (word.length >= 4 && other.length >= 4 && (other.startsWith(word) || word.startsWith(other))))
  ).length;
  return hits / short.length;
};

/**
 * Number-like references in a text: OCR numbers, invoice numbers such as
 * "INV-2026-0012" or "2026-0012", Bankgiro references. Returned normalised
 * (letters upper case, spaces removed) and also as bare digits.
 */
export const extractReferences = (...texts: Array<string | null | undefined>): string[] => {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(/[A-Za-z]{0,6}[-/]?\d[\d\s-]{2,30}\d|\d{3,}/g)) {
      const raw = match[0].trim();
      const compact = raw.replace(/\s+/g, "").toUpperCase();
      if (compact.replace(/\D/g, "").length < 3) continue;
      found.add(compact);
      const digits = compact.replace(/\D/g, "");
      if (digits.length >= 5) found.add(digits);
    }
  }
  return [...found];
};

/** Normalised form of one reference, for comparing with extractReferences(). */
export const normalizeReference = (value: string | null | undefined): string[] => {
  if (!value) return [];
  const compact = value.replace(/\s+/g, "").toUpperCase();
  const digits = compact.replace(/\D/g, "");
  return [...new Set([compact, ...(digits.length >= 5 ? [digits] : [])])];
};
