// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { setConsent } from "@/lib/consent";
import { AssessmentReportVisit } from "./assessment-report-visit";

afterEach(() => {
  localStorage.clear();
  document.cookie = "unica_activity_consent=; Max-Age=0; Path=/";
  vi.unstubAllGlobals();
});

it.each(["granted", "denied", "unset"] as const)("checks %s before posting from the first report visit", async choice => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  if (choice !== "unset") setConsent(choice);
  document.cookie = choice === "granted" ? "unica_activity_consent=; Max-Age=0; Path=/" : "unica_activity_consent=granted; Path=/";
  const record = vi.fn(async () => document.cookie);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<AssessmentReportVisit recordAction={async () => { await record(); }} />));
  if (choice === "granted") {
    expect(record).toHaveBeenCalledOnce();
    expect(await record.mock.results[0].value).toContain("unica_activity_consent=granted");
  } else expect(record).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
