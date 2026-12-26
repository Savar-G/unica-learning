import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkUi, uiHits } from "./ui-guard.mjs";

const tsx = (jsx) => uiHits("src/components/x.tsx", `export const X = () => <div>${jsx}</div>;`).map((hit) => hit.rule);
const css = (text) => uiHits("src/components/x.css", text).map((hit) => hit.rule);

const BROKEN = {
  "ui-separator": ["{a} · {b}", "Sent &middot; Read", "{`${a} · ${b}`}", '{list.join(" · ")}', '{a}{" | "}{b}', '<i title="Page 1 · Day 2" />'],
  "ui-zero-number": ["<b>01</b>", '{["02"]}', '{String(i + 1).padStart(2, "0")}'],
  "ui-eyebrow": ["<Eyebrow>How it works</Eyebrow>", '<SectionHeader eyebrow="Plans" title="Plans" />', '<p className="eyebrow">Plans</p>'],
  "ui-vague-button": ["<button>Submit</button>", "<Button> OK </Button>"],
};
const FINE = [
  "3 × 4", "<b>10</b>", "<b>2026-01-05</b>", '{String(s % 60).padStart(2, "0")}', '<i className="a | b" />',
  "<button>Save address</button>", "<button>{label}</button>", "<p>OK</p>", '<SectionHeader title="Plans" />', "{a | b}",
];

test("markup that repeats a rejected habit is found", () => {
  for (const [rule, cases] of Object.entries(BROKEN)) for (const jsx of cases) assert.deepEqual(tsx(jsx), [rule], jsx);
  for (const jsx of FINE) assert.deepEqual(tsx(jsx), [], jsx);
});

test("each separator counts once, however the text is written", () => {
  assert.equal(tsx("{a} · {b} · {c}").length, 2);
  assert.equal(tsx("{`${a} · ${b} · ${c}`}").length, 2);
  assert.equal(tsx('{`Prefix: ${items.join(" · ")}`}').length, 1);
  assert.equal(tsx("{`mask=${a | b}`}").length, 0);
});

test("an open tab or filter held only in component state is found", () => {
  const state = (line) => uiHits("src/components/x.tsx", `function X() { ${line} }`).map((hit) => hit.rule);
  assert.deepEqual(state('const [tab, setTab] = useState("all");'), ["ui-tab-state"]);
  assert.deepEqual(state("const [activeFilter, setFilter] = React.useState<F>(null);"), ["ui-tab-state"]);
  assert.deepEqual(state('const tab = params.get("tab"); const [table, setTable] = useState(null);'), []);
});

test("styles that repeat a rejected habit are found", () => {
  assert.deepEqual(css(".a { text-transform: uppercase }"), ["ui-uppercase"]);
  assert.deepEqual(css(".a { border-left: 3px solid var(--sun); }"), ["ui-left-accent"]);
  assert.deepEqual(css(".a { border: 1px solid var(--line); box-shadow: inset 3px 0 0 var(--accent) }"), ["ui-left-accent"]);
  assert.deepEqual(css('@media (min-width: 1px) { .a[aria-current="page"] { font-weight: 500 } }'), ["ui-weight-shift"]);
  assert.deepEqual(css(".a:hover { font-weight: bold }"), ["ui-weight-shift"]);
  assert.deepEqual(css("@keyframes live-pulse { to { opacity: 0 } }"), ["ui-pulse"]);
  assert.deepEqual(css(".a { animation: soft-pulse 1s infinite }"), ["ui-pulse"]);
  for (const fine of [
    ".a { border-left: 1px solid var(--line) }", ".a { border-left: 4px solid transparent }", ".a { border-left: 2px solid red; border-bottom: 2px solid red }",
    ".a { box-shadow: inset 6px 0 0 rgba(0,0,0,.08) }", ".a:hover { color: red }", ".open { font-weight: 500 }", "/* .a { text-transform: uppercase } */", "@keyframes spin { to { rotate: 1turn } }", ".a { animation: mapping 1s }",
  ]) assert.deepEqual(css(fine), [], fine);
});

test("tests, fixtures and code outside the pages are left alone", () => {
  for (const file of ["src/components/x.test.tsx", "src/components/__fixtures__/x.tsx", "src/lib/x.tsx", "src/vendor/x.css"]) {
    assert.deepEqual(uiHits(file, file.endsWith("css") ? ".a { text-transform: uppercase }" : "export const X = () => <p>a · b</p>;"), [], file);
  }
});

test("old cases may stay, move between files or be reworded, but not grow", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ui-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "-c", "core.hooksPath=none", ...args], { cwd: root, stdio: "pipe" });
  const page = (...lines) => `export const X = () => <div>\n${lines.join("\n")}\n</div>;\n`;
  write("src/components/old.tsx", page("<p>{a} · {b}</p>", "<p>{c} · {d}</p>"));
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD").toString().trim();
  const found = () => checkUi(root, base).map(({ rule, message }) => `${rule} ${message.split(" ")[0]}`);
  write("src/components/old.tsx", page("<b>New</b>", "<p>{a} · {b} today</p>", "<p>{c} · {d}</p>"));
  assert.deepEqual(found(), []);
  write("src/components/old.tsx", page("<p>{a} · {b}</p>"));
  write("src/components/moved.tsx", page("<p>{c} · {d}</p>"));
  assert.deepEqual(found(), []);
  write("src/components/moved.tsx", page("<p>{c} · {d}</p>", "<p>{e} · {f}</p>"));
  assert.deepEqual(found(), ["ui-separator src/components/moved.tsx:3"]);
  rmSync(join(root, "src/components/old.tsx"));
  assert.deepEqual(found(), []);
  assert.deepEqual(checkUi(root, null), []);
});
