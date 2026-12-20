/**
 * When to show the quiet "Add Akunta to your home screen" hint.
 * Pure functions, tested in tests/mobile.test.ts.
 */

export const INSTALL_HINT_DISMISSED_KEY = "akunta.installHint.dismissedAt";

export type InstallPlatform = "ios" | "android" | "other";

/** iPadOS reports itself as a Mac, so touch points tell the two apart. */
export function detectInstallPlatform(userAgent: string, maxTouchPoints = 0): InstallPlatform {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "ios";
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  return "other";
}

export function shouldShowInstallHint(input: {
  platform: InstallPlatform;
  /** Already running from the home screen. */
  standalone: boolean;
  /** Stored dismissal, if any. Once dismissed, the hint stays away. */
  dismissedAt: string | null;
  /** A deferred beforeinstallprompt event is available (Chrome on Android). */
  canPrompt: boolean;
}): boolean {
  if (input.standalone) return false;
  if (input.dismissedAt) return false;
  if (input.platform === "ios") return true;
  return input.canPrompt;
}
