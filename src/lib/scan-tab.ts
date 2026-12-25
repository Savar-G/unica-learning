export const SCAN_PATH = "/account/scan";

export const scanSignInPath = `/sign-in?next=${encodeURIComponent(SCAN_PATH)}`;

export const scanPageUrl = (origin: string) => `${origin}${SCAN_PATH}`;

export const SCAN_CHILD = "c";
export const scanChildPath = (child: string) => `${SCAN_PATH}?${SCAN_CHILD}=${encodeURIComponent(child)}`;

export const CONTINUE_HERE = "here";

export type ScanScreen = "camera" | "desktop";

// External (iPadOS Safari / Next.js): iPadOS Safari sends a desktop macOS User-Agent so Next.js userAgent() returns undefined instead of tablet.
export function scanScreen(deviceType: string | undefined, continueHere: boolean): ScanScreen {
  return continueHere || deviceType === "mobile" || deviceType === "tablet" ? "camera" : "desktop";
}

export const SCANNING_COOKIE = "unica_scanning";
export const SCANNING_SECONDS = 30 * 60;

export const scanPagePath = (workbookId: string, page: number) => `${SCAN_PATH}?w=${encodeURIComponent(workbookId)}&p=${page}`;

export const continueHerePath = (named: { workbookId: string; page: number } | null) =>
  named ? `${scanPagePath(named.workbookId, named.page)}&${CONTINUE_HERE}=1` : `${SCAN_PATH}?${CONTINUE_HERE}=1`;

export function pageCodeTarget(o: { scanning: boolean; scanAccess: boolean }): "scan" | "desk" {
  return o.scanning && o.scanAccess ? "scan" : "desk";
}
