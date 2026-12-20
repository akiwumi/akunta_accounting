import { type CSSProperties } from "react";

import { type Locale } from "@/lib/i18n/locale";

const text = {
  en: {
    read: "You have read access here. The owner or an accountant can make changes.",
    owner: "Only the owner of the business can change this."
  },
  sv: {
    read: "Du har läsbehörighet här. Ägaren eller en redovisningskonsult kan göra ändringar.",
    owner: "Det här kan bara företagets ägare ändra."
  }
} as const;

/**
 * Stands in for a form the person cannot use, so the page does not look
 * broken. `ownerOnly` for things an accountant cannot change either.
 * Display only: the server refuses the write whatever the page shows.
 */
export const ReadOnlyNote = ({
  locale,
  ownerOnly = false,
  style
}: {
  locale: Locale;
  ownerOnly?: boolean;
  style?: CSSProperties;
}) => (
  <p className="note" role="note" style={style}>
    {ownerOnly ? text[locale].owner : text[locale].read}
  </p>
);
