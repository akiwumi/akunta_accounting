import Link from "next/link";

import { InvoiceIcon, ReceiptIcon } from "@/components/mobile/icons";
import { type Locale } from "@/lib/i18n/locale";

export type MobileRecentRow = {
  id: string;
  description: string;
  dateLabel: string;
  amountLabel: string;
  direction: "income" | "expense" | "neutral";
};

const copy = {
  en: {
    greeting: "Overview",
    subtitle: "Your business, at a glance.",
    revenue: "Total revenue",
    profit: "Profit",
    expenses: "Expenses",
    vat: "VAT to pay",
    segOverview: "Overview",
    segReceipts: "Receipts",
    segInvoices: "Invoices",
    segReports: "Reports",
    actionReceipt: "Snap receipt",
    actionInvoice: "Invoice",
    actionTransactions: "Transactions",
    actionMileage: "Mileage",
    review: "receipts to review",
    reviewCta: "Review",
    recent: "Recent activity",
    seeAll: "View all",
    empty: "No transactions yet.",
    chartLabel: "Monthly income"
  },
  sv: {
    greeting: "Översikt",
    subtitle: "Ditt företag, i korthet.",
    revenue: "Total intäkt",
    profit: "Resultat",
    expenses: "Kostnader",
    vat: "Moms att betala",
    segOverview: "Översikt",
    segReceipts: "Kvitton",
    segInvoices: "Fakturor",
    segReports: "Rapporter",
    actionReceipt: "Fota kvitto",
    actionInvoice: "Faktura",
    actionTransactions: "Transaktioner",
    actionMileage: "Körjournal",
    review: "kvitton att granska",
    reviewCta: "Granska",
    recent: "Senaste aktivitet",
    seeAll: "Visa alla",
    empty: "Inga transaktioner ännu.",
    chartLabel: "Månadsintäkter"
  }
} as const;

const ListIcon = () => (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M8 6.5h12M8 12h12M8 17.5h12" />
    <circle cx="4" cy="6.5" r="0.9" />
    <circle cx="4" cy="12" r="0.9" />
    <circle cx="4" cy="17.5" r="0.9" />
  </svg>
);

const MileageIcon = () => (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M4 16.5 6 11h12l2 5.5" />
    <path d="M4 16.5h16v2.5H4z" />
    <circle cx="7.5" cy="17.5" r="0.4" />
    <circle cx="16.5" cy="17.5" r="0.4" />
  </svg>
);

const CHART_W = 320;
const CHART_H = 120;
const CHART_PAD = 10;

/** Points for the monthly income line, scaled to the chart box. */
const chartPoints = (values: number[]) => {
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? (CHART_W - CHART_PAD * 2) / (values.length - 1) : 0;
  return values.map((value, index) => ({
    x: CHART_PAD + index * step,
    y: CHART_H - CHART_PAD - (value / max) * (CHART_H - CHART_PAD * 2)
  }));
};

/**
 * Phone home for the dashboard, drawn from the Figma "Overview" screen:
 * a coral revenue card with a line chart, two tiles, the section pills,
 * quick actions and recent activity. Shown only at 760 px and below (CSS);
 * the desktop dashboard stays in place above that width.
 */
export function MobileHome({
  locale,
  businessName,
  taxYearLabel,
  profit,
  revenue,
  expenses,
  vatPayable,
  reviewCount,
  revenueSeries,
  seriesStartLabel,
  seriesEndLabel,
  recent
}: {
  locale: Locale;
  businessName: string;
  taxYearLabel: string;
  profit: string;
  revenue: string;
  expenses: string;
  vatPayable: string;
  reviewCount: number;
  revenueSeries: number[];
  seriesStartLabel: string;
  seriesEndLabel: string;
  recent: MobileRecentRow[];
}) {
  const t = copy[locale];
  const initial = businessName.trim().charAt(0).toUpperCase() || "A";
  const points = chartPoints(revenueSeries);
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1];

  return (
    <div className="mobileHome">
      <header className="mobileHomeHeader">
        <div>
          <h1 className="mobileHomeTitle">{t.greeting}</h1>
          <p className="mobileHomeSubtitle">{t.subtitle}</p>
        </div>
        <span className="mobileHomeAvatar" aria-hidden="true" title={businessName}>{initial}</span>
      </header>

      <nav className="mobileHomeSegment" aria-label={t.greeting}>
        <Link href="/dashboard" className="active" aria-current="page">{t.segOverview}</Link>
        <Link href="/receipts">{t.segReceipts}</Link>
        <Link href="/invoices">{t.segInvoices}</Link>
        <Link href="/reports">{t.segReports}</Link>
      </nav>

      <section className="mobileHomeHero" aria-labelledby="mobile-home-revenue">
        <div className="mobileHomeHeroTop">
          <p id="mobile-home-revenue" className="mobileHomeHeroLabel">{t.revenue}</p>
          <span className="mobileHomePeriod">{taxYearLabel}</span>
        </div>
        <p className="mobileHomeHeroValue">{revenue}</p>
        <p className="mobileHomeHeroDelta">
          {t.profit}: <strong>{profit}</strong>
        </p>
        <svg
          className="mobileHomeChart"
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          role="img"
          aria-label={t.chartLabel}
        >
          <path d={linePath} fill="none" stroke="currentColor" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <circle cx={last.x} cy={last.y} r={5} fill="currentColor" />
        </svg>
        <div className="mobileHomeChartAxis" aria-hidden="true">
          <span>{seriesStartLabel}</span>
          <span>{seriesEndLabel}</span>
        </div>
      </section>

      <div className="mobileHomeTiles">
        <div className="mobileHomeTile purple">
          <p className="mobileHomeTileLabel">{t.expenses}</p>
          <p className="mobileHomeTileValue">{expenses}</p>
        </div>
        <div className="mobileHomeTile blue">
          <p className="mobileHomeTileLabel">{t.vat}</p>
          <p className="mobileHomeTileValue">{vatPayable}</p>
        </div>
      </div>

      {reviewCount > 0 ? (
        <Link href="/review" className="mobileHomeReview">
          <span>
            <strong>{reviewCount}</strong> {t.review}
          </span>
          <span className="mobileHomeReviewCta">{t.reviewCta} →</span>
        </Link>
      ) : null}

      <div className="mobileHomeActions">
        <Link href="/receipts" className="mobileHomeAction">
          <span className="mobileHomeActionIcon"><ReceiptIcon /></span>
          <span>{t.actionReceipt}</span>
        </Link>
        <Link href="/invoices" className="mobileHomeAction">
          <span className="mobileHomeActionIcon"><InvoiceIcon /></span>
          <span>{t.actionInvoice}</span>
        </Link>
        <Link href="/transactions" className="mobileHomeAction">
          <span className="mobileHomeActionIcon"><ListIcon /></span>
          <span>{t.actionTransactions}</span>
        </Link>
        <Link href="/mileage" className="mobileHomeAction">
          <span className="mobileHomeActionIcon"><MileageIcon /></span>
          <span>{t.actionMileage}</span>
        </Link>
      </div>

      <section className="mobileHomeRecent" aria-labelledby="mobile-home-recent">
        <div className="mobileHomeSectionHead">
          <h2 id="mobile-home-recent">{t.recent}</h2>
          <Link href="/transactions">{t.seeAll} →</Link>
        </div>
        {recent.length === 0 ? (
          <p className="mobileHomeEmpty">{t.empty}</p>
        ) : (
          <ul className="mobileHomeList">
            {recent.map((row) => (
              <li key={row.id} className="mobileHomeRow">
                <span className={`mobileHomeRowBar ${row.direction}`} aria-hidden="true" />
                <span className="mobileHomeRowText">
                  <span className="mobileHomeRowTitle">{row.description}</span>
                  <span className="mobileHomeRowDate">{row.dateLabel}</span>
                </span>
                <span className={`mobileHomeRowAmount ${row.direction}`}>{row.amountLabel}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
