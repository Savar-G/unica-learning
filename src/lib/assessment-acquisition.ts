import { ACTIVITY_CONSENT_COOKIE, getConsent, subscribeConsent, syncActivityCookie } from "./consent";
import { countablePath, referrerHost } from "./site-hits";
import { assistantSource } from "./visit-source";

const KEY = "unica:assessment-source";
const HEADER = "x-assessment-source";
const PAGE_KEY = "unica:assessment-page";
const PAGE_HEADER = "x-assessment-page";
const CHANNELS = ["chatgpt", "perplexity", "claude", "gemini", "copilot", "google", "bing", "meta", "flyer", "other", "unknown"] as const;
export const landingPaths = {
  home: "/", assessment: "/math-assessment", sample: "/sample-report", pricing: "/pricing", start: "/start",
} as const;
const publicPages = [
  "/math-assessment/ontario-grade-5",
  "/math-assessment/us",
  "/resources/math-workbook-placement",
  "/math-gap-checker",
  "/resources/high-school-math-assessment",
  "/our-story",
  "/compare",
  "/rewards",
  "/whats-included",
  "/curriculum",
  "/contact",
  "/privacy",
  "/terms",
  "/resources",
  "/blog",
  "/start/test",
  "/resources/bc-fsa-grade-4-and-7",
  "/resources/bc-grade-1-math-and-reading",
  "/resources/bc-grade-2-math-and-reading",
  "/resources/bc-grade-3-math-and-reading",
  "/resources/bc-grade-4-math-and-reading",
  "/resources/bc-grade-5-math-and-reading",
  "/resources/bc-grade-6-math-and-reading",
  "/resources/bc-grade-7-math-and-reading",
  "/resources/bc-proficiency-scale",
  "/resources/is-kumon-worth-it",
  "/resources/kumon-alternatives",
  "/resources/kumon-cost-bc",
  "/resources/kumon-vs-mathnasium",
  "/resources/tutor-cost-bc",
  "/blog/does-my-child-need-a-tutor",
  "/blog/emerging-in-math-report-card",
  "/blog/is-mathnasium-worth-it",
  "/blog/is-spirit-of-math-worth-it",
  "/blog/mathnasium-cost-bc",
  "/blog/oxford-learning-cost-bc",
  "/blog/sylvan-vs-kumon",
] as const;
const LANDINGS = ["home", "assessment", "sample", "pricing", "start", "guide", "other", ...publicPages] as const;
const EVIDENCE = ["tag", "referrer", "none"] as const;
export type AssessmentSource = {
  channel: typeof CHANNELS[number];
  landing: typeof LANDINGS[number];
  evidence: typeof EVIDENCE[number];
};

function landingGroup(path: string): AssessmentSource["landing"] {
  for (const [key, value] of Object.entries(landingPaths)) {
    if (value === path) return key as keyof typeof landingPaths;
  }
  if (path === "/start/test") return "start";
  if (/^\/(resources|blog)(\/|$)/.test(path)) return "guide";
  return "other";
}

function channelFor(source: string): AssessmentSource["channel"] {
  const assistant = assistantSource(source);
  if (assistant) return assistant;
  if (["google", "google.com", "google.ca"].includes(source)) return "google";
  if (["bing", "bing.com"].includes(source)) return "bing";
  if (["meta", "facebook", "instagram", "facebook.com", "instagram.com"].includes(source)) return "meta";
  return source === "flyer" ? "flyer" : "other";
}

function parse(value: string | null): AssessmentSource | null {
  if (!value || value.length > 96) return null;
  const parts = value.split(":");
  const channel = CHANNELS.find(c => c === parts[0]);
  const evidence = EVIDENCE.find(e => e === parts[1]);
  const landing = LANDINGS.find(l => l === parts[2]);
  if (!channel || !evidence || !landing || parts.length !== 3 || (channel === "unknown") !== (evidence === "none")) return null;
  return { channel, evidence, landing };
}

export function captureAssessmentSource(path: string) {
  const sync = () => {
    try {
      if (getConsent() !== "granted") {
        sessionStorage.removeItem(KEY);
        sessionStorage.removeItem(PAGE_KEY);
        return;
      }
      if (!countablePath(path) || parse(sessionStorage.getItem(KEY))) return;
      const query = new URLSearchParams(location.search);
      const tag = query.get("gclid") ? "google" : query.get("fbclid") ? "meta" : query.get("utm_source")?.trim().toLowerCase();
      const ref = referrerHost(document.referrer, location.hostname);
      const source = tag || ref;
      const channel = source ? channelFor(source) : "unknown";
      sessionStorage.removeItem(PAGE_KEY);
      sessionStorage.setItem(KEY, [channel, tag ? "tag" : ref ? "referrer" : "none", landingGroup(path)].join(":"));
      if (publicPages.some(page => page === path)) sessionStorage.setItem(PAGE_KEY, path);
    } catch { }
  };
  sync();
  return subscribeConsent(sync);
}

export function assessmentSourceHeader(): Record<string, string> {
  try {
    if (getConsent() !== "granted") return {};
    const value = sessionStorage.getItem(KEY);
    if (value && parse(value)) {
      syncActivityCookie("granted");
      const stored = sessionStorage.getItem(PAGE_KEY);
      const page = publicPages.find(path => path === stored);
      return page ? { [HEADER]: value, [PAGE_HEADER]: page } : { [HEADER]: value };
    }
  } catch { }
  return {};
}

export function acquisitionAllowed(headers: Pick<Headers, "get">) {
  return hasActivityGrant(headers.get("cookie"));
}

function hasActivityGrant(cookie: string | null) {
  return cookie?.split(";").some(c => c.trim() === `${ACTIVITY_CONSENT_COOKIE}=granted`) === true;
}

export function readAssessmentSource(headers: Headers): AssessmentSource | null {
  if (!acquisitionAllowed(headers)) return null;
  const source = parse(headers.get(HEADER));
  const path = headers.get(PAGE_HEADER);
  const page = publicPages.find(candidate => candidate === path);
  return source && page && landingGroup(page) === source.landing ? { ...source, landing: page } : source;
}

export function refreshAssessmentConsent() {
  try {
    if (getConsent() !== "granted") return false;
    syncActivityCookie("granted");
    return hasActivityGrant(document.cookie);
  } catch { return false; }
}

export function assessmentConsentHeaders(): Record<string, string> {
  return refreshAssessmentConsent() ? { "x-assessment-consent": "granted" } : {};
}
