import { getRequestLocale, type Locale } from "@/lib/i18n/locale";

/** The request locale, or English outside a request (tests, scripts). */
export const billingLocale = async (): Promise<Locale> => {
  try {
    return await getRequestLocale();
  } catch {
    return "en";
  }
};
