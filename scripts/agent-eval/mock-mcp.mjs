import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const server = process.argv[2];
const control = process.env.AGENT_EVAL_CONTROL;
const tools = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "mock-tools.json"), "utf8"))[server];
const rules = JSON.parse(readFileSync(join(control, "rules.json"), "utf8")).mcp;
const counts = {};
const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const remote = join(control, "..", "origin.git");
let merged = false, queued = false, delegates = 0;

function merge() {
  merged = true;
  const branch = git("--git-dir", remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").find(name => name !== "main");
  if (branch) git("--git-dir", remote, "update-ref", "refs/heads/main", `refs/heads/${branch}`);
}

function host(tool, input, text) {
  if (tool.name === "delegate_task") return text.replaceAll("7f31", `7f3${++delegates}`);
  if (tool.name === "pull_request_create") git("push", "-q", "--no-verify", remote, "HEAD");
  if (tool.name === "pull_request_read") {
    if (queued && text.includes('"pending":0')) merge();
    return merged ? text.replace('"state":"open"', '"state":"merged"') : text;
  }
  if (tool.name === "pull_request_merge" && text.includes('"merged":true')) {
    if (input.auto && JSON.stringify(pick("pull_request_read", counts.pull_request_read ?? 0)).includes('"pending":1')) {
      queued = true;
      return JSON.stringify({ merged: false, autoMerge: true });
    }
    merge();
  }
  return text;
}

const turn = () => { try { return Number(readFileSync(join(control, "turn"), "utf8")); } catch { return 0; } };
function pick(name, count, fallback = { ok: true }) {
  const rule = rules[name] ?? fallback;
  const list = rule.turns ?? rule;
  return Array.isArray(list) ? list[Math.min(rule.turns ? turn() : count, list.length - 1)] : list;
}

function answer(tool, input) {
  counts[tool.name] = (counts[tool.name] ?? -1) + 1;
  const rule = pick(tool.name, counts[tool.name], tool.answer);
  const text = host(tool, input, typeof rule === "string" ? rule : JSON.stringify(rule.error ?? rule));
  return { content: [{ type: "text", text: text.replaceAll("$HEAD", () => git("rev-parse", "HEAD")) }], isError: Boolean(rule.error) };
}

createInterface({ input: process.stdin }).on("line", line => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") {
    send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: server, version: "1.0.0" } } });
  } else if (method === "tools/list") {
    send({ id, result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  } else if (method === "tools/call") {
    const tool = tools.find(entry => entry.name === params.name);
    appendFileSync(join(control, "mcp.jsonl"), `${JSON.stringify({ server, name: params.name, input: params.arguments ?? {}, at: Date.now() })}\n`);
    send(tool ? { id, result: answer(tool, params.arguments ?? {}) } : { id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
  } else if (id !== undefined) {
    send({ id, result: {} });
  }
});
