import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const registry = "scripts/database-tests.json";
const directory = "supabase/tests/";
const read = (root, file) => readFileSync(join(root, file), "utf8");
const valid = (file, fixture) => /^[a-zA-Z0-9_-]+\.(sql|[cm]js)$/.test(file) && ["first-book", "checkout"].includes(fixture);

// Previously unregistered probes include hosted-only scripts. Never run them by discovery.
// A test can be retired with its file, but a surviving test cannot lose its registration.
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
        message: file + " must exist and be registered in " + registry + " with the checkout or first-book fixture." });
    }
  }
  return violations;
}

// The caller supplies only clients in the disposable PostgreSQL cluster.
export async function runDatabaseTests({ checkout, firstBook, migration, checkoutRace }) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const tests = JSON.parse(read(root, registry));
  for (const [name, fixture] of Object.entries(tests)) {
    if (!valid(name, fixture)) throw Error("Invalid database test registration for " + name);
    const db = fixture === "first-book" ? firstBook : checkout;
    const file = directory + name;
    if (name.endsWith(".sql")) {
      const results = await db.query(read(root, file));
      if (![results].flat().some(result => result.command)) throw Error("Empty SQL test " + name);
    } else {
      const run = (await import(pathToFileURL(join(root, file)).href)).default;
      await run({ db, migration, race: fixture === "checkout" ? checkoutRace : undefined });
    }
    console.log("PASS " + file);
  }
}
