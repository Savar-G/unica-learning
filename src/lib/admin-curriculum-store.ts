import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database";
import {
  isBulkSave, latestStamp, sameStamp, stampMicros, storedStampFor,
  type CurriculumRows, type CurriculumSheetStatus, type MethodRow, type MissingSheetRow, type SaveResult, type SignoffRow, type SignoffSave,
} from "@/lib/admin-curriculum";

// The Curriculum page's reads and writes (UNI-284). The tables are service-role only (migration
// 20261129204500_bank_curriculum_signoffs), so the page and the route call this with adminClient() after the admin check.
// A sign-off saves through save_curriculum_signoffs (migration 20261129215500): one transaction, locked per level and
// founder, that compares the time the page saw and writes with a time later than every stored one of that founder.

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

export interface CurriculumStore {
  read(key: CurriculumLevelKey): Promise<CurriculumRows>;
  /** Only the founders' sign-offs of a level: what the admin bank pages show (UNI-267). */
  signoffs(level: string): Promise<SignoffRow[]>;
  /** The status of these sheets of a level only: the sidebar badge's read, cut off at `signal`. */
  openerSheets(level: string, codes: readonly string[], signal?: AbortSignal): Promise<Pick<MissingSheetRow, "sheet_code" | "status">[]>;
  /** The admin_users name of a signed-in admin, or null. */
  adminName(userId: string): Promise<string | null>;
  /**
   * Compares and saves in one step: "stale" when the stored time is not save.expectedUpdatedAt, else every row of the
   * save with one new time (returned exactly as stored). `at`: the memory store's clock; the database uses its own.
   */
  saveSignoffs(level: string, save: SignoffSave, actor: Actor, at: string): Promise<SaveResult>;
  saveSheet(level: string, sheetCode: string, status: CurriculumSheetStatus, actor: Actor, at: string): Promise<void>;
}

type MemorySignoff = SignoffRow & { note: string };

/**
 * An in-memory store for tests, with the database function's rules: the compare, and a new time later than every
 * stored time of that level and founder (a late request with an older clock never lowers it). `names`: admin_users
 * names by user id.
 */
export function memoryCurriculumStore(seed: Partial<CurriculumRows> & { names?: Record<string, string> } = {}) {
  const state = {
    methods: [...(seed.methods ?? [])] as MethodRow[],
    signoffs: (seed.signoffs ?? []).map((s) => ({ note: "", ...s })) as MemorySignoff[],
    sheets: [...(seed.sheets ?? [])] as MissingSheetRow[],
    names: { ...(seed.names ?? {}) },
  };
  const store: CurriculumStore = {
    async read() { return { methods: [...state.methods], signoffs: [...state.signoffs], sheets: [...state.sheets] }; },
    async signoffs(level) { return state.signoffs.filter((s) => s.level === level).map((s) => ({ level: s.level, scope: s.scope, topic_number: s.topic_number, founder: s.founder, approved: s.approved, updated_at: s.updated_at, updated_by_email: s.updated_by_email })); },
    async openerSheets(level, codes) { return state.sheets.filter((s) => s.level === level && codes.includes(s.sheet_code)).map(({ sheet_code, status }) => ({ sheet_code, status })); },
    async adminName(userId) { return Object.hasOwn(state.names, userId) ? state.names[userId] : null; },
    async saveSignoffs(level, save, actor, at) {
      const mine = state.signoffs.filter((s) => s.level === level && s.founder === save.founder);
      if (!sameStamp(storedStampFor(save, mine), save.expectedUpdatedAt)) return { status: "stale" };
      const latest = latestStamp(mine.map((s) => s.updated_at));
      const stamp = latest !== null && stampMicros(at) <= stampMicros(latest) ? new Date(Math.floor(stampMicros(latest) / 1000) + 1).toISOString() : at;
      for (const topic of save.topics) {
        const same = (s: MemorySignoff) => s.level === level && s.scope === save.scope && s.topic_number === topic && s.founder === save.founder;
        const before = state.signoffs.find(same);
        state.signoffs = [...state.signoffs.filter((s) => !same(s)), {
          level, scope: save.scope, topic_number: topic, founder: save.founder, approved: save.approved,
          note: isBulkSave(save) && before ? before.note : save.note, updated_at: stamp, updated_by_email: actor.email,
        }];
      }
      return { status: "saved", updatedAt: stamp };
    },
    async saveSheet(level, sheetCode, status, actor, at) {
      state.sheets = [...state.sheets.filter((s) => !(s.level === level && s.sheet_code === sheetCode)), { level, sheet_code: sheetCode, status, updated_at: at, updated_by_email: actor.email }];
    },
  };
  return { store, state };
}

const fail = (what: string, error: { message: string }) => new Error(`[curriculum] ${what}: ${error.message}`);

/** The function's refusal of a stale page (raise ... using errcode = 'PT409'). */
const isStaleError = (error: { code?: string; message: string }) => error.code === "PT409" || error.message.includes("curriculum_stale");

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
    async signoffs(level) {
      const { data, error } = await db.from("bank_curriculum_signoffs").select("level, scope, topic_number, founder, approved, updated_at, updated_by_email").eq("level", level);
      if (error) throw fail("sign-offs", error);
      return data;
    },
    async openerSheets(level, codes, signal) {
      let read = db.from("bank_curriculum_missing_sheets").select("sheet_code, status").eq("level", level).in("sheet_code", [...codes]);
      if (signal) read = read.abortSignal(signal);
      const { data, error } = await read;
      if (error) throw fail("missing sheets", error);
      return data;
    },
    async adminName(userId) {
      const { data, error } = await db.from("admin_users").select("name").eq("user_id", userId).limit(1);
      if (error) throw fail("admin name", error);
      return data[0]?.name ?? null;
    },
    async saveSignoffs(level, save, actor) {
      // The expected time goes back exactly as the database gave it, microseconds and all.
      const { data, error } = await db.rpc("save_curriculum_signoffs", {
        p_level: level, p_scope: save.scope, p_founder: save.founder, p_topic_numbers: save.topics, p_approved: save.approved, p_note: save.note,
        p_expected_updated_at: save.expectedUpdatedAt, p_actor_id: actor.id, p_actor_email: actor.email,
      });
      if (error) {
        if (isStaleError(error)) return { status: "stale" };
        throw fail("save sign-off", error);
      }
      return { status: "saved", updatedAt: data };
    },
    async saveSheet(level, sheetCode, status, actor, at) {
      const { error } = await db.from("bank_curriculum_missing_sheets")
        .upsert({ level, sheet_code: sheetCode, status, updated_by: actor.id, updated_by_email: actor.email, updated_at: at }, { onConflict: "level,sheet_code" });
      if (error) throw fail("save sheet", error);
    },
  };
}
