import { ACTIVITY_CONSENT_COOKIE, getConsent, subscribeConsent, syncActivityCookie } from "./consent";
import { countablePath, referrerHost } from "./site-hits";
import { assistantSource } from "./visit-source";

const KEY = "unica:assessment-source";
const HEADER = "x-assessment-source";
const CHANNELS = ["chatgpt", "perplexity", "claude", "gemini", "copilot", "google", "bing", "meta", "flyer", "other", "unknown"] as const;
const LANDINGS = ["home", "assessment", "sample", "pricing", "start", "guide", "other"] as const;
const EVIDENCE = ["tag", "referrer", "none"] as const;
export type AssessmentSource = {
  channel: typeof CHANNELS[number];
  landing: typeof LANDINGS[number];
  evidence: typeof EVIDENCE[number];
};

function landingGroup(path: string): AssessmentSource["landing"] {
  if (path === "/") return "home";
  if (path === "/math-assessment") return "assessment";
  if (path === "/sample-report") return "sample";
  if (path === "/pricing") return "pricing";
  if (path === "/start" || path === "/start/test") return "start";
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
  if (!value || value.length > 48) return null;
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
        return;
      }
      if (!countablePath(path) || parse(sessionStorage.getItem(KEY))) return;
      const query = new URLSearchParams(location.search);
      const tag = query.get("gclid") ? "google" : query.get("fbclid") ? "meta" : query.get("utm_source")?.trim().toLowerCase();
      const ref = referrerHost(document.referrer, location.hostname);
      const source = tag || ref;
      const channel = source ? channelFor(source) : "unknown";
      sessionStorage.setItem(KEY, [channel, tag ? "tag" : ref ? "referrer" : "none", landingGroup(path)].join(":"));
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
      return { [HEADER]: value };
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
  return acquisitionAllowed(headers) ? parse(headers.get(HEADER)) : null;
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
