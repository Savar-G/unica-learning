import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";

const dedicated = new Set([
  "src/lib/maya-gate/gate.test.ts",
  "src/lib/maya-gate/word-count-grade-1.test.ts",
  "src/lib/maya-gate/word-count-grade-4.test.ts",
  "src/lib/scan-binding-scale-chromium.test.ts",
  "src/lib/scan-binding-scale-2-chromium.test.ts",
  "src/lib/scan-binding-scale-3-chromium.test.ts",
]);

export function trackedUnits() {
  const paths = execFileSync("git", ["ls-files", "-z", "--", "src"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  return paths.split("\0").filter(file => file.endsWith(".test.ts") && !file.startsWith("src/lib/workbook-v2/") && !dedicated.has(file));
}

export function digest(files) {
  return createHash("sha256").update(JSON.stringify([...files].sort())).digest("hex");
}

// Line-safe GitHub outputs. Timings never decide membership, only which runner owns each file.
export const pack = value => gzipSync(JSON.stringify(value)).toString("base64");
export const unpack = value => JSON.parse(gunzipSync(Buffer.from(value, "base64"), { maxOutputLength: 1024 * 1024 }));
const emit = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT, name + "=" + value + "\n");

export function combine(outputs, expected) {
  const times = new Map();
  if (Object.keys(outputs).length !== 8) throw Error("Expected exactly eight unit shards");
  for (let i = 1; i <= 8; i++) {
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
    emit("expected", digest(trackedUnits()));
    const timings = process.env.RESTORED ? JSON.parse(readFileSync(path, "utf8")) : {};
    emit("timings", pack(timings));
  } else if (process.argv[2] === "verify") {
    const timings = combine(JSON.parse(process.env.RECEIPTS), process.env.EXPECTED);
    console.log("Verified " + Object.keys(timings).length + " distinct unit files across all eight shards.");
    writeFileSync(path, JSON.stringify(timings));
  } else throw Error("Expected plan or verify");
}
