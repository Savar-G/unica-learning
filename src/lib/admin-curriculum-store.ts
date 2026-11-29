import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import type {
  CurriculumFounder, CurriculumRows, CurriculumSheetStatus, MethodRow, MissingSheetRow, SignoffRow, SignoffStamp, SignoffWriteRow,
} from "@/lib/admin-curriculum";

// The Curriculum page's reads and writes (UNI-284). The tables are service-role only (migration
// 20261129204500_bank_curriculum_signoffs), so the page and the route call this with adminClient() after the admin check.

export interface CurriculumLevelKey {
  /** The Unica level, "3". */
  level: string;
  source: string;
  /** The source's level of the method records, "C". */
  sourceLevel: string;
}

export interface Actor {
  id: string;
  email: string;
}

export type SignoffWrite = SignoffWriteRow;

export interface CurriculumStore {
  read(key: CurriculumLevelKey): Promise<CurriculumRows>;
  /** The status of these sheets of a level only: the sidebar badge's read, cut off at `signal`. */
  openerSheets(level: string, codes: readonly string[], signal?: AbortSignal): Promise<Pick<MissingSheetRow, "sheet_code" | "status">[]>;
  /** One founder's stored sign-off times in a level (approved or withdrawn): the route's check for a stale page. */
  signoffStamps(level: string, founder: CurriculumFounder): Promise<SignoffStamp[]>;
  /** The admin_users name of a signed-in admin, or null. */
  adminName(userId: string): Promise<string | null>;
  saveSignoffs(level: string, rows: readonly SignoffWrite[], actor: Actor, at: string): Promise<void>;
  saveSheet(level: string, sheetCode: string, status: CurriculumSheetStatus, actor: Actor, at: string): Promise<void>;
}

/** An in-memory store for tests. `names`: admin_users names by user id. */
export function memoryCurriculumStore(seed: Partial<CurriculumRows> & { names?: Record<string, string> } = {}) {
  const state = {
    methods: [...(seed.methods ?? [])] as MethodRow[],
    // The memory store keeps each row's note too, so a test can read it back.
    signoffs: [...(seed.signoffs ?? [])] as (SignoffRow & { note?: string })[],
    sheets: [...(seed.sheets ?? [])] as MissingSheetRow[],
    names: { ...(seed.names ?? {}) },
  };
  const store: CurriculumStore = {
    async read() { return { methods: [...state.methods], signoffs: [...state.signoffs], sheets: [...state.sheets] }; },
    async openerSheets(level, codes) { return state.sheets.filter((s) => s.level === level && codes.includes(s.sheet_code)).map(({ sheet_code, status }) => ({ sheet_code, status })); },
    async signoffStamps(level, founder) {
      return state.signoffs.filter((s) => s.level === level && s.founder === founder).map(({ scope, topic_number, updated_at }) => ({ scope, topic_number, updated_at }));
    },
    async adminName(userId) { return Object.hasOwn(state.names, userId) ? state.names[userId] : null; },
    async saveSignoffs(level, rows, actor, at) {
      for (const r of rows) {
        const same = (s: SignoffRow & { note?: string }) => s.level === level && s.scope === r.scope && s.topic_number === r.topic_number && s.founder === r.founder;
        state.signoffs = [...state.signoffs.filter((s) => !same(s)), { level, ...r, updated_at: at, updated_by_email: actor.email }];
      }
    },
    async saveSheet(level, sheetCode, status, actor, at) {
      state.sheets = [...state.sheets.filter((s) => !(s.level === level && s.sheet_code === sheetCode)), { level, sheet_code: sheetCode, status, updated_at: at, updated_by_email: actor.email }];
    },
  };
  return { store, state };
}

const fail = (what: string, error: { message: string }) => new Error(`[curriculum] ${what}: ${error.message}`);

export function supabaseCurriculumStore(db: SupabaseClient<Database>): CurriculumStore {
  return {
    async read({ level, source, sourceLevel }) {
      const [methods, signoffs, sheets] = await Promise.all([
        db.from("bank_reference_topic_methods").select("topic_number, status, record").eq("source", source).eq("level", sourceLevel).order("topic_number"),
        db.from("bank_curriculum_signoffs").select("level, scope, topic_number, founder, approved, updated_at, updated_by_email").eq("level", level),
        db.from("bank_curriculum_missing_sheets").select("level, sheet_code, status, updated_at, updated_by_email").eq("level", level),
      ]);
      if (methods.error) throw fail("method records", methods.error);
      if (signoffs.error) throw fail("sign-offs", signoffs.error);
      if (sheets.error) throw fail("missing sheets", sheets.error);
      return { methods: methods.data, signoffs: signoffs.data, sheets: sheets.data };
    },
    async openerSheets(level, codes, signal) {
      let read = db.from("bank_curriculum_missing_sheets").select("sheet_code, status").eq("level", level).in("sheet_code", [...codes]);
      if (signal) read = read.abortSignal(signal);
      const { data, error } = await read;
      if (error) throw fail("missing sheets", error);
      return data;
    },
    async signoffStamps(level, founder) {
      const { data, error } = await db.from("bank_curriculum_signoffs").select("scope, topic_number, updated_at").eq("level", level).eq("founder", founder);
      if (error) throw fail("sign-off times", error);
      return data;
    },
    async adminName(userId) {
      const { data, error } = await db.from("admin_users").select("name").eq("user_id", userId).limit(1);
      if (error) throw fail("admin name", error);
      return data[0]?.name ?? null;
    },
    async saveSignoffs(level, rows, actor, at) {
      if (!rows.length) return;
      const { error } = await db.from("bank_curriculum_signoffs")
        .upsert(rows.map((r) => ({ level, ...r, updated_by: actor.id, updated_by_email: actor.email, updated_at: at })), { onConflict: "level,scope,topic_number,founder" });
      if (error) throw fail("save sign-off", error);
    },
    async saveSheet(level, sheetCode, status, actor, at) {
      const { error } = await db.from("bank_curriculum_missing_sheets")
        .upsert({ level, sheet_code: sheetCode, status, updated_by: actor.id, updated_by_email: actor.email, updated_at: at }, { onConflict: "level,sheet_code" });
      if (error) throw fail("save sheet", error);
    },
  };
}
