import type { ParentPlan } from "@/lib/parent-plan";
import { statusFor, type CurriculumId } from "@/lib/signup";

export type ChildStage = "ended" | "active" | "first_book_coming" | "test_running" | "report_ready_bc" | "report_ready_waitlist" | "no_test";

export type ChildTab = "overview" | "progress" | "workbooks" | "scan_pages" | "maya" | "assessment" | "account";

export type OpeningPage = "start_test" | "continue_or_wait" | "report_start_free_month" | "report_waitlist" | "overview";

export type TestFact = { state: "none" } | { state: "running" } | { state: "report_ready"; curriculum: CurriculumId };

export interface ChildStageFacts {
  test: TestFact;
  cardSaved: boolean;
  delivered: boolean;
  plan: ParentPlan["kind"];
}

export interface TabSwitches {
  progress: boolean;
  maya: boolean;
  scanPages: boolean;
}

export interface StageView {
  stage: ChildStage;
  opensOn: OpeningPage;
  tabs: ChildTab[];
  readOnly: boolean;
}

function stageOf({ test, cardSaved, delivered, plan }: ChildStageFacts): ChildStage {
  if (plan === "ended") return "ended";
  if (delivered) return "active";
  if (cardSaved) return "first_book_coming";
  if (test.state === "running") return "test_running";
  if (test.state === "none") return "no_test";
  return statusFor(test.curriculum) === "reserved" ? "report_ready_bc" : "report_ready_waitlist";
}

const OPENS_ON: Record<ChildStage, OpeningPage> = {
  ended: "overview",
  active: "overview",
  first_book_coming: "overview",
  test_running: "continue_or_wait",
  report_ready_bc: "report_start_free_month",
  report_ready_waitlist: "report_waitlist",
  no_test: "start_test",
};

function tabsOf(stage: ChildStage, on: TabSwitches): ChildTab[] {
  if (OPENS_ON[stage] !== "overview") return ["assessment", "account"];
  const delivered = stage !== "first_book_coming";
  return [
    "overview",
    ...(on.progress ? (["progress"] as const) : []),
    "workbooks",
    ...(stage === "active" && on.scanPages ? (["scan_pages"] as const) : []),
    ...(delivered && on.maya ? (["maya"] as const) : []),
    "assessment",
    "account",
  ];
}

export function childStage(facts: ChildStageFacts, switches: TabSwitches): StageView {
  const stage = stageOf(facts);
  return { stage, opensOn: OPENS_ON[stage], tabs: tabsOf(stage, switches), readOnly: stage === "ended" };
}
