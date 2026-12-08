import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";
import { importsOf } from "./engine-guard.mjs";

const LEGACY_GENERATOR = new Set([
  "workbook-generator", "workbook-generator-items", "workbook-item-plan", "workbook-step-items",
  "workbook-plan", "workbook-quality", "workbook-wording", "workbook-edit", "workbook-edit-store",
  "workbook-job", "workbook-job-store", "workbook-job-deps", "workbook-job-server", "workbook-job-memory",
  "workbook-sample", "workbook-sample-book", "workbook-sample-profiles",
].map(name => `src/lib/${name}`));

// Keep both the read paths and their fixtures independent of the modules deleted at v2 cutover.
const PRINTED_BOOK_READERS = [
  /^src\/lib\/(?:scan-|parent-(?:schedule|workbook-answers|problem-explanation)|workbook-scan-)/,
  /^src\/lib\/(?:admin-(?:store|production)|report-(?:book-one|loading|view)|workbook-(?:solve-check|solve-summary|run-progress|ship(?:-store)?))\./,
  /^src\/lib\/(?:database|stored-workbook|workbook-(?:print-contract|page-content|plan-data|item-data|run-record|edit-record|printed-wording|maya-operation|render))\.ts$/,
  /^src\/lib\/(?:maya-practice\/|printed-book\.fixture\.ts$)/,
  /^src\/(?:components\/admin-workbook-runs\.tsx$|app\/\(product\)\/tutor\/page\.test\.ts$)/,
  /^scripts\/(?:maya-practice-cli|scan-crops-hosted)\.ts$/,
];

function sourcePath(from, target) {
  if (target.startsWith("@/")) return posix.normalize(`src/${target.slice(2)}`);
  if (target.startsWith(".")) return posix.normalize(posix.join(posix.dirname(from), target));
  return target;
}

export function checkPrintedBookImports(root, files, read = file => readFileSync(join(root, file), "utf8")) {
  return files.filter(file => PRINTED_BOOK_READERS.some(pattern => pattern.test(file))).flatMap(file => {
    const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
    return importsOf(source).flatMap(({ target }) => {
      if (!target) return [];
      const path = sourcePath(file, target).replace(/\.[cm]?[jt]sx?$/, "");
      return LEGACY_GENERATOR.has(path) ? [{
        rule: "printed-book-imports",
        file,
        message: `${file} imports the v1 generator module ${target}. Use stored book data or a frozen reader fixture.`,
      }] : [];
    });
  });
}
