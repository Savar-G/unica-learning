import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const registry = "scripts/database-tests.json";
const directory = "supabase/tests/";
const read = (root, file) => readFileSync(join(root, file), "utf8");
const valid = (file, fixture) => /^[a-zA-Z0-9_-]+\.(sql|[cm]js)$/.test(file)
  && (["first-book", "checkout"].includes(fixture) || (fixture === "isolated" && !file.endsWith(".sql")));

export function checkDatabaseTests(root, base) {
  if (!base) return [];
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const prior = new Set(git("ls-tree", "-rz", "--name-only", base, "--", registry, directory).split("\0"));
  const old = prior.has(registry) ? JSON.parse(git("show", base + ":" + registry)) : {};
  const dir = join(root, directory);
  const entries = existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }) : [];
  const files = new Set(entries.filter(entry => !entry.isDirectory())
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).replaceAll("\\", "/")));
  const tests = existsSync(join(root, registry)) ? JSON.parse(read(root, registry)) : {};
  const violations = [];
  for (const name of new Set([...files, ...Object.keys(tests)])) {
    const file = directory + name;
    if (prior.has(file) && !Object.hasOwn(old, name) && !Object.hasOwn(tests, name)) continue;
    if (!files.has(name) || !valid(name, tests[name])) {
      violations.push({ rule: "database-test", file,
        message: file + " must exist and be registered in " + registry + " with the checkout, first-book or isolated fixture." });
    }
  }
  return violations;
}

export async function runFixtureGroups(tests, run) {
  const groups = new Map();
  for (const [name, fixture] of Object.entries(tests)) {
    if (!valid(name, fixture)) throw Error("Invalid database test registration for " + name);
    const key = fixture === "isolated" ? name : fixture;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(name);
  }
  const results = await Promise.allSettled([...groups.values()].map(async names => {
    for (const name of names) await run(name, tests[name]);
  }));
  const errors = results.filter(result => result.status === "rejected").map(result => result.reason);
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, "Database checks failed");
}

export async function runDatabaseTests({ checkout, firstBook, connect, migration, checkoutRace, only }) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const tests = JSON.parse(read(root, registry));
  await runFixtureGroups(only === undefined ? tests : { [only]: tests[only] }, async (name, fixture) => {
    const db = fixture === "isolated" ? await connect() : fixture === "first-book" ? firstBook : checkout;
    const file = directory + name;
    if (name.endsWith(".sql")) {
      const results = await db.query(read(root, file));
      if (![results].flat().some(result => result.command)) throw Error("Empty SQL test " + name);
    } else {
      const run = (await import(pathToFileURL(join(root, file)).href)).default;
      await run({ db, migration, race: fixture === "checkout" ? checkoutRace : undefined });
    }
    console.log("PASS " + file);
  });
}
