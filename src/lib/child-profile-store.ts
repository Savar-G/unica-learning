import "server-only";
import { readMarkHistory } from "@/lib/mark-history";
import { markingCommand } from "@/lib/scan-marking-reader";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reportCallsUnreliable, type Grade, type SkillState } from "@/lib/assessment";
import type { ChildProfileStore } from "@/lib/child-profile";
import { toJson, type Database } from "@/lib/database";
import { workbookStandardsFor } from "@/lib/workbook-store";
import { LEARNING_COLUMNS, fromRow } from "@/lib/learning-style";

const message = (error: { message: string }) => error.message;

// External (PostgREST): silently caps every response at max-rows (default 1,000) without error, requiring pagination.
const HISTORY_PAGE = 1000;

export function childProfileStore(admin: SupabaseClient<Database>): ChildProfileStore {
  async function testExists(id: string) {
    const { data, error } = await admin.from("assessments").select("id").eq("id", id).maybeSingle();
    if (error) throw new Error(`child profile test check: ${message(error)}`);
    return data !== null;
  }
  async function historyOf(childId: string) {
    const rows: { standard: string; state: SkillState }[] = [];
    for (let after = 0; ;) {
      const { data, error } = await admin.from("skill_state_history").select("id, standard, state").eq("child_id", childId).gt("id", after).order("id", { ascending: true }).limit(HISTORY_PAGE);
      if (error) throw new Error(`skill state history load: ${message(error)}`);
      if (data.length === 0) return rows;
      rows.push(...data.map((r) => ({ standard: r.standard, state: r.state })));
      after = data[data.length - 1].id;
    }
  }
  return {
    async marks(childId) {
      const owner = await admin.from("children").select("parent_id").eq("id", childId).maybeSingle();
      if (owner.error || !owner.data) throw new Error("marking_profile_owner");
      const parent = owner.data.parent_id, command = markingCommand(admin);
      for (let attempt = 0; attempt < 3; attempt++) {
        const revision = await command("revision", parent, null, null, { child: childId });
        if (typeof revision !== "number") throw new Error("marking_profile_revision");
        const items = await readMarkHistory(admin, parent, childId, { revision });
        if (!items) continue;
        if (await command("revision", parent, null, null, { child: childId }) === revision) return { revision, items };
      }
      throw new Error("marking_profile_changed");
    },
    async current(childId) {
      const { data, error } = await admin.from("child_profiles").select("revision, build_token, built_at, schema_version, profile").eq("child_id", childId).maybeSingle();
      if (error) throw new Error(`child profile load: ${message(error)}`);
      return data && { revision: data.revision, buildToken: data.build_token, builtAt: new Date(data.built_at).toISOString(), schemaVersion: data.schema_version, profile: data.profile };
    },
    async inputs(childId) {
      const [child, tests, profiles] = await Promise.all([
        admin.from("children").select(`parent_id, grade, ${LEARNING_COLUMNS}`).eq("id", childId).maybeSingle(),
        admin.from("assessments").select("id, completed_at").eq("child_id", childId).eq("status", "completed"),
        admin.from("learner_profiles").select("assessment_id").eq("child_id", childId),
      ]);
      for (const [read, r] of [["child", child], ["tests", tests], ["learner profiles", profiles]] as const) {
        if (r.error) throw new Error(`child profile ${read} load: ${message(r.error)}`);
      }
      if (!child.data) return null;
      const stored = new Set((profiles.data ?? []).map((p) => p.assessment_id));
      const latest = (tests.data ?? []).filter((t) => stored.has(t.id) && t.completed_at)
        .sort((a, b) => Date.parse(b.completed_at!) - Date.parse(a.completed_at!))[0];
      let profile: unknown = undefined;
      if (latest) {
        const one = await admin.from("learner_profiles").select("profile").eq("assessment_id", latest.id).maybeSingle();
        if (one.error) throw new Error(`child profile learner profile load: ${message(one.error)}`);
        profile = one.data?.profile;
      }
      const buildId = (profile as { buildId?: unknown } | undefined)?.buildId;
      const answers = fromRow(child.data);
      return {
        parentId: child.data.parent_id,
        grade: child.data.grade as Grade,
        learning: answers && { styles: answers.styles, interests: answers.interests, feeling: answers.feeling, goal: answers.goal, weeklyTime: answers.weeklyTime },
        assessment: latest ? { assessmentId: latest.id, completedAt: new Date(latest.completed_at!).toISOString(), buildId: typeof buildId === "string" ? buildId : null, profile } : null,
      };
    },
    async save({ childId, parentId, assessmentId, profile, skillChanges, markingRevision, skillStatesPending }, expected, signal) {
      const refusal = async (error: { code: string; message: string }): Promise<"changed" | { refused: string }> => {
        if (error.code === "23505" || (error.code === "23503" && error.message.includes("child_profiles_assessment_id_child_id_fkey"))) return "changed";
        if (error.code === "55000" && error.message.includes("family_scope") && assessmentId && !(await testExists(assessmentId))) return "changed";
        if (error.code === "23503" || error.code === "55000") return { refused: error.message };
        throw new Error(`child profile save: ${message(error)}`);
      };
      if (markingRevision !== undefined) {
        const call = admin.rpc("save_marked_child_profile", {
          p_child: childId, p_parent: parentId, p_marking_revision: markingRevision, p_assessment: assessmentId,
          p_expected: expected?.buildToken ?? null, p_schema_version: profile.schemaVersion, p_profile: toJson(profile),
          p_changes: toJson({ pending: skillStatesPending ?? false, rows: (skillChanges?.rows ?? []).map((c) => ({ standard: c.standard, state: c.state, reason: c.reason, evidence: c.evidence, evidence_at: c.evidenceAt })) }),
          p_tests: [...(skillChanges?.tests ?? [])],
        });
        const { data, error } = await (signal ? call.abortSignal(signal) : call);
        if (error) return refusal(error);
        if (data === null) return "changed";
        const row: unknown = data;
        if (!row || typeof row !== "object" || !("revision" in row) || !("build_token" in row) || typeof row.revision !== "number" || typeof row.build_token !== "string") throw new Error("marking_profile_save");
        return { revision: row.revision, buildToken: row.build_token };
      }
      if (skillChanges?.rows.length) {
        const { data, error } = await admin.rpc("save_child_profile_and_skill_changes_from_tests", {
          p_child: childId, p_parent: parentId, p_assessment: assessmentId, p_expected: expected?.buildToken ?? null,
          p_schema_version: profile.schemaVersion, p_profile: toJson(profile),
          p_changes: toJson(skillChanges.rows.map((c) => ({ standard: c.standard, state: c.state, reason: c.reason, evidence: c.evidence, evidence_at: c.evidenceAt }))),
          p_tests: [...skillChanges.tests],
        });
        if (error) return refusal(error);
        if (data === null) return "changed";
        const stored = data as { revision: number; build_token: string };
        return { revision: stored.revision, buildToken: stored.build_token };
      }
      const row = {
        parent_id: parentId, assessment_id: assessmentId, revision: (expected?.revision ?? 0) + 1, build_token: crypto.randomUUID(),
        schema_version: profile.schemaVersion, profile: toJson(profile), built_at: new Date().toISOString(),
      };
      const write = expected === null
        ? admin.from("child_profiles").insert({ ...row, child_id: childId }).select("revision, build_token")
        : admin.from("child_profiles").update(row).eq("child_id", childId).eq("build_token", expected.buildToken).select("revision, build_token");
      const { data, error } = await (signal ? write.abortSignal(signal) : write);
      if (error) return refusal(error);
      return data.length > 0 ? { revision: data[0].revision, buildToken: data[0].build_token } : "changed";
    },
    async skillInputs(childId) {
      const [tests, profiles, reports, book, history] = await Promise.all([
        admin.from("assessments").select("id, completed_at").eq("child_id", childId).eq("status", "completed"),
        admin.from("learner_profiles").select("assessment_id, profile").eq("child_id", childId),
        admin.from("reports").select("assessment_id, reliability:model->reliability").eq("child_id", childId),
        admin.from("workbooks").select("id,parent_id").eq("child_id", childId).eq("status", "shipped").order("number", { ascending: false }).limit(1).maybeSingle(),
        historyOf(childId),
      ]);
      for (const [read, r] of [["tests", tests], ["learner profiles", profiles], ["reports", reports], ["workbook", book]] as const) {
        if (r.error) throw new Error(`skill state ${read} load: ${message(r.error)}`);
      }
      const finished = new Map((tests.data ?? []).flatMap((t) => (t.completed_at ? [[t.id, new Date(t.completed_at).toISOString()] as const] : [])));
      const reported = new Set((reports.data ?? []).map((r) => r.assessment_id));
      const unreliable = new Set((reports.data ?? []).filter(reportCallsUnreliable).map((r) => r.assessment_id));
      let workbookStandards: string[] = [];
      if (book.data) {
        try { workbookStandards = await workbookStandardsFor(admin, book.data.parent_id, book.data.id); }
        catch (error) { throw new Error(`skill state workbook questions load: ${error instanceof Error ? error.message : "failed"}`); }
      }
      return {
        tests: (profiles.data ?? []).flatMap((p) => {
          const completedAt = finished.get(p.assessment_id);
          return completedAt && reported.has(p.assessment_id) ? [{ assessmentId: p.assessment_id, completedAt, profile: p.profile, unreliable: unreliable.has(p.assessment_id) }] : [];
        }),
        workbookStandards,
        history,
      };
    },
  };
}
