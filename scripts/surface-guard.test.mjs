import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { findLockOrderViolation } from "./migration-guard.mjs";
import { acceptsUnknownKeys, checkChangedSurfaces, checkCustomerCopy, checkIconPackages, rawTokenHexes, trustedReplies, warmTokens } from "./surface-guard.mjs";

function repo(t, files) {
  const root = mkdtempSync(join(tmpdir(), "surface-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, files);
  return root;
}

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

test("customer copy cannot name providers, tickets, founders or unreleased voice", (t) => {
  const page = (copy) => `export default function P() { return <p>${copy}</p>; }\n`;
  const root = repo(t, {
    "src/app/(site)/pricing/page.tsx": page("Paid through Stripe"),
    "src/app/(site)/privacy/page.tsx": page("We send photos through OpenRouter. Voice calls are optional."),
    "src/app/(site)/faq/page.tsx": page("Changed in UNI-412"),
    "src/app/(site)/our-story/page.tsx": page("Meet Savar and Cedric"),
    "src/components/hero.tsx": 'export const H = () => <img alt="Savar at a desk" src="/savar.png" />;\n',
    "src/components/badge.tsx": 'export const B = () => <img title={"Stripe"} />;\n',
    "src/components/label.tsx": 'export const L = ({ on }: { on: boolean }) => <p>{on ? "Stripe" : "Card"}</p>;\n',
    "src/components/kind.tsx": 'export const K = ({ k }: { k: string }) => <p data-kind={"Stripe"}>{k === "Stripe" && "Card"}</p>;\n',
    "src/components/maya-card.tsx": "export const M = ({ n }: { n: string }) => <p>{`${n} can start a voice call today`}</p>;\n",
    "src/components/plan-start-stuck.tsx": page("Stripe may still answer"),
    "src/components/checkout.tsx": 'import { stripe } from "@/lib/Stripe";\nexport const C = () => <a className="Stripe" href="/Stripe">{stripe("Stripe")}</a>;\n',
    "src/app/(product)/admin/page.tsx": page("Open it in Stripe"),
  });
  assert.deepEqual(checkCustomerCopy(root).map((v) => v.file).sort(), [
    "src/app/(site)/faq/page.tsx", "src/app/(site)/pricing/page.tsx", "src/components/badge.tsx", "src/components/hero.tsx", "src/components/label.tsx", "src/components/maya-card.tsx",
  ]);
});

test("a hard-coded Warm colour names the token to use", () => {
  const tokens = warmTokens("[data-look] { --ink: #0c0c0e; --accent: #ff6a3d; --g1: #ffc93c; --sun: #ffc93c; }");
  assert.deepEqual(rawTokenHexes(".a { color: #0C0C0E; border: 1px solid #123456 }", tokens), ["#0C0C0E is var(--ink)"]);
  assert.deepEqual(rawTokenHexes(".a { --local: #0c0c0e; color: var(--ink, #0c0c0e) } /* #ff6a3d */", tokens), []);
  assert.deepEqual(rawTokenHexes(".a { background: linear-gradient(#ff6a3d, var(--paper, #0c0c0e)) }", tokens), ["#ff6a3d is var(--accent)"]);
  assert.deepEqual(rawTokenHexes(".a { color: var(--a, var(--b, #0c0c0e)); background: var(--c, linear-gradient(#ff6a3d, #0c0c0e)) }", tokens), []);
  assert.deepEqual(rawTokenHexes(".a { background: #ffc93c }", tokens), ["#ffc93c is var(--sun)"]);
});

test("a reply counts as checked only when its type claims nothing", () => {
  const trusted = (line) => trustedReplies("src/components/x.tsx", `async function f(res: Response) { ${line} }`).length;
  for (const line of [
    "const a = await res.json() as Reply;",
    "const a = (await res.json()) as { ok: boolean };",
    "const a: Reply = await res.json();",
    "const a = await res.json();",
    "const a = await res.json().catch(() => null) as { ok?: boolean } | null;",
    "const a = (await res.json()).amount + 1;",
    "let a; a = (await res.json()).amount;",
  ]) assert.equal(trusted(line), 1, line);
  for (const line of [
    "const a: unknown = await res.json();",
    "const a = await res.json().catch(() => null) as { ok?: unknown } | null;",
    "const a = readReply(await res.json());",
    "return (await res.json())?.ok === true;",
  ]) assert.equal(trusted(line), 0, line);
});

test("changed files may keep old raw colours, casts and loose routes but not add any", (t) => {
  const root = repo(t, {
    "src/ds/styles/warm.css": "[data-look] { --ink: #0c0c0e; }\n",
    "src/components/old.css": ".a { color: #0c0c0e }\n",
    "src/components/old.tsx": "export const f = async (r: Response) => { const a = await r.json() as A; return a; };\n",
    "src/app/api/old/route.ts": "export const POST = async (request: Request) => Response.json(await request.json());\n",
  });
  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", ...args], { cwd: root, stdio: "pipe" });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD").toString().trim();
  const rules = () => checkChangedSurfaces(root, base).map((v) => `${v.rule}:${v.file}`).sort();
  write(root, {
    "src/components/old.css": ".a { color: #0c0c0e; margin: 0 }\n",
    "src/components/old.tsx": "export const f = async (r: Response) => { const b = await r.json() as A; return b; };\n",
  });
  assert.deepEqual(rules(), []);
  write(root, {
    "src/components/old.css": ".a { color: #0c0c0e; fill: #0c0c0e }\n",
    "src/components/new.tsx": "export const g = async (r: Response) => { const b = await r.json() as B; return b; };\n",
    "src/components/new.test.tsx": "export const g = async (r: Response) => { const b = await r.json() as B; return b; };\n",
  });
  assert.deepEqual(rules(), ["no-new-raw-token-hex:src/components/old.css", "no-new-unchecked-reply:src/components/new.tsx"]);
  write(root, {
    "src/components/old.css": "",
    "src/components/new.tsx": "",
    "src/app/api/old/route.ts": "export const POST = async (request: Request) => Response.json({ b: await request.json() });\n",
    "src/app/api/loose/route.ts": "const body = JSON.parse(await request.text());\n",
    "src/app/api/strict/route.ts": "const body = JSON.parse(raw); if (findUnknownKeysDeep(body, SHAPE).length) return bad();\n",
    "src/app/api/read/route.ts": "export const GET = () => Response.json({ ok: true });\n",
  });
  assert.deepEqual(rules(), ["new-route-rejects-unknown-keys:src/app/api/loose/route.ts"]);
  assert.deepEqual(checkChangedSurfaces(root, null), []);
});

test("a route's JSON body is found whatever the request is called", () => {
  for (const text of [
    "export async function POST(req: Request) { return save(await req.json()); }",
    "export const PATCH = withParent(async (incoming) => save(await incoming.clone().json()));",
    "async function read(r: NextRequest) { return r.json(); }",
  ]) assert.equal(acceptsUnknownKeys(text), true, text);
  for (const text of [
    "export async function POST(req: Request) { const b = await req.json(); if (findUnknownKeysDeep(b, SHAPE).length) return bad(); }",
    "export async function GET(req: Request) { const res = await fetch(URL); return Response.json(await res.json()); }",
  ]) assert.equal(acceptsUnknownKeys(text), false, text);
});

test("an icon library cannot be added", (t) => {
  const root = repo(t, { "package.json": JSON.stringify({ dependencies: { "lucide-react": "1.0.0", react: "19.0.0" } }) });
  assert.deepEqual(checkIconPackages(root).map((v) => v.rule), ["no-icon-library"]);
});

test("per-child checkout and bank locks follow the child row without an annotation", () => {
  const child = "perform 1 from public.children where id = c for no key update;";
  const lock = (key) => `perform pg_advisory_xact_lock(hashtextextended('${key}' || c::text, 0));`;
  const bank = "perform pg_advisory_xact_lock(hashtext('unica.bank_freeze_level'));";
  assert.equal(findLockOrderViolation(child + lock("report-checkout:") + lock("child-bank-state:") + bank), null);
  assert.equal(findLockOrderViolation(lock("report-checkout:") + child).next, "children");
  assert.equal(findLockOrderViolation(bank + lock("child-bank-state:")).next, "child-bank-state");
  assert.equal(findLockOrderViolation(child + lock("assessment_v2_claim:")).next, "pg_advisory_xact_lock");
});
