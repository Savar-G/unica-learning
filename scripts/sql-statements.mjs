import { loadModule, parseSync, scanSync } from "libpg-query";

await loadModule();

// Scan from the previous statement boundary through the start of this function.
// Only real leading line comments count, regardless of where stmt_location puts them.
function leadingNotes(span) {
  const lines = [];
  for (const token of scanSync(span).tokens) {
    if (token.text === ";") lines.length = 0;
    else if (token.tokenName === "SQL_COMMENT") lines.push(token.text);
    else if (token.tokenName !== "C_COMMENT") break;
  }
  return lines.join("\n");
}

// libpg_query reports UTF-8 byte offsets, including when the migration has non-ASCII comments.
export function statements(sql) {
  const bytes = Buffer.from(sql);
  let end = 0;
  return parseSync(sql).stmts.map(({ stmt, stmt_location: start = 0, stmt_len: size }) => {
    const previous = end;
    end = size ? start + size : bytes.length;
    const before = stmt.CreateFunctionStmt ? leadingNotes(bytes.toString("utf8", previous, end)) : "";
    return { stmt, before, source: bytes.toString("utf8", start, end) };
  });
}

function bounded(setting) {
  if (!setting.is_local || setting.kind !== "VAR_SET_VALUE" || setting.args?.length !== 1) return false;
  const literal = setting.args[0].A_Const;
  const value = literal?.ival?.ival ?? literal?.sval?.sval;
  // Require whole milliseconds or larger. Sub-ms values can round to zero in Postgres.
  return /^\s*0*[1-9]\d*\s*(?:ms|s|min|h|d)?\s*$/.test(String(value));
}

function altersTable(stmt) {
  return Object.values(stmt).some(s => s.objtype === "OBJECT_TABLE" || s.relationType === "OBJECT_TABLE"
    || s.renameType === "OBJECT_TABLE" || s.renameType === "OBJECT_TABCONSTRAINT" || s.objectType === "OBJECT_TABLE")
    && Object.keys(stmt).some(key => /^(Alter|Rename)/.test(key));
}

export function unboundedAlters(batch) {
  const missing = [];
  let active = false;
  let settings = new Set();
  let saves = [];
  for (const { stmt, source } of batch) {
    const tx = stmt.TransactionStmt;
    const set = stmt.VariableSetStmt;
    if (tx) {
      const name = tx.savepoint_name;
      if (tx.kind === "TRANS_STMT_SAVEPOINT") {
        saves.push({ name, settings: new Set(settings) });
      } else if (["TRANS_STMT_ROLLBACK_TO", "TRANS_STMT_RELEASE"].includes(tx.kind)) {
        const index = saves.findLastIndex(s => s.name === name);
        if (index < 0) throw Error("Unknown SQL savepoint " + name);
        if (tx.kind === "TRANS_STMT_ROLLBACK_TO") settings = new Set(saves[index].settings);
        saves.length = index + Number(tx.kind === "TRANS_STMT_ROLLBACK_TO");
      } else {
        active = Boolean(tx.chain) || ["TRANS_STMT_BEGIN", "TRANS_STMT_START"].includes(tx.kind);
        settings.clear();
        saves = [];
      }
    } else if (set) {
      if (set.kind === "VAR_RESET_ALL") settings.clear();
      else if (active && bounded(set)) settings.add(set.name);
      else settings.delete(set.name);
    } else if ((stmt.DoStmt || stmt.CreateFunctionStmt) && /\balter\s+table\b/i.test(source)) {
      // Embedded SQL is opaque to the top-level parser, including changes to settings inside a DO block.
      missing.push(["bounds on top-level DDL (move ALTER TABLE out of the routine)"]);
      settings.clear();
    } else if (altersTable(stmt)) {
      const absent = ["lock_timeout", "statement_timeout"].filter(name => !settings.has(name));
      if (absent.length) missing.push(absent);
    } else if (stmt.DoStmt || stmt.CallStmt || JSON.stringify(stmt).includes('"sval":"set_config"')) {
      // A routine can change the session. Demand fresh bounds after opaque calls.
      settings.clear();
    }
  }
  return missing;
}
