"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import { BusinessSwitcher } from "@/components/layout/BusinessSwitcher";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { useSessionInfo } from "@/components/layout/SessionContext";
import { CloseIcon } from "@/components/mobile/icons";
import { MobileTabBar } from "@/components/mobile/MobileTabBar";
import { type Locale } from "@/lib/i18n/locale";

const links = [
  // ── Main bookkeeping ──────────────────────────────────────────────────
  { href: "/", icon: "HM", group: "main", labels: { en: "Home", sv: "Hem" } },
  { href: "/dashboard", icon: "DB", group: "main", labels: { en: "Dashboard", sv: "Översikt" } },
  { href: "/receipts", icon: "RC", group: "main", labels: { en: "Receipts", sv: "Kvitton" } },
  { href: "/invoices", icon: "IV", group: "main", labels: { en: "Invoices", sv: "Fakturor" } },
  { href: "/quotes", icon: "QT", group: "main", labels: { en: "Quotes", sv: "Offerter" } },
  { href: "/customers", icon: "CU", group: "main", labels: { en: "Customers", sv: "Kunder" } },
  { href: "/reconciliation", icon: "BK", group: "main", labels: { en: "Bank", sv: "Bank" } },
  { href: "/transactions", icon: "TX", group: "main", labels: { en: "Transactions", sv: "Transaktioner" } },
  { href: "/salaries", icon: "SL", group: "main", labels: { en: "Salaries", sv: "Löner" } },
  { href: "/ledger", icon: "LG", group: "main", labels: { en: "Ledger", sv: "Huvudbok" } },
  { href: "/journal", icon: "JE", group: "main", labels: { en: "Journal entry", sv: "Bokför manuellt" } },
  { href: "/accounts", icon: "CA", group: "main", labels: { en: "Chart of accounts", sv: "Kontoplan" } },
  { href: "/review", icon: "RV", group: "main", labels: { en: "Review", sv: "Granskning" } },
  // ── Swedish tax requirements ──────────────────────────────────────────
  { href: "/vat", icon: "VT", group: "tax", labels: { en: "VAT return", sv: "Momsdeklaration" } },
  { href: "/year-end", icon: "YE", group: "tax", labels: { en: "Year-end", sv: "Bokslut" } },
  { href: "/assets", icon: "FA", group: "tax", labels: { en: "Fixed Assets", sv: "Inventarier" } },
  { href: "/mileage", icon: "KJ", group: "tax", labels: { en: "Mileage Log", sv: "Körjournal" } },
  { href: "/periodiseringsfond", icon: "PF", group: "tax", labels: { en: "Tax Reserves", sv: "Periodiseringsfond" } },
  { href: "/compliance", icon: "CK", group: "tax", labels: { en: "Compliance", sv: "Kravlista" } },
  { href: "/audit", icon: "AL", group: "tax", labels: { en: "Audit Trail", sv: "Revisionslogg" } },
  // ── Reports, settings & support ───────────────────────────────────────
  { href: "/reports", icon: "RP", group: "other", labels: { en: "Reports", sv: "Rapporter" } },
  { href: "/sie", icon: "SI", group: "other", labels: { en: "Move books (SIE)", sv: "Flytta bokföring (SIE)" } },
  { href: "/billing", icon: "BL", group: "other", labels: { en: "Billing", sv: "Abonnemang" } },
  { href: "/settings", icon: "ST", group: "other", labels: { en: "Settings", sv: "Inställningar" } },
  { href: "/support", icon: "SP", group: "other", labels: { en: "Support", sv: "Support" } }
] as const;

const copy = {
  en: {
    main: "",
    tax: "Swedish Tax",
    other: "Other",
    language: "Language",
    english: "English",
    swedish: "Swedish",
    logout: "Log out",
    menu: "Menu",
    close: "Close menu"
  },
  sv: {
    main: "",
    tax: "Skatteunderlag",
    other: "Övrigt",
    language: "Språk",
    english: "Engelska",
    swedish: "Svenska",
    logout: "Logga ut",
    menu: "Meny",
    close: "Stäng meny"
  }
} as const;

export const AppNav = ({ locale }: { locale: Locale }) => {
  const pathname = usePathname() || "/";
  const labels = copy[locale];
  const [mobileOpen, setMobileOpen] = useState(false);
  const { current } = useSessionInfo();
  const menuTitleId = useId();
  const sheetRef = useRef<HTMLElement>(null);

  // While the full menu is open on a phone: lock page scroll, focus the
  // sheet, and close it with Escape.
  useEffect(() => {
    if (!mobileOpen) return;
    document.documentElement.classList.add("mobileSheetLock");
    sheetRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.classList.remove("mobileSheetLock");
      window.removeEventListener("keydown", onKey);
    };
  }, [mobileOpen]);

  const isActiveLink = (href: string) => {
    if (href === "/" || href === "/dashboard") return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const groups: Array<{ key: "main" | "tax" | "other"; label: string }> = [
    { key: "main", label: labels.main },
    { key: "tax", label: labels.tax },
    { key: "other", label: labels.other }
  ];

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/";
  };

  const navLinks = (
    <>
      <BusinessSwitcher locale={locale} />
      <div className="sideNavSections">
        {groups.map(({ key, label }) => (
          <div className="sideNavGroup" key={key}>
            {label ? <p className="sideNavSectionLabel">{label}</p> : null}
            {links
              .filter((link) => link.group === key)
              .map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`sideNavLink${isActiveLink(link.href) ? " active" : ""}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <span className="sideNavIcon" aria-hidden>
                    {link.icon}
                  </span>
                  <span className="sideNavLinkText">{link.labels[locale]}</span>
                </Link>
              ))}
          </div>
        ))}
      </div>
      <div className="sideNavFooter">
        <LanguageSwitcher
          locale={locale}
          label={labels.language}
          englishLabel={labels.english}
          swedishLabel={labels.swedish}
        />
        <button type="button" className="secondary navLogoutButton" onClick={logout}>
          {labels.logout}
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop / tablet sidebar */}
      <aside className="sideNav sideNavDesktop">
        <Link href="/" className="sideNavBrand">
          <Image src="/akunta_logo.png" alt="Akunta" width={610} height={614} className="brandLogoFull" priority />
          <p className="brandSubline">Bookkeeping Accounting</p>
        </Link>
        {navLinks}
      </aside>

      {/* Mobile top bar: brand and business. Navigation lives in the tab bar below. */}
      <header className="mobileTopBar">
        <Link href="/dashboard" className="mobileTopBarBrand">
          <Image src="/akunta_logo.png" alt="Akunta" width={28} height={28} className="mobileTopBarLogo" />
          <span className="mobileTopBarWordmark">Akunta</span>
        </Link>
        {current ? <span className="mobileTopBarBusiness note">{current.name}</span> : null}
      </header>

      <MobileTabBar locale={locale} menuOpen={mobileOpen} onMenu={() => setMobileOpen((v) => !v)} />

      {/* Full menu on phones, as a bottom sheet opened from the Menu tab */}
      {mobileOpen && (
        <div
          className="mobileNavOverlay"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}
      <aside
        ref={sheetRef}
        className={`mobileNavDrawer${mobileOpen ? " mobileNavDrawerOpen" : ""}`}
        aria-labelledby={menuTitleId}
        role={mobileOpen ? "dialog" : undefined}
        aria-modal={mobileOpen ? true : undefined}
        aria-hidden={mobileOpen ? undefined : true}
        inert={!mobileOpen}
        tabIndex={-1}
      >
        <div className="mobileDrawerHeader">
          <p id={menuTitleId} className="mobileSheetTitle">{labels.menu}</p>
          <button
            type="button"
            className="mobileIconButton"
            aria-label={labels.close}
            onClick={() => setMobileOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>
        {navLinks}
      </aside>
    </>
  );
};
