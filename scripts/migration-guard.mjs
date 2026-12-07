/**
 * Static SQL migration guardrails (supabase/migrations/LOCK_ORDER.md).
 * Runs in scripts/repo-guard.mjs (< 50 ms) to catch Postgres lock-order inversions,
 * unbounded ALTER TABLE locks, missing SECURITY DEFINER search_path, and live-RPC
 * backward-compatibility oversights BEFORE the first review round.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const LOCK_DOC = "supabase/migrations/LOCK_ORDER.md";

/** Strip `--` and block SQL comments while preserving line count and structure. */
export function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/--[^\n]*/g, "");
}

/** Extract `CREATE [OR REPLACE] FUNCTION ... AS $tag$ ... $tag$` blocks. */
export function extractSqlFunctions(rawSql) {
  const fns = [];
  const headerRe = /create\s+(?:or\s+replace\s+)?function\s+(?:(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?)\s*\([^)]*\)([\s\S]*?)\bas\s+(\$[a-z0-9_]*\$)/gi;
  let match;
  while ((match = headerRe.exec(rawSql)) !== null) {
    const name = match[1].toLowerCase();
    const attrsBefore = match[2];
    const tag = match[3];
    const bodyStart = match.index + match[0].length;
    const bodyEnd = rawSql.indexOf(tag, bodyStart);
    if (bodyEnd === -1) continue;
    const afterEnd = rawSql.indexOf(";", bodyEnd + tag.length);
    const attrsAfter = afterEnd === -1 ? rawSql.slice(bodyEnd + tag.length) : rawSql.slice(bodyEnd + tag.length, afterEnd);
    fns.push({
      name,
      isReplace: /^create\s+or\s+replace\b/i.test(match[0]),
      attrs: `${attrsBefore}\n${attrsAfter}`,
      rawBody: rawSql.slice(bodyStart, bodyEnd),
      cleanBody: stripSqlComments(rawSql.slice(bodyStart, bodyEnd)),
    });
    headerRe.lastIndex = afterEnd === -1 ? bodyEnd + tag.length : afterEnd + 1;
  }
  return fns;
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

/** Collects RPC names called via `.rpc("name")` in non-test src/ files. */
export function scanCalledRpcs(rootDir, srcFiles) {
  const rpcs = new Set();
  const re = /\.rpc\s*\(\s*["']([a-z_][a-z0-9_]*)["']/gi;
  for (const rel of srcFiles) {
    if (/\.test\.[cm]?[jt]sx?$/.test(rel)) continue;
    const raw = readFileSync(join(rootDir, rel), "utf8");
    if (!raw.includes(".rpc(")) continue;
    let m;
    while ((m = re.exec(raw)) !== null) rpcs.add(m[1].toLowerCase());
  }
  return rpcs;
}

/** Checks one SQL migration file and returns violations. */
export function checkMigrationSql(relFile, rawSql, calledRpcs = new Set()) {
  const violations = [];
  const cleanSql = stripSqlComments(rawSql);

  // 1. Bounded ALTER TABLE lock wait.
  const alterMatch = /\balter\s+table\b/i.exec(cleanSql);
  if (alterMatch) {
    const beforeAlter = cleanSql.slice(0, alterMatch.index);
    if (!/\bset\s+(?:local\s+)?lock_timeout\s*=/i.test(beforeAlter)) {
      violations.push({
        rule: "migration-alter-lock-timeout",
        file: relFile,
        message: `${relFile} runs ALTER TABLE without setting lock_timeout first. Add \`set local lock_timeout = '5s';\` before ALTER TABLE (${LOCK_DOC}).`,
      });
    }
  }

  // 2. No parents FOR UPDATE outside deletion-only workers (never cross a `;` statement boundary).
  const hasDeletionMarker = /--\s*lock-order\s*:\s*deletion-only\b/i.test(rawSql);
  if (!hasDeletionMarker && /\bfrom\s+(?:public\.)?parents\b[^;]*?\bfor\s+update\b/i.test(cleanSql)) {
    violations.push({
      rule: "migration-no-parents-for-update",
      file: relFile,
      message: `${relFile} locks public.parents FOR UPDATE. Use FOR SHARE (or annotate \`-- lock-order: deletion-only\` for deletion workers) to avoid 40P01 cycles with fence_family_write / child updates (${LOCK_DOC}).`,
    });
  }

  // 3–5. Per-function checks.
  const hasCompatNote = /--\s*compat\s*:/i.test(rawSql);
  for (const fn of extractSqlFunctions(rawSql)) {
    if (/\bsecurity\s+definer\b/i.test(fn.attrs) && !/\bset\s+search_path\s*=/i.test(fn.attrs)) {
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
  const calledRpcs = scanCalledRpcs(rootDir, srcFiles);
  const cutoff = baseline.migrationSqlEnforceAfter ?? "";
  const files = readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort();
  const violations = [];

  for (const file of files) {
    const ts = migrationTimestamp(file);
    if (cutoff && (!ts || ts <= cutoff)) continue;
    const raw = readFileSync(join(migDir, file), "utf8");
    violations.push(...checkMigrationSql(`supabase/migrations/${file}`, raw, calledRpcs));
  }

  return { violations, tightenable: [] };
}
