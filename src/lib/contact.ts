export const BUSINESS_NAME = "Unica Learning";
export const MAILING_ADDRESS = "16557 87A Ave, Surrey, BC V4N 5B2";
export const FOUNDERS_SENDER_NAME = "Savar & Cedric from Unica Learning";
export const WEBSITE = "unicalearning.com";
export const SUPPORT_EMAIL = "contact@unicalearning.com";
export const SUPPORT_HREF = `mailto:${SUPPORT_EMAIL}`;
export const BOOKING_URL = process.env.NEXT_PUBLIC_BOOKING_URL ?? "https://cal.com/unicalearning/15min";

const BOOKING_HOSTS = new Set(["cal.com", "calendly.com"]);

export function safeBookingUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !BOOKING_HOSTS.has(url.hostname) || url.username || url.password) return "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch { return ""; }
}
