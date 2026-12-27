import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

export const RUNS_ALONE = "src/app/api/workbook-v2-book-checks/route.test.ts";

export function trackedUnits() {
  const paths = execFileSync("git", ["ls-files", "-z", "--", "src"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return paths.split("\0").filter(file => file.endsWith(".test.ts") && !file.startsWith("src/lib/workbook-v2/") && file !== RUNS_ALONE);
}

export function digest(files) {
  return createHash("sha256").update(JSON.stringify([...files].sort())).digest("hex");
}

export const pack = value => gzipSync(JSON.stringify(value)).toString("base64");
export const unpack = value => JSON.parse(gunzipSync(Buffer.from(value, "base64"), { maxOutputLength: 1024 * 1024 }));
const emit = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT, name + "=" + value + "\n");

export function unitShards(activeRuns) {
  return Array.from({ length: activeRuns === "1" ? 12 : 8 }, (_, i) => i + 1);
}

export function combine(outputs, expected, shards) {
  const times = new Map();
  if (!Array.isArray(shards) || ![8, 12].includes(shards.length) || shards.some((id, i) => id !== i + 1)) {
    throw Error("Invalid unit shard plan");
  }
  if (Object.keys(outputs).length !== shards.length) throw Error("Expected exactly " + shards.length + " unit shards");
  for (const i of shards) {
    const encoded = outputs["shard_" + i];
    if (!encoded) throw Error("Missing unit shard " + i);
    const entries = unpack(encoded);
    if (!Array.isArray(entries) || entries.length === 0) throw Error("Empty unit shard " + i);
    for (const row of entries) {
      if (!Array.isArray(row) || row.length !== 2) throw Error("Invalid unit result");
      const [file, ms] = row;
      if (typeof file !== "string" || !Number.isFinite(ms) || ms < 0) throw Error("Invalid unit result");
      if (times.has(file)) throw Error("Duplicate unit result for " + file);
      times.set(file, ms);
    }
  }
  if (digest(times.keys()) !== expected) throw Error("Executed unit files differ from the tracked suite");
  return Object.fromEntries(times);
}

export default class UnitReceipt {
  onTestRunEnd(modules, errors, reason) {
    if (reason !== "passed" || errors.length) return;
    const missing = modules.filter(mod => mod.state() !== "passed" || mod.children.allTests("passed").next().done);
    if (missing.length) throw Error("No passing cases in " + missing.map(mod => mod.relativeModuleId).join(", "));
    const rows = modules.map(mod => {
      const { duration, collectDuration, setupDuration, prepareDuration, environmentSetupDuration } = mod.diagnostic();
      return [mod.relativeModuleId, Math.ceil(duration + collectDuration + setupDuration + prepareDuration + environmentSetupDuration)];
    });
    emit("shard_" + process.env.UNIT_SHARD, pack(rows));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const path = join(process.env.RUNNER_TEMP, "main-unit-times.json");
  if (process.argv[2] === "plan") {
    emit("shards", JSON.stringify(unitShards(process.env.ACTIVE_RUNS)));
    emit("expected", digest(trackedUnits()));
    const timings = process.env.RESTORED ? JSON.parse(readFileSync(path, "utf8")) : {};
    emit("timings", pack(timings));
  } else if (process.argv[2] === "verify") {
    const shards = JSON.parse(process.env.UNIT_SHARDS);
    const timings = combine(JSON.parse(process.env.RECEIPTS), process.env.EXPECTED, shards);
    console.log("Verified " + Object.keys(timings).length + " distinct unit files across " + shards.length + " shards.");
    writeFileSync(path, JSON.stringify(timings));
  } else throw Error("Expected plan or verify");
}
