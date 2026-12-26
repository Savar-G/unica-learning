import "server-only";
import type { AiClient } from "@/lib/ai-client";
import { reportModel } from "@/lib/assessment";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { loadReportComparison } from "@/lib/comparison-store";
import { sendEmail, sendEmailOnce, type MailTransport, type Sender } from "@/lib/email-delivery";
import { rebuildChildProfileNow } from "@/lib/child-profile-server";
import { queueFirstPagesNow } from "@/lib/first-pages-server";
import { addProfileAi, storeProfileFacts, type LearnerProfileStore, type ProfileBuild } from "@/lib/learner-profile";
import { profileAiClient } from "@/lib/learner-profile-ai";
import { learnerProfileStore } from "@/lib/learner-profile-store";
import { reportAlert, reportEmail, type ParentContact } from "@/lib/report-email";
import { reportJobStore, type ReportJobStore, type StoredReport } from "@/lib/report-job-store";
import { loadReportInputs, loadReportView, type ComparisonRead, type ReportInputs, type ReportReader } from "@/lib/report-loading";
import { secretKeyReportReader } from "@/lib/report-loading-server";
import { reportRowLedger, type ReportLedger } from "@/lib/report-row-ledger";
import { reportPath, type ReportView } from "@/lib/report-view";
import { newToken } from "@/lib/sign-in-link";
import { adminClient } from "@/lib/supabase-auth";
import { aiReport, aiReviewer, type AiOutcome, type WorkReviewer } from "@/lib/work-review";

type ParentEmail = Parameters<typeof reportAlert>[0]["parentEmail"];

const TO_SAVAR: Sender = { to: "savar" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface ReportJobOptions {
  reviewer?: WorkReviewer | null;
  transport?: MailTransport;
  ledger?: ReportLedger;
  reader?: ReportReader;
  comparison?: ComparisonRead;
  store?: ReportJobStore;
  profiles?: LearnerProfileStore;
  profileAi?: AiClient | null;
  rebuildChild?: (childId: string) => Promise<unknown>;
  email?: boolean;
  failureAlert?: boolean;
  firstPages?: ((assessmentId: string, origin: string) => Promise<unknown>) | null;
  mayEmail?: () => Promise<boolean>;
}

function database({ ledger, reader, comparison, store, profiles }: ReportJobOptions) {
  if (ledger && reader && comparison && store && profiles) return { ledger, reader, comparison, store, profiles };
  const admin = adminClient();
  if (!admin) return null;
  return {
    ledger: ledger ?? reportRowLedger(admin),
    reader: reader ?? secretKeyReportReader(admin),
    comparison: comparison ?? ((id: string) => loadReportComparison(admin, id)),
    store: store ?? reportJobStore(admin),
    profiles: profiles ?? learnerProfileStore(admin),
  };
}

export async function runReportJob(assessmentId: string, origin: string, options: ReportJobOptions = {}): Promise<void> {
  const db = database(options);
  if (!db) return;
  const { ledger: book, store } = db;
  const { reviewer, transport, profileAi, email = true, failureAlert = true } = options;
  const rebuildChild = options.rebuildChild ?? (options.profiles ? null : rebuildChildProfileNow);
  let profile: ProfileBuild | null = null;
  let childId: string | null = null;
  let placed = false;
  let usesV2Placement = false;
  let parentId: string | null = null;
  try {
    const inputs = await loadReportInputs(db.reader, assessmentId, db.comparison);
    if (!inputs) {
      console.error("[report] not a finished assessment", assessmentId);
      return;
    }
    const { assessment } = inputs;
    childId = assessment.childId;
    placed = assessment.placement.workingLevel !== null;
    usesV2Placement = assessment.placement.workbookStart !== undefined;
    parentId = assessment.parentId;
    const { report, ai } = await storeReport(store, inputs, reviewer === undefined ? aiReviewer(process.env, { feature: "report", parentId, childId, source: { kind: "assessment", id: assessmentId } }) : reviewer);
    if (placed) profile = await profileStep(assessmentId, () => storeProfileFacts(db.profiles, inputs));
    if (!email) {
      console.info("[report] built with no email", assessmentId);
    } else {
      const emailReader: ReportReader = {
        ...db.reader,
        profile: async (id) => id === assessment.id ? (profile?.profile ?? null) : null,
      };
      const [parent, loaded] = await Promise.all([store.parent(assessment.parentId), loadReportView(emailReader, report.id)]);
      if (!parent) throw new Error("parent not found: no row");
      if (!loaded) throw new Error("report view not found: no child or test row");
      const { view } = loaded;
      const url = `${origin}${reportPath(report.id)}`;

      const parentEmail = await emailParent(store, book, transport, report.id, view, { ...parent, id: assessment.parentId }, `${url}?src=email`, options.mayEmail);
      if (parentEmail === "not_allowed") console.info("[report] email no longer allowed: built with no email", assessmentId);
      else if (parentEmail !== "busy") {
        await alertSavar(book, transport, report.id, reportAlert({ view, parent, url: `${origin}/admin/reports/${report.id}/deck`, flags: assessment.placement.flags ?? [], help: assessment.help, parentEmail, ai }), parent.email, parent.phone ?? null);
      }
    }
  } catch (e) {
    console.error("[report] failed", assessmentId, message(e));
    if (failureAlert) await alertFailure(transport, assessmentId, message(e));
  }
  if (profile) await profileStep(assessmentId, () => addProfileAi(db.profiles, profile, { ai: profileAi === undefined ? profileAiClient(process.env, { feature: "learner_profile", parentId, childId, source: { kind: "assessment", id: assessmentId } }) : profileAi }));
  if (placed && childId && rebuildChild) await profileStep(assessmentId, () => rebuildChild(childId!));
  const firstPages = options.firstPages === undefined ? (options.profiles ? null : (id: string, o: string) => queueFirstPagesNow(id, o, "report")) : options.firstPages;
  if (placed && !usesV2Placement && childId && email && firstPages) await profileStep(assessmentId, () => firstPages(assessmentId, origin));
}

async function storeReport(store: ReportJobStore, inputs: ReportInputs, reviewer: WorkReviewer | null): Promise<{ report: StoredReport; ai?: AiOutcome }> {
  const { assessment: a, shownWork } = inputs;
  const existing = await store.report(a.id);
  if (existing) return { report: existing };

  const retake = a.placement.workingLevel === null;
  const comparison = retake ? undefined : await inputs.comparison();
  const { model, ai } = await aiReport({
    reviewer: retake ? null : reviewer,
    pieces: async () => inputs.reviewPieces(),
    store: store.reviews(a),
    build: (workReviews, reportText) => reportModel(a.placement, { comparison, workReviews, shownWork, reportText }),
  });
  const report = await store.insertReport({ assessmentId: a.id, parentId: a.parentId, childId: a.childId, model, questions: inputs.questions, minutes: inputs.minutes });
  if (report) return { report, ai };
  const raced = await store.report(a.id);
  if (!raced) throw new Error("report reload: no row");
  return { report: raced };
}

async function profileStep<T>(assessmentId: string, step: () => Promise<T>): Promise<T | null> {
  try {
    return await step();
  } catch (e) {
    console.error("[profile] failed", assessmentId, message(e));
    return null;
  }
}

async function emailParent(
  store: ReportJobStore,
  ledger: ReportLedger,
  transport: MailTransport | undefined,
  reportId: string,
  view: ReportView,
  parent: ParentContact & { id: string },
  url: string,
  mayEmail?: () => Promise<boolean>,
): Promise<ParentEmail | "busy" | "not_allowed"> {
  if (await ledger.parentEmailSent(reportId)) return { sent: true };
  const offer = view.model.level.working !== null && !(await store.unsubscribed(parent.id));
  const { token, hash } = newToken();
  const origin = new URL(url).origin;
  const email = reportEmail({ view, parentName: parent.name, url });
  if (mayEmail && !(await mayEmail().catch((e) => {
    console.error("[report] email check failed", reportId, message(e));
    return false;
  }))) return "not_allowed";
  const outcome = await sendEmailOnce(
    ledger,
    { report: reportId, email: "parent" },
    {
      sender: { to: "parent", from: "results-founders" },
      to: parent.email,
      replyTo: SUPPORT_EMAIL,
      ...(offer && { headers: { "List-Unsubscribe": `<${origin}/api/unsubscribe?t=${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }),
      ...email,
    },
    { transport, claimFields: { unsubscribe_hash: hash } },
  );
  switch (outcome.status) {
    case "busy":
      return "busy";
    case "sent":
      console.info("[report] parent email sent", reportId);
      return { sent: true };
    case "refused":
      console.error("[report] parent email failed", reportId, outcome.status, outcome.error);
      return { sent: false, reason: outcome.error };
    case "unknown":
      console.error("[report] parent email failed", reportId, outcome.status, outcome.error);
      return { sent: false, reason: outcome.error, uncertain: true };
  }
}

async function alertSavar(ledger: ReportLedger, transport: MailTransport | undefined, reportId: string, alert: { subject: string; text: string; html: string }, replyTo: string, phone: string | null) {
  const to = process.env.SIGNUP_NOTIFY_EMAIL;
  if (!to) return;
  const safeLedger: ReportLedger = { ...ledger, ...(ledger.keepCopy && { keepCopy: async (handle, key, copy) => {
    const redact = (value: string | undefined) => value && phone ? value.replaceAll(phone, "[phone removed]") : value;
    await ledger.keepCopy!(handle, key, { ...copy, message: { ...copy.message, text: redact(copy.message.text) ?? "", html: redact(copy.message.html) } });
  } }) };
  const outcome = await sendEmailOnce(safeLedger, { report: reportId, email: "alert" }, { sender: TO_SAVAR, to, replyTo, ...alert }, { transport });
  if (outcome.status === "sent") console.info("[report] alert sent", reportId);
  else if (outcome.status !== "busy") console.error("[report] alert failed", reportId, outcome.status, outcome.error);
}

async function alertFailure(transport: MailTransport | undefined, assessmentId: string, reason: string) {
  const to = process.env.SIGNUP_NOTIFY_EMAIL;
  if (!to) return;
  const outcome = await sendEmail(
    { sender: TO_SAVAR, to, subject: `Report FAILED for assessment ${assessmentId}`, text: `The report step failed: ${reason}\nAssessment id: ${assessmentId}`, log: { kind: "report_failure_alert" } },
    { transport },
  );
  if (outcome.status !== "sent") console.error("[report] failure alert failed", assessmentId, outcome.status, outcome.error);
}
