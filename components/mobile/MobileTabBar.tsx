"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";

import { useSessionInfo } from "@/components/layout/SessionContext";
import { HomeIcon, InvoiceIcon, MenuIcon, ReceiptIcon } from "@/components/mobile/icons";
import { ReceiptQueueIndicator } from "@/components/mobile/ReceiptQueueIndicator";
import { SnapReceipt } from "@/components/mobile/SnapReceipt";
import { useReceiptQueue } from "@/components/mobile/useReceiptQueue";
import { type Locale } from "@/lib/i18n/locale";
import { ownerKey } from "@/lib/mobile/receiptQueue";

const copy = {
  en: { nav: "Main", home: "Home", receipts: "Receipts", invoices: "Invoices", menu: "Menu" },
  sv: { nav: "Huvudmeny", home: "Hem", receipts: "Kvitton", invoices: "Fakturor", menu: "Meny" }
} as const;

const tabs = [
  { href: "/dashboard", key: "home", Icon: HomeIcon },
  { href: "/receipts", key: "receipts", Icon: ReceiptIcon },
  { href: "/invoices", key: "invoices", Icon: InvoiceIcon }
] as const;

/**
 * Bottom tab bar on phones: Home, Receipts, Snap receipt, Invoices, Menu.
 * Menu opens the full navigation. Hidden above 760 px by CSS.
 */
export function MobileTabBar({
  locale,
  menuOpen,
  onMenu
}: {
  locale: Locale;
  menuOpen: boolean;
  onMenu: () => void;
}) {
  const t = copy[locale];
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { user, current, canWrite } = useSessionInfo();
  const refresh = useCallback(() => router.refresh(), [router]);
  const queue = useReceiptQueue(ownerKey(user?.email, current?.id), refresh);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const tabLink = ({ href, key, Icon }: (typeof tabs)[number]) => {
    const active = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        className={`mobileTab${active ? " active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <Icon />
        <span className="mobileTabLabel">{t[key]}</span>
      </Link>
    );
  };

  return (
    <>
      <div className="mobileQueueSlot">
        <ReceiptQueueIndicator locale={locale} queue={queue} />
      </div>
      <nav className="mobileTabBar" aria-label={t.nav}>
        {tabLink(tabs[0])}
        {tabLink(tabs[1])}
        <SnapReceipt locale={locale} queue={queue} disabled={!canWrite} />
        {tabLink(tabs[2])}
        <button
          type="button"
          className={`mobileTab${menuOpen ? " active" : ""}`}
          onClick={onMenu}
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
        >
          <MenuIcon />
          <span className="mobileTabLabel">{t.menu}</span>
        </button>
      </nav>
    </>
  );
}
