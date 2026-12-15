/**
 * Static SQL migration guardrails (supabase/migrations/LOCK_ORDER.md).
 * Runs in scripts/repo-guard.mjs to catch Postgres lock-order inversions,
 * unbounded ALTER TABLE locks, missing SECURITY DEFINER search_path, and live-RPC
 * backward-compatibility oversights BEFORE the first review round.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { baseRevision, migrationContext, verifyRpc } from "./rpc-compat.mjs";
import { join } from "node:path";

import { statements, unboundedAlters } from "./sql-statements.mjs";

const LOCK_DOC = "supabase/migrations/LOCK_ORDER.md";

/** Strip `--` and block SQL comments while preserving line count and structure. */
export function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/--[^\n]*/g, "");
}

const FOR_LOCK = "\\bfor\\s+(?:key\\s+share|share|no\\s+key\\s+update|update)\\b";
const LOCK_DETECTORS = [
  { rank: 1, label: "auth.users", re: new RegExp(`\\bfrom\\s+auth\\.users\\b[\\s\\S]*?${FOR_LOCK}`, "i") },
  {
    rank: 2,
    label: "create_family/finish_claim",
    re: new RegExp(
      `(?:pg_advisory_xact_lock\\s*\\([^)]*create_family|\\bfrom\\s+(?:public\\.)?family_finish_claims\\b[\\s\\S]*?${FOR_LOCK}|\\b(?:public\\.)?create_family\\s*\\()`,
      "i",
    ),
  },
  {
    rank: 3,
    label: "parents",
    re: new RegExp(`\\bfrom\\s+(?:public\\.)?parents\\b(?![\\s\\S]*\\bskip\\s+locked\\b)[\\s\\S]*?${FOR_LOCK}`, "i"),
  },
  { rank: 4, label: "pg_advisory_xact_lock", re: /\bpg_advisory_xact_lock\s*\((?![^)]*create_family)/i },
  { rank: 5, label: "assessment_v2_attempts", re: new RegExp(`\\bfrom\\s+(?:public\\.)?assessment_v2_attempts\\b[\\s\\S]*?${FOR_LOCK}`, "i") },
  { rank: 6, label: "children", re: new RegExp(`\\bfrom\\s+(?:public\\.)?children\\b[\\s\\S]*?${FOR_LOCK}`, "i") },
];

/**
 * Checks ascending lock acquisition order inside one PL/pgSQL function body.
 * Tracks IF / ELSIF / ELSE / END IF branches and early RETURNs to avoid disjoint-branch false positives.
 */
export function findLockOrderViolation(cleanBody) {
  const stmts = cleanBody.split(";").map((s) => s.trim()).filter(Boolean);
  // Each frame: { baseRank, baseLabel, curRank, curLabel, exitRank, exitLabel, branchEnded }
  const stack = [{ baseRank: 0, baseLabel: "", curRank: 0, curLabel: "", exitRank: 0, exitLabel: "", branchEnded: false }];

  for (const stmt of stmts) {
    // Handle control-flow keywords at statement start (or after BEGIN/THEN).
    const trimmed = stmt.replace(/^(?:begin|loop)\b\s*/i, "");

    if (/^end\s+if\b/i.test(trimmed)) {
      if (stack.length > 1) {
        const frame = stack.pop();
        const mergedRank = frame.branchEnded ? frame.exitRank : Math.max(frame.exitRank, frame.curRank);
        const mergedLabel = frame.branchEnded ? frame.exitLabel : (frame.curRank >= frame.exitRank ? frame.curLabel : frame.exitLabel);
        const parent = stack[stack.length - 1];
        if (mergedRank > parent.curRank) {
          parent.curRank = mergedRank;
          parent.curLabel = mergedLabel;
        }
      }
      continue;
    }

    if (/^(?:elsif|else)\b/i.test(trimmed)) {
      if (stack.length > 1) {
        const frame = stack[stack.length - 1];
        if (!frame.branchEnded && frame.curRank > frame.exitRank) {
          frame.exitRank = frame.curRank;
          frame.exitLabel = frame.curLabel;
        }
        // `else` of `if found` / `if v_has_parent` runs only when no parent row existed.
        const resetToZero = /^else\b/i.test(trimmed) && frame.hasParentCheck;
        frame.curRank = resetToZero ? 0 : frame.baseRank;
        frame.curLabel = resetToZero ? "" : frame.baseLabel;
        frame.branchEnded = false;
      }
    } else {
      // A single semicolon-delimited chunk may open nested `IF ... THEN` headers (e.g. `if not v_has_parent then if ... then`).
      const ifHeaders = [...trimmed.matchAll(/\bif\b([\s\S]*?)\bthen\b/gi)];
      for (const h of ifHeaders) {
        const parent = stack[stack.length - 1];
        const noParentRow = /^\s*not\s+(?:found|v_has_parent)\b/i.test(h[1]);
        const hasParentCheck = /^\s*(?:found|v_has_parent)\b/i.test(h[1]);
        stack.push({
          baseRank: noParentRow ? 0 : parent.curRank,
          baseLabel: noParentRow ? "" : parent.curLabel,
          curRank: noParentRow ? 0 : parent.curRank,
          curLabel: noParentRow ? "" : parent.curLabel,
          exitRank: parent.curRank,
          exitLabel: parent.curLabel,
          branchEnded: false,
          hasParentCheck,
        });
      }
    }

    const top = stack[stack.length - 1];
    // Evaluate lock hits in this statement (in order of appearance).
    const hits = [];
    for (const det of LOCK_DETECTORS) {
      const m = det.re.exec(stmt);
      if (m) hits.push({ index: m.index, rank: det.rank, label: det.label });
    }
    hits.sort((a, b) => a.index - b.index);
    for (const hit of hits) {
      if (hit.rank < top.curRank) {
        return { prev: top.curLabel, prevRank: top.curRank, next: hit.label, nextRank: hit.rank };
      }
      if (hit.rank > top.curRank) {
        top.curRank = hit.rank;
        top.curLabel = hit.label;
      }
    }

    if (/\breturn\b/i.test(stmt) && !/\breturning\b/i.test(stmt)) {
      top.branchEnded = true;
    }
  }
  return null;
}

/** Checks one SQL migration file and returns violations. */
export function checkMigrationSql(relFile, rawSql, calledRpcs = new Set(), { historic = false, compatible } = {}) {
  const violations = [];
  let batch;
  try {
    batch = statements(rawSql);
    for (const absent of historic ? [] : unboundedAlters(batch)) {
      violations.push({
        rule: "migration-alter-lock-timeout", file: relFile,
        message: relFile + ": ALTER TABLE needs positive SET LOCAL " + absent.join(" and ") + " within BEGIN/COMMIT. See " + LOCK_DOC,
      });
    }
  } catch (error) {
    return [{ rule: "migration-syntax", file: relFile, message: relFile + ": " + error.message }];
  }

  for (const { stmt, before, source } of batch) {
    const def = stmt.CreateFunctionStmt;
    const hasDeletionMarker = def && /^\s*--\s*lock-order\s*:\s*deletion-only\b/im.test(before);
    if (!hasDeletionMarker && /\bfrom\s+(?:public\.)?parents\b[^;]*?\bfor\s+update\b/i.test(stripSqlComments(source))) {
      violations.push({
        rule: "migration-no-parents-for-update", file: relFile,
        message: relFile + ": use parents FOR SHARE. Only a deletion worker can carry -- lock-order: deletion-only.",
      });
    }
    const change = stmt.DropStmt ?? stmt.RenameStmt ?? stmt.AlterObjectSchemaStmt;
    if (["OBJECT_FUNCTION", "OBJECT_ROUTINE"].includes(change?.removeType ?? change?.renameType ?? change?.objectType)) {
      for (const obj of change.objects ?? [change.object]) {
        const name = obj.ObjectWithArgs.objname.at(-1).String.sval;
        if (calledRpcs.has(name)) violations.push({ rule: "migration-live-rpc-drop", file: relFile, message: relFile + ": cannot drop, move or rename live RPC " + name });
      }
    }
    if (!def) continue;
    const options = def.options?.map(o => o.DefElem) ?? [];
    const rawBody = options.find(o => o.defname === "as")?.arg.List.items[0].String.sval ?? "";
    const fn = { name: def.funcname.at(-1).String.sval, rawBody, cleanBody: stripSqlComments(rawBody), isReplace: def.replace };
    const hasCompatNote = /^\s*--\s*compat\s*:\s*\S/im.test(before);
    const definer = options.some(o => o.defname === "security" && o.arg.Boolean.boolval);
    const path = options.findLast(o => o.arg?.VariableSetStmt?.name === "search_path")?.arg.VariableSetStmt;
    if (definer && path?.kind !== "VAR_SET_VALUE") {
      violations.push({
        rule: "migration-security-definer-search-path",
        file: relFile,
        message: `${relFile} defines SECURITY DEFINER function \`${fn.name}\` without \`SET search_path = ...\`.`,
      });
    }

    if (!/--\s*lock-order\s*:\s*verified\b/i.test(fn.rawBody)) {
      const inv = findLockOrderViolation(fn.cleanBody);
      if (inv) {
        violations.push({
          rule: "migration-lock-order",
          file: relFile,
          message: `${relFile} function \`${fn.name}\` locks ${inv.next} (rank ${inv.nextRank}) after ${inv.prev} (rank ${inv.prevRank}). Follow canonical lock order in ${LOCK_DOC} (or annotate \`-- lock-order: verified\` if proven disjoint).`,
        });
      }
    }

    if (calledRpcs.has(fn.name) && compatible && !compatible(def)) {
      violations.push({
        rule: "migration-rpc-contract", file: relFile,
        message: relFile + ": cannot confirm base arguments, results, literal JSON fields and statuses for " + fn.name + ". Use a new versioned RPC.",
      });
    }
    if (fn.isReplace && calledRpcs.has(fn.name) && !hasCompatNote) {
      violations.push({
        rule: "migration-rpc-compat-note",
        file: relFile,
        message: `${relFile} replaces live RPC \`${fn.name}\` (called in src/) without a \`-- compat:\` note verifying origin/main parser compatibility before app deploy (${LOCK_DOC}).`,
      });
    }
  }

  return violations;
}

/** Returns the 14-digit timestamp prefix of a migration filename, or null for legacy names. */
function migrationTimestamp(filename) {
  const m = /^(\d{14})_/.exec(filename);
  return m ? m[1] : null;
}

/**
 * Checks every SQL migration whose 14-digit UTC timestamp is newer than `baseline.migrationSqlEnforceAfter`.
 * Historical migrations before the cutoff are never rewritten; every new migration is strictly enforced.
 */
export function checkMigrations(rootDir, baseline, srcFiles) {
  const migDir = join(rootDir, "supabase/migrations");
  if (!existsSync(migDir)) return { violations: [], tightenable: [] };
  const base = baseRevision(rootDir);
  const original = base && new Set(execFileSync("git", ["ls-tree", "--name-only", base + ":supabase/migrations"], {
    cwd: rootDir, encoding: "utf8",
  }).trim().split("\n").filter(f => f.endsWith(".sql")));
  const violations = [];
  const files = readdirSync(migDir).filter(f => f.endsWith(".sql")).sort();
  if (original) {
    const edits = execFileSync("git", ["diff", "--no-renames", "--diff-filter=MD", "--name-only", base, "--", "supabase/migrations/*.sql"],
      { cwd: rootDir, encoding: "utf8" }).trim();
    for (const file of edits ? edits.split("\n") : []) {
      violations.push({ rule: "migration-history", file, message: file + ": leave applied migrations intact. Add a new migration." });
    }
  }
  let callers, live;
  for (const file of files) {
    const ts = migrationTimestamp(file);
    const historic = (original ? original.has(file) : Boolean(baseline.migrationSqlHistoricThrough))
      && ts <= (baseline.migrationSqlHistoricThrough ?? "");
    if (baseline.migrationSqlEnforceAfter && (!ts || ts <= baseline.migrationSqlEnforceAfter) && (!original || original.has(file))) continue;
    const rel = "supabase/migrations/" + file;
    const raw = readFileSync(join(migDir, file), "utf8");
    if (historic) {
      // Existing batches were applied in an implicit transaction and used file-wide notes.
      violations.push(...checkMigrationSql(rel, raw, new Set(), { historic }));
      continue;
    }
    callers ??= migrationContext(rootDir, srcFiles, null);
    live ??= base ? migrationContext(rootDir, [], base) : new Set();
    const compatible = def => original?.has(file) || !live.has(def.funcname.at(-1).String.sval) || verifyRpc(rootDir, base, def);
    violations.push(...checkMigrationSql(rel, raw, new Set([...callers, ...live]), { compatible }));
  }
  return { violations, tightenable: [] };
}
