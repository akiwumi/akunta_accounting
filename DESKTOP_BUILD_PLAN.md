# Akunta Desktop Phased Build Plan

Date: 2026-12-17
Product: Akunta desktop app for macOS and Windows
Base: the web app at commit `539172b` (Next.js 16, Prisma on Supabase Postgres, hosted on Vercel)

## 1) Product Decisions Locked

1. The desktop app is a native shell around the hosted web app. It is not a local copy of the product.
2. The server stays on Vercel and the database stays on Supabase. There is one set of books per business, shared by every member, whatever device they use.
3. There is no local database and no offline posting to the ledger. Offline support is limited to queuing receipts, which the web app already does.
4. The shell is built with Electron, because it renders with Chromium on every platform, which is the engine the web app is already tested against.
5. Distribution is direct download for macOS and Windows. There is no Mac App Store or Microsoft Store release, so billing stays on Stripe with no store commission.
6. Linux is out of scope until a customer asks for it.
7. Every change to the web app has to be harmless in an ordinary browser. The desktop behaviour switches on only when the shell identifies itself.

## 2) Why a Shell and Not a Local App

The web app depends on a server that is always reachable:

1. Stripe billing and its webhook (`/api/billing/webhook`).
2. Receipts arriving by email (`/api/receipts/email-webhook`).
3. Scheduled jobs for recurring invoices and invoice reminders (`vercel.json` crons).
4. BankID, Skatteverket and e-invoice integrations (`lib/integrations/`).
5. OCR through OpenAI and tesseract (`lib/queue/ocrJob.ts`).
6. Several members of one business working in the same books, with role checks in `proxy.ts`.

A local app would have to rebuild or proxy every one of these and then reconcile ledgers between machines. That is a second product, not a port. The shell keeps one product and earns its place through what a browser cannot do: watched folders, drag and drop onto the Dock, native notifications, native save and print, and a menu bar icon.

## 3) Recommended Desktop Stack

1. Shell: Electron (current stable), TypeScript.
2. Packaging, signing and installers: electron-builder.
3. Auto-update: electron-updater, with releases on GitHub Releases (or a private S3 bucket if the repo stays private and public downloads are wanted).
4. Error reporting: `@sentry/electron` for the main process. The renderer is already covered by `@sentry/nextjs`.
5. Build: esbuild for `main.ts` and `preload.ts`.
6. CI: a GitHub Actions matrix on `macos-latest` and `windows-latest`.

Tauri was considered. It is far smaller (about 10 MB against about 100 MB) but uses WebKit on macOS, which would mean testing every screen on a second engine. Revisit it only if download size becomes a real complaint.

## 4) Exact Environment Variables

Desktop build and release (CI secrets, never in the repo):

```bash
# Which server the shell loads
AKUNTA_APP_URL=https://app.akunta.com

# macOS signing and notarisation
CSC_LINK=<base64 .p12 Developer ID Application certificate>
CSC_KEY_PASSWORD=<certificate password>
APPLE_ID=<Apple ID used for notarisation>
APPLE_APP_SPECIFIC_PASSWORD=<app-specific password>
APPLE_TEAM_ID=<team id>

# Windows signing (Azure Trusted Signing)
AZURE_TENANT_ID=
AZURE_CLIENT_ID=
AZURE_CLIENT_SECRET=
AZURE_SIGNING_ENDPOINT=
AZURE_SIGNING_ACCOUNT=
AZURE_SIGNING_PROFILE=

# Releases and auto-update
GH_TOKEN=<token with release write access>

# Error reporting for the main process
SENTRY_DSN_DESKTOP=
```

Web app (Vercel), one new variable:

```bash
# Lowest desktop version the server still accepts. Older shells are told to update.
DESKTOP_MIN_VERSION=1.0.0
```

## 5) Target Repository Structure

The desktop shell lives in the same repo, in its own folder with its own `package.json`, so it never touches the Next.js build or the Vercel deploy.

```text
desktop/
  package.json            # electron, electron-builder, electron-updater, @sentry/electron
  electron-builder.yml    # app id, icons, signing, mac and win targets, akunta:// protocol
  tsconfig.json
  build/
    icon.icns
    icon.ico
    entitlements.mac.plist
  src/
    main.ts               # app lifecycle, single instance lock, window creation
    window.ts             # BrowserWindow, saved bounds, offline screen
    navigation.ts         # what stays in the window and what opens in the browser
    downloads.ts          # native save dialog for exports and PDFs
    deepLinks.ts          # akunta:// handling on macOS and Windows
    menu.ts               # app menu and keyboard shortcuts
    tray.ts               # menu bar or tray icon
    watchFolder.ts        # receipts folder watcher
    notifications.ts      # native notifications
    updater.ts            # electron-updater wiring
    ipc.ts                # every IPC handler, validated
    preload.ts            # the only bridge into the page, exposed as window.akuntaDesktop
  static/
    offline.html          # shown when the server cannot be reached at launch
.github/workflows/desktop-release.yml
```

Changes inside the web app:

```text
lib/desktop/detect.ts           # isDesktop() for server and client, reads the user agent marker
lib/desktop/bridge.ts           # typed wrapper around window.akuntaDesktop, no-op in a browser
types/akunta-desktop.d.ts       # type for window.akuntaDesktop
app/api/desktop/version/route.ts  # min version check
app/api/desktop/summary/route.ts  # counts for notifications and the tray
```

## 6) Security Baseline for the Shell

1. `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` on every window.
2. The preload exposes a short list of named functions and nothing else. No `ipcRenderer` is passed through.
3. The bridge is exposed only when the page origin equals `AKUNTA_APP_URL`. Any other origin gets nothing.
4. Every IPC handler checks the sender frame's origin and validates its arguments with zod.
5. `will-navigate` and `setWindowOpenHandler` decide every navigation. Anything not on the allow list opens in the system browser through `shell.openExternal`, and only for `https:`, `mailto:` and `bankid:` URLs.
6. `webviewTag` is off. Remote modules are off. Permission requests (camera, microphone, geolocation) are denied, matching the `Permissions-Policy` header the web app already sends.
7. The session cookie is the same `httpOnly`, `secure`, `SameSite=Lax` cookie set in `lib/auth/cookies.ts`. The shell never reads it.
8. The watched folder reads only the folder the person chose, never follows symlinks out of it, and uploads only the file types the receipt upload already accepts.
9. Hardened runtime and notarisation on macOS. Signed installers and binaries on Windows.

## 7) Phased Delivery Roadmap

## Phase 0: Prove the Need (2 days)

1. Install the existing PWA from Chrome on macOS and Edge on Windows. It already ships with `public/sw.js`, `app/manifest.ts` and an install prompt.
2. Use it for real bookkeeping for a week, alongside two or three customers if possible.
3. Record every moment the browser gets in the way: file handling, exports, notifications, finding the window.
4. Use that list to confirm or reorder Phase 3.

Exit criterion: a written list of desktop needs, ranked by how often each came up.

## Phase 1: The Shell (1 week)

1. Scaffold `desktop/` with Electron, TypeScript, esbuild and electron-builder.
2. Single instance lock. A second launch focuses the existing window.
3. One `BrowserWindow` loading `AKUNTA_APP_URL/dashboard`. Unauthenticated users are sent to `/login` by `proxy.ts` as they are today.
4. Append `AkuntaDesktop/<version> (<platform>)` to the user agent so the server and the page can tell they are in the shell.
5. Save and restore window size, position and maximised state.
6. Navigation rules in `navigation.ts`:
   1. Stay in the window: the Akunta origin, `checkout.stripe.com` and `billing.stripe.com` (the billing flow in `components/billing/BillingActions.tsx` uses `window.location.assign`, and Stripe returns to the Akunta origin afterwards).
   2. Hand to the operating system: `bankid:` links, `mailto:` links.
   3. Open in the system browser: everything else, including the marketing pages (`/blog`, `/help`, `/pricing`, `/resources`, `/privacy`, `/terms`).
7. Downloads in `downloads.ts`: every `Content-Disposition` response opens a native save dialog with the suggested file name. This covers SIE (`/api/exports/sie`), Excel and account exports, invoice and quote PDFs, payslips, AGI, ROT/RUT request files and the VAT return XML.
8. Printing: Cmd+P / Ctrl+P calls `webContents.print()` with the native dialog.
9. A standard app menu (App, Edit, View, Window, Help) so copy, paste, undo, zoom and full screen behave as people expect.
10. Offline at launch: if the first load fails, show `static/offline.html` with a retry button that reloads the app URL. Once the app has loaded, the web app's own `/offline` page and receipt queue take over.
11. Unsigned development builds for both platforms from `npm run dist` inside `desktop/`.

Exit criterion: a person can sign in, do a full day of bookkeeping, export SIE, download an invoice PDF and pay for a plan inside the shell, with nothing opening where it should not.

## Phase 2: Web App Changes (3 to 4 days, in parallel with Phase 1)

1. Add `lib/desktop/detect.ts` with `isDesktopUserAgent()` for the server and `isDesktop()` for the client.
2. When running in the shell:
   1. Hide the PWA install hint and prompt (`components/mobile/InstallHint.tsx`, `lib/mobile/installPrompt.ts`).
   2. Hide the mobile tab bar if the window is narrow but the device is a desktop.
   3. Send logout to `/login` instead of the marketing home page (`components/layout/AppNav.tsx`, `components/layout/AppShellWrapper.tsx`).
   4. Skip the cookie banner text that refers to the website and keep only the essential consent record.
3. Service worker: keep it for the receipt queue, but in the shell use a network-first strategy for pages so a new deploy is never hidden behind a cached build.
4. Deep links for emails. Emails keep their normal https links, which is the only thing a mail client can open safely. Add an "Open in Akunta" handoff instead:
   1. `/invite/<token>`, `/welcome?token=...` and `/reset-password?token=...` show a small "Open in the Akunta app" button when the page is opened in a browser on a desktop OS.
   2. The button opens `akunta://invite/<token>` (and the matching paths), which the shell turns back into the same https path inside its own window.
   3. The shell registers `akunta://` on install and handles it in `deepLinks.ts`, including the cold-start case on Windows where the URL arrives in `argv`.
5. Add `app/api/desktop/version/route.ts`. The shell calls it at launch with its version. If it is older than `DESKTOP_MIN_VERSION`, the shell shows a blocking "Please update" screen and triggers the updater.
6. Check that `secure` cookies, the CSP in `next.config.mjs` and `X-Frame-Options: SAMEORIGIN` behave unchanged in the shell. They should, because the shell loads the real https origin and uses no frames.
7. Add `/login`, `/dashboard` and the desktop routes to the test suite with the desktop user agent set.

Exit criterion: the web app in an ordinary browser is unchanged, and in the shell it behaves like an installed application rather than a website.

## Phase 3: Desktop Features (2 to 3 weeks)

Ordered by expected value. Reorder from the Phase 0 list.

1. Drag and drop receipts:
   1. Drop files on the window or on the Dock or taskbar icon.
   2. The shell passes them to the page through `akuntaDesktop.onFilesDropped`, and the page sends them through the existing receipt upload path (`lib/mobile/receiptUpload.ts`) so OCR, review and the offline queue work exactly as they do on the web.
2. Watched receipts folder:
   1. The person chooses a folder in Settings (default `~/Documents/Akunta Receipts`).
   2. `watchFolder.ts` picks up new PDFs and images, uploads them to the business currently selected, then moves each file into a `Uploaded` subfolder so nothing is uploaded twice.
   3. Failures go to a `Failed` subfolder with a notification that says why.
   4. The watcher pauses when the person is signed out or the session has expired.
3. Native notifications:
   1. Add `app/api/desktop/summary/route.ts` returning counts the person is allowed to see: overdue invoices, receipts waiting for review, VAT return due dates, finished OCR jobs.
   2. The shell polls it every 15 minutes while open and shows a notification only when a number goes up.
   3. Clicking a notification opens the right page.
   4. A setting to turn each kind of notification off.
4. Menu bar or tray icon:
   1. Quick actions: Add receipt, New invoice, Open Akunta.
   2. A badge with the number of receipts waiting for review.
   3. Option to keep the app running in the tray when the window is closed, so the watched folder keeps working.
5. Keyboard shortcuts in `menu.ts`:
   1. Cmd/Ctrl+N new invoice, Cmd/Ctrl+Shift+N new receipt, Cmd/Ctrl+K search, Cmd/Ctrl+1 to 9 for the main sections, Cmd/Ctrl+, settings.
   2. Each shortcut navigates to an existing route, so the web app needs no new screens.
6. Business switcher in the app menu, using the same endpoint as `components/layout/BusinessSwitcher.tsx`.

Exit criterion: a receipt saved into the watched folder appears in review without the person opening the app, and every feature in this phase can be turned off.

## Phase 4: Distribution and Updates (1 week, mostly paperwork)

1. Apple Developer Program membership ($99 a year) and a Developer ID Application certificate.
2. Windows signing through Azure Trusted Signing. Without a signature, SmartScreen will warn people away from the installer.
3. electron-builder targets:
   1. macOS: universal `.dmg` and `.zip` (the zip feeds the updater), hardened runtime, notarised.
   2. Windows: NSIS installer, per-user install, signed.
4. `electron-updater` checks for updates at launch and every six hours, downloads in the background and asks to restart.
5. `.github/workflows/desktop-release.yml` builds, signs and publishes on any tag matching `desktop-v*`.
6. A download page on the website, with the platform detected from the user agent, linked from `/pricing` and `/resources`.
7. Release notes kept in `desktop/CHANGELOG.md` and shown in the update prompt.

Exit criterion: a person on a clean Mac and a clean Windows machine downloads, installs and signs in without a single security warning, and the next release updates itself.

## Phase 5: Hardening and Launch (1 week)

1. `@sentry/electron` in the main process, tagged with app version and platform.
2. Crash and hang reporting checked with deliberate failures in a test build.
3. Test matrix: macOS 14 and 15 on Apple Silicon and Intel, Windows 10 and 11, one high-DPI and one low-DPI display, light and dark mode.
4. Accessibility check of the shell's own screens (offline, update required, settings for the watched folder).
5. Security review of `preload.ts`, `ipc.ts` and `navigation.ts` against section 6.
6. Beta with five to ten customers for two weeks, then general release.

Exit criterion: no crash in the beta that is not understood and fixed, and no open security finding.

## 8) Week 1 Detailed Execution Plan (Phase 1 + Phase 2 Start)

## Day 1: Scaffold

1. Create `desktop/` with Electron, TypeScript, esbuild and electron-builder.
2. Single instance lock, one window loading `AKUNTA_APP_URL`, desktop user agent marker.
3. `npm run dev` inside `desktop/` points at `http://localhost:3000` for local work.

## Day 2: Navigation and Security

1. `navigation.ts` with the allow list from Phase 1.
2. Sandbox, context isolation and permission denial on every window.
3. Empty `preload.ts` with the origin check in place.

## Day 3: Downloads, Printing and Menu

1. Native save dialog for every export route listed in Phase 1.
2. Native print.
3. App menu and the basic Edit and View shortcuts.

## Day 4: Web App Detection

1. `lib/desktop/detect.ts` and `lib/desktop/bridge.ts`.
2. Hide the install hint and prompt in the shell.
3. Logout goes to `/login` in the shell.

## Day 5: Version Check and Offline

1. `app/api/desktop/version/route.ts` and the `DESKTOP_MIN_VERSION` variable.
2. `static/offline.html` and the launch retry.
3. Network-first service worker behaviour in the shell.

## Day 6: Deep Links

1. Register `akunta://` in `electron-builder.yml`.
2. `deepLinks.ts` for warm start and cold start on both platforms.
3. "Open in the Akunta app" button on invite, welcome and reset password pages.

## Day 7: Verification

1. Full day of bookkeeping inside the shell on macOS and Windows.
2. Billing checkout and portal round trip on Stripe test mode.
3. Every export downloads with the right file name.
4. Web app in Chrome, Safari and Firefox unchanged.

## 9) Definition of Done Per Phase

1. All tasks in the phase are complete.
2. `npm run typecheck`, `npm run lint` and `npm test` pass in the web app.
3. `npm run typecheck` and `npm run dist` pass in `desktop/`.
4. The web app is unchanged in an ordinary browser.
5. Behaviour in the shell is checked by hand on macOS and Windows.
6. Security rules in section 6 still hold.
7. The phase exit criterion is met.

## 10) Risks and Mitigations

1. Risk: the shell drifts into a second product with its own logic.
   Mitigation: the shell only navigates, saves files, notifies and watches a folder. Every business rule stays on the server.
2. Risk: a cached service worker build hides a deploy from desktop users.
   Mitigation: network-first pages in the shell and the version check at launch.
3. Risk: a compromised or unexpected page reaches native functions.
   Mitigation: origin check in the preload, sender check in every IPC handler, zod validation, sandboxed renderer.
4. Risk: the watched folder uploads the wrong files or uploads twice.
   Mitigation: strict file types, the `Uploaded` and `Failed` subfolders, upload only to the business shown in the tray, pause when signed out.
5. Risk: unsigned or unnotarised builds scare people away.
   Mitigation: signing and notarisation are part of the release workflow and the release fails without them.
6. Risk: old shells break after a server change.
   Mitigation: `DESKTOP_MIN_VERSION` forces an update before the shell can be used.
7. Risk: Stripe or BankID flows break inside the window.
   Mitigation: explicit allow list for Stripe hosts, `bankid:` handed to the operating system, and both tested on every release.
8. Risk: the effort is wasted if customers are happy with the browser.
   Mitigation: Phase 0 is cheap and decides whether Phase 3 is worth doing at all.

## 11) Estimated Timeline

1. Phase 0: 2 days.
2. Phase 1 and Phase 2: 1 to 1.5 weeks, run in parallel.
3. Phase 3: 2 to 3 weeks.
4. Phase 4: 1 week, with Apple and Azure enrolment started on day one because approval can take several days.
5. Phase 5: 1 week, plus a two week beta.

Total: about six to seven weeks to general release, with a usable internal build at the end of week two.
