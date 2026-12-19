import { assessmentConsentHeaders } from "@/lib/assessment-acquisition";
import type { Province } from "@/lib/assessment";
import { WAITLIST_ROUTE, type CardRequest, type ReportSrc, type WaitlistRequest, type WaitlistResult } from "@/lib/next-step";
import { track } from "@/lib/track";

export const postNextStep = async <T,>(url: string, body: CardRequest | WaitlistRequest): Promise<{ status: number; result: T | null }> => {
  try {
    const consent = url === WAITLIST_ROUTE ? assessmentConsentHeaders() : {};
    const res = await fetch(url, { method: "POST", headers: { ...consent, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, result: (await res.json()) as T };
  } catch {
    return { status: 0, result: null };
  }
};

export function waitlistAnswer(status: number, result: WaitlistResult | null): "joined" | "already" | null {
  if (status !== 200 || result?.ok !== true) return null;
  return result.state === "joined" || result.state === "already" ? result.state : null;
}

export async function joinReportWaitlist(reportId: string, src: ReportSrc, province: Province) {
  const { status, result } = await postNextStep<WaitlistResult>(WAITLIST_ROUTE, { report: reportId });
  if (status === 401) return "signed_out";
  const joined = waitlistAnswer(status, result);
  if (!joined) return "error";
  track("waitlist_join", { src, curriculum: province, status: joined });
  return joined;
}

export function reportStepSignInPath() {
  const { pathname, search, hash } = location;
  return '/sign-in?next=' + encodeURIComponent(pathname + search + hash);
}
