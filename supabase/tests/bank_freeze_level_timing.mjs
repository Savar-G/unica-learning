import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => readFileSync(resolve(ROOT, file), "utf8");
const { canonicalJson, sha256 } = await import(pathToFileURL(resolve(ROOT, "src/lib/workbook-v2/hash.ts")).href);
const migrationText = (name) => read(`supabase/migrations/${name}`);
const MIGRATION = "20261213170810_bank_canonical_json_speed.sql";
const LEVEL = "synth-test-probe405";
const CHAIN = [
  "20261127191913_bank_working_copy.sql", "20261127192640_bank_write_level_refusal.sql", "20261127195924_bank_working_copy_hardening.sql",
  "20261127202034_bank_child_version_trigger.sql", "20261127203021_bank_write_level_restore_flag.sql", "20261127205833_bank_freeze_snapshots.sql",
  "20261127224116_bank_freeze_review_repair.sql", "20261127231335_bank_freeze_integrity.sql", "20261127235009_bank_freeze_require_story_region.sql",
  "20261203120000_bank_freeze_ladder.sql", "20261203121000_bank_freeze_test_rows.sql", "20261203190000_calc_level_names.sql",
  "20261203211500_bank_freeze_hardening.sql", "20261203230000_bank_freeze_hardening_v2.sql", "20261203235000_bank_freeze_hardening_v3.sql",
  "20261204001500_bank_freeze_hardening_v4.sql", "20261204170500_bank_write_level_frozen_links_guard.sql", "20261207200000_bank_test_only_freeze.sql",
];

const probe = read("supabase/tests/bank_test_only_freeze_hosted.sql").replaceAll("synth-test-probe330", LEVEL);
const base = JSON.parse(probe.match(/v_write jsonb := \$w\$(.*?)\$w\$/s)[1]);
const full = JSON.parse(probe.match(/v_full jsonb := \$(\w*)\$(.*?)\$\1\$/s)[2]);
const practice = JSON.parse(read("src/lib/workbook-v2/fixtures/draft-invented-topic.json")).sheets.find((sheet) => sheet.id === "column-multiplication-1");
const sheets = base.topics.flatMap((topic) => {
  const seed = base.sheets.find((sheet) => sheet.topic_id === topic.id);
  return Array.from({ length: 10 }, (_, s) => {
    const content = seed.kind === "word" ? structuredClone(seed.content) : { front: structuredClone(practice.front), back: structuredClone(practice.back) };
    if (seed.kind !== "word") content.front.rows[0].limits.a.max = 40 + s;
    return { ...seed, sheet_id: `${topic.id}-s${s + 1}`, position: s, first_page: 1 + 2 * s, content };
  });
});
const write = { ...base, sheets };
const hashOf = (value) => sha256(canonicalJson(value));
const KINDS = ["level", "topic", "sheet", "question", "scenario", "region_pack"];
const payload = (() => {
  const name = `${LEVEL}-v1`;
  const header = { ...full.items.find((item) => item.kind === "level").content, id: name };
  const items = [{ kind: "level", key: LEVEL, position: 0, content: header }];
  const sheetItems = [];
  for (const topic of full.items.filter((item) => item.kind === "topic")) {
    const ids = sheets.filter((sheet) => sheet.topic_id === topic.key).map((sheet) => sheet.sheet_id);
    items.push({ kind: "topic", key: topic.key, position: topic.position, content: { ...topic.content, sheets: ids } });
    for (const id of ids) {
      const { front, back } = sheets.find((sheet) => sheet.sheet_id === id).content;
      sheetItems.push({ kind: "sheet", key: id, position: sheetItems.length, content: { id, firstPage: 1 + 2 * sheetItems.length, front, back } });
    }
  }
  items.push(...sheetItems, ...full.items.filter((item) => KINDS.indexOf(item.kind) > 2).map(({ hash: _hash, ...item }) => item));
  for (const item of items) item.hash = hashOf(item.content);
  const ordered = [...items].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.position - b.position);
  const list = (kind) => ordered.filter((item) => item.kind === kind).map((item) => item.content);
  return {
    levelId: LEVEL, expected: null, version: 1, name, frozenBy: "Probe admin", minEngineVersion: "probe",
    contentHash: hashOf({ ...header, topics: list("topic"), sheets: list("sheet"), questions: list("question"), scenarios: list("scenario"), regionPacks: list("region_pack") }),
    manifestHash: hashOf(ordered.map(({ kind, key, position, hash }) => ({ kind, key, position, hash }))),
    items,
  };
})();
assert.equal(sheets.length, 200, "a full level has 200 sheets");

const U = (...points) => String.fromCodePoint(...points);
const KEYS = ["b", "a", "aa", "B", "_", "~", U(0xe9), U(0xe000), U(0xffff), U(0x1f680), U(0xd7ff), "0", "01", "1", "10", "9", "4294967294",
  "4294967295", "-1", "1.5", "", " ", "ab", `a${U(0xe000)}`, `a${U(0x1f680)}`, `a${U(0xd7ff)}`, "a~", U(0xff), U(0x100), U(0x7ff), U(0x800)];
const MIX = ["a", "~", U(0x7f), U(0xe9), U(0x7ff), U(0x800), U(0xd7ff), U(0xe000), U(0xfeff), U(0xfffd), U(0xffff), U(0x10000), U(0x1f680)];
const MIXED = [...MIX, ...MIX.flatMap((one) => MIX.map((two) => one + two))];
const alike = [
  { b: 1, a: [true, null, `x"y\n${U(1)}${U(0xe9)}/`], 10: 2, 2: { Z: 0.5, _: -3, a: 0.001 }, "": "empty", 4294967295: "not an index" },
  { [U(0xe000)]: 2.5, [U(0x1f680)]: 1, [U(0xd7ff)]: -0 },
  Object.fromEntries(KEYS.map((key, i) => [key, i])),
  Object.fromEntries(MIXED.map((key, i) => [key, i])),
  { [U(0xe000)]: { [`${U(0x1f680)}a`]: 1, [`a${U(0xfeff)}`]: 2, [`${U(0xe9)}${U(0xffff)}`]: [{ [U(0x10000)]: 3, "~": 4 }] }, z: 5 },
  [[], {}, [[[]]], { a: {} }, 0, -1, 1.5, 0.1, 1e20, 123456, true, false, null, "s", `tab\tquote"back\\slash${U(0x1f, 0x2028, 0x1f600, 0xe9)}`],
  "plain", 1.25, true, null, [],
  Array.from({ length: 12 }).reduce((inner, _, i) => ({ [`level${i}`]: inner, n: i, ...(i % 3 ? {} : { [KEYS[i]]: [i, { [KEYS[i + 7]]: 1.5 }] }) }), { leaf: [1, 2, 3] }),
];
const deep = [20, 40, 200].map((levels) => Array.from({ length: levels }).reduce((inner, _, i) =>
  (i % 2 ? [inner, i, "x"] : Object.fromEntries([...KEYS.slice(0, 1 + (i % KEYS.length)).map((key, k) => [key, k * 0.5]), [`next${i}`, inner]])), { leaf: [{}, [], null] }));
const sqlOnly = ["1e21", "1.50", "-0.0", "1e2", "1E-7", "123456789012345678901234567890", "[1.000, 2.10, {\"x\": 1e400}]", "{\"a\": 1.0e1}"];
const corpus = [...alike.map((value) => JSON.stringify(value)), ...sqlOnly, ...payload.items.map((item) => JSON.stringify(item.content))];

async function check(db) {
  const one = async (text, args = []) => (await db.query(text, args)).rows[0];
  for (const name of CHAIN) {
    const text = name.startsWith("20261203190000_") ? migrationText(name).split("alter table public.workbooks")[0] : migrationText(name);
    try {
      await db.exec(text);
    } catch (error) {
      throw new Error(`${name}: ${error.message}`);
    }
  }
  const canonOf = async (values, call = "public.bank_canonical_json(v::jsonb)") =>
    (await db.query(`select ${call} c from unnest($1::text[]) with ordinality u(v, ord) order by ord`, [values])).rows.map((row) => row.c);
  const before = await canonOf(corpus);
  alike.forEach((value, i) => assert.equal(before[i], canonicalJson(value), `the old function gives canonicalJson's text for value ${i}`));

  const levelRead = async () => (await one("select updated_at::text t from public.bank_levels where id = $1", [LEVEL])).t;
  await db.query("select public.bank_write_level($1::jsonb)", [JSON.stringify(write)]);
  await db.query(`insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision, comment)
    select $1, l.kind, l.key, l.revision, 'Probe reviewer', 'approved', null from public.bank_live_items($1) l`, [LEVEL]);
  const snapshotRows = async () => (await one(`select (select count(*) from public.bank_snapshots where level_id = $1)::int
    + (select count(*) from public.bank_snapshot_items i join public.bank_snapshots s on s.id = i.snapshot_id where s.level_id = $1)::int n`, [LEVEL])).n;
  let savepoints = 0;
  async function underSavepoint(step, keep = false) {
    const name = `uni405_${++savepoints}`;
    await db.query(`savepoint ${name}`);
    try {
      const value = await step();
      await db.query(keep ? `release savepoint ${name}` : `rollback to savepoint ${name}`);
      return value;
    } catch (error) {
      await db.query(`rollback to savepoint ${name}`);
      throw error;
    }
  }
  async function freeze(body, keep = false) {
    try {
      return await underSavepoint(async () => {
        const started = performance.now();
        const answer = (await one("select public.bank_freeze_level($1::jsonb) r", [JSON.stringify(body)])).r;
        return { ok: true, answer, ms: performance.now() - started };
      }, keep);
    } catch (error) {
      return { ok: false, code: error.code, message: error.message };
    }
  }
  async function fastest(times) {
    let best = Infinity;
    for (let i = 0; i < times; i++) {
      const result = await freeze({ ...payload, expected: await levelRead() });
      assert.ok(result.ok && result.answer.version === 1, `the 200-sheet freeze passes: ${result.message}`);
      best = Math.min(best, result.ms);
    }
    return best;
  }

  const oldMs = await fastest(2);
  assert.equal(await snapshotRows(), 0, "a rolled-back freeze leaves no snapshot row");

  await db.exec(migrationText(MIGRATION));
  await db.exec(migrationText(MIGRATION));
  const fns = (await db.query(`select p.oid::regprocedure::text sig, p.prolang = (select oid from pg_language where lanname = 'plpgsql') plpgsql,
    p.provolatile v, p.proparallel par, p.prosecdef definer, p.proconfig config, pg_get_function_result(p.oid) result
    from pg_proc p where p.oid in ('public.bank_canonical_json(jsonb)'::regprocedure, 'public.bank_canonical_json_walk(jsonb, integer)'::regprocedure)
    order by 1`)).rows;
  const like = { plpgsql: true, v: "i", par: "s", definer: false, config: ['search_path=""'], result: "text" };
  assert.deepEqual(fns, [{ sig: "bank_canonical_json(jsonb)", ...like }, { sig: "bank_canonical_json_walk(jsonb,integer)", ...like }]);
  const grants = (await db.query(`select f, r, has_function_privilege(r, f, 'execute') can
    from unnest(array['public.bank_canonical_json(jsonb)', 'public.bank_canonical_json_walk(jsonb, integer)', 'public.bank_freeze_level(jsonb)']) f,
      unnest(array['anon', 'authenticated', 'service_role']) r order by f, r`)).rows;
  for (const { f, r, can } of grants) assert.equal(can, r === "service_role", `${r} ${can ? "may" : "may not"} run ${f}`);

  let probeMessage = "";
  try {
    await underSavepoint(() => db.exec(read("supabase/tests/bank_test_only_freeze_hosted.sql")));
  } catch (error) {
    probeMessage = error.message;
  }
  const probeAt = probeMessage.indexOf("UNI330_PROBE ");
  assert.ok(probeAt >= 0, `the UNI-330 probe ends with its results: ${probeMessage}`);
  const probeSteps = JSON.parse(probeMessage.slice(probeAt + "UNI330_PROBE ".length)).steps;
  assert.equal(Object.keys(probeSteps).length, 17, "every UNI-330 step ran");
  for (const [step, outcome] of Object.entries(probeSteps)) assert.equal(outcome, "pass", `UNI-330 step ${step}`);
  assert.equal((await one("select count(*)::int n from public.bank_levels where id like 'synth-test-probe330%'")).n, 0, "the UNI-330 probe leaves no row");

  const after = await canonOf(corpus);
  corpus.forEach((value, i) => assert.equal(after[i], before[i], `the new function gives the old text for ${value.slice(0, 80)}`));
  const flat = await canonOf(corpus, "public.bank_canonical_json_walk(v::jsonb, 16)");
  corpus.forEach((value, i) => assert.equal(flat[i], before[i], `the path without recursion gives the old text for ${value.slice(0, 80)}`));
  const deepText = await canonOf(deep.map((value) => JSON.stringify(value)));
  deep.forEach((value, i) => assert.equal(deepText[i], canonicalJson(value), `a value nested past 16 levels gives canonicalJson's text (${i})`));

  const newMs = await fastest(3);
  console.log(`bank_freeze_level, 200 sheets (${payload.items.length} items, ${JSON.stringify(payload).length} bytes): ${Math.round(oldMs)} ms before, ${Math.round(newMs)} ms after (${(oldMs / newMs).toFixed(1)}x)`);
  assert.ok(newMs * 3 <= oldMs, `the freeze takes at most a third of its old time: ${Math.round(newMs)} ms against ${Math.round(oldMs)} ms`);

  const refusals = {
    item_hash: { change: (p) => { p.items[30].hash = p.items[29].hash; }, words: "the hash of these snapshot items is not the hash of their content: sheet" },
    item_content: {
      change: (p) => { p.items[30].content = { ...p.items[30].content, firstPage: 999 }; p.items[30].hash = hashOf(p.items[30].content); },
      words: "the content of these snapshot items is not the approved working copy",
    },
    manifest_hash: { change: (p) => { p.manifestHash = "0".repeat(64); }, words: "the manifest hash is not the hash of the snapshot items" },
    content_hash: { change: (p) => { p.contentHash = "0".repeat(64); }, words: "the content hash is not the hash of the snapshot" },
    stale_read: { change: (p) => { p.expected = "2000-01-01T00:00:00+00"; }, words: "it changed since it was read" },
    skipped_version: { change: (p) => { p.version = 2; }, words: "version 2 is taken or skipped; the next version is 1" },
    missing_item: { change: (p) => { p.items = p.items.filter((item) => item.key !== "topic-20-s10"); }, words: "the snapshot items do not match the working copy" },
  };
  for (const [name, { change, words }] of Object.entries(refusals)) {
    const body = structuredClone({ ...payload, expected: await levelRead() });
    change(body);
    const result = await freeze(body);
    assert.ok(!result.ok && result.code === "PT409" && result.message.includes(words), `${name} is refused (PT409, "${words}"): ${result.code} ${result.message}`);
    assert.equal(await snapshotRows(), 0, `${name} writes nothing`);
  }
  const unapproved = await underSavepoint(async () => {
    await db.query(`insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision, comment)
      select level_id, 'sheet', sheet_id, revision, 'Probe reviewer', 'rejected', 'probe' from public.bank_sheets where level_id = $1 and sheet_id = 'topic-3-s4'`, [LEVEL]);
    return freeze({ ...payload, expected: await levelRead() });
  }).catch((error) => ({ ok: false, code: error.code, message: error.message }));
  assert.ok(!unapproved.ok && unapproved.code === "PT409" && unapproved.message.includes('not approved at their current revision: sheet "topic-3-s4"'),
    `not approved: ${unapproved.code} ${unapproved.message}`);

  const kept = await freeze({ ...payload, expected: await levelRead() }, true);
  assert.ok(kept.ok && kept.answer.version === 1, `the freeze is kept: ${kept.message}`);
  const stored = await one("select item_count, content_hash, manifest_hash, scope, frozen_by from public.bank_snapshots where id = $1", [kept.answer.snapshotId]);
  assert.deepEqual(stored, { item_count: payload.items.length, content_hash: payload.contentHash, manifest_hash: payload.manifestHash, scope: "full", frozen_by: "Probe admin" });
  const storedHashes = (await db.query("select kind, key, hash from public.bank_snapshot_items where snapshot_id = $1", [kept.answer.snapshotId])).rows;
  assert.equal(storedHashes.length, payload.items.length, "every item is written");
  for (const row of storedHashes) assert.equal(row.hash, payload.items.find((item) => item.kind === row.kind && item.key === row.key).hash);
  const retry = await freeze({ ...payload, expected: await levelRead() });
  assert.ok(!retry.ok && retry.code === "PT409" && retry.message.includes("version 1 is taken or skipped; the next version is 2"), `the retry is refused: ${retry.message}`);
  assert.equal(await snapshotRows(), 1 + payload.items.length, "the retry writes nothing");
  console.log(`bank_freeze_level_timing: same canonical text for ${corpus.length + deep.length} values; every refusal and the retry hold`);
}

async function checkContentRules(db) {
  const sheetReview = migrationText("20261205230126_bank_sheet_review.sql").split("insert into storage.buckets")[0];
  await db.query(sheetReview);
  await db.query(migrationText("20261213193612_bank_freeze_story_dependencies.sql"));
  const migration = migrationText("20261218113600_bank_freeze_content_rules.sql").replace(/^begin;$|^commit;$/gmi, "");
  await db.query(migration);
  await db.query(`
do $probe$
declare
  level_id text := 'synth-content-rules-probe';
  marker text := 'source-content-v1';
  version_token timestamptz;
  header jsonb;
  topic jsonb := '{"id":"topic","code":"5-1","title":"Test topic","sheets":["synth-content-rules-sheet"]}';
  sheet jsonb := '{"id":"synth-content-rules-sheet","firstPage":1,"front":{"rows":[]},"back":{"rows":[]}}';
  items jsonb;
  request jsonb;
  result jsonb;
  marked boolean;
begin
  if not has_function_privilege('service_role', 'public.bank_freeze_level_v2(jsonb)', 'execute')
    or has_function_privilege('anon', 'public.bank_freeze_level_v2(jsonb)', 'execute')
    or has_function_privilege('authenticated', 'public.bank_freeze_level_v2(jsonb)', 'execute') then
    raise exception 'Freeze grants changed';
  end if;

  insert into public.bank_levels (id, display_name, position, config) values (level_id, '5', 5, '{"draft":{"format":1}}');
  insert into public.bank_topics (level_id, id, code, position, title)
    values (level_id, 'topic', '5-1', 0, topic->>'title');
  insert into public.bank_sheets (sheet_id, level_id, topic_id, position, first_page, kind, content)
    values (sheet->>'id', level_id, 'topic', 0, 1, 'practice', sheet - 'id' - 'firstPage');
  insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision)
    values (level_id, 'sheet', sheet->>'id', 1, 'Probe reviewer', 'approved');

  foreach marked in array array[false, true] loop
    if marked then
      update public.bank_levels b set config = jsonb_set(b.config, '{draft,contentRules}', to_jsonb(marker))
        where b.id = level_id;
    end if;
    select b.updated_at into strict version_token from public.bank_levels b where b.id = level_id;
    header := jsonb_build_object('id', case when marked then 'marked' else 'unmarked' end, 'format', 1,
      'level', jsonb_build_object('id', level_id, 'name', '5')
        || case when marked then jsonb_build_object('contentRules', marker) else '{}'::jsonb end);
    select jsonb_agg(jsonb_build_object('kind', kind, 'key', key, 'position', 0, 'content', content,
      'hash', encode(sha256(convert_to(public.bank_canonical_json(content), 'UTF8')), 'hex')) order by ord)
      into items
      from (values (1, 'level', level_id, header), (2, 'topic', 'topic', topic), (3, 'sheet', sheet->>'id', sheet))
        as snapshot_items(ord, kind, key, content);
    request := jsonb_build_object('levelId', level_id, 'expected', version_token, 'version', case when marked then 2 else 1 end,
      'name', header->>'id', 'frozenBy', 'Probe reviewer', 'minEngineVersion', '1', 'items', items,
      'manifestHash', (select encode(sha256(convert_to(public.bank_canonical_json(jsonb_agg(i.value - 'content' order by i.ord)), 'UTF8')), 'hex')
        from jsonb_array_elements(items) with ordinality i(value, ord)),
      'contentHash', encode(sha256(convert_to(public.bank_canonical_json(header
        || jsonb_build_object('topics', jsonb_build_array(topic), 'sheets', jsonb_build_array(sheet))), 'UTF8')), 'hex'));

    if marked then
      begin
        perform public.bank_freeze_level_v2(jsonb_set(request, '{items,0,content,level,contentRules}', '"different"'));
        raise exception 'Freeze accepted a marker different from the approved working copy';
      exception when sqlstate 'PT409' then
        if sqlerrm not like '%not the approved working copy: level%' then
          raise;
        end if;
      end;
    end if;

    result := public.bank_freeze_level_v2(request);
    if (select i.content from public.bank_snapshot_items i
      where i.snapshot_id = (result->>'snapshotId')::uuid and i.kind = 'level') is distinct from header then
      raise exception 'Snapshot header differed from the approved working copy';
    end if;
  end loop;
end
$probe$;
`);
  console.log("bank_freeze_content_rules: marked and legacy headers round-trip, wrong marker still refused");
}

export default async function run({ db }) {
  await db.query("begin");
  try {
    await db.query("drop table if exists public.bank_snapshot_items, public.bank_snapshots, public.bank_levels cascade");
    await check({ query: (text, args) => db.query(text, args), exec: (text) => db.query(text) });
    await checkContentRules(db);
  } finally {
    await db.query("rollback");
  }
}

function hostedProbe() {
  const levelWrite = JSON.stringify(write);
  const body = JSON.stringify(payload);
  for (const text of [levelWrite, body]) assert.ok(!text.includes("$w$") && !text.includes("$f$"), "the payload holds no quote tag");
  return `-- UNI-405: hosted timing probe of the 200-sheet full freeze (generated by supabase/tests/bank_freeze_level_timing.mjs).
-- Run as postgres (Management API), after 20261213170810_bank_canonical_json_speed. One DO block that always ends by
-- raising UNI405_PROBE with the results, so the transaction rolls back and no synthetic row (insert-only or not) is left.
-- Invented data only: level ${LEVEL}, named "99". "freeze_ms" must stay well under 8000 (the PostgREST limit); the probe
-- says "pass" under 4000.
do $probe$
declare
  v_write jsonb := $w$${levelWrite}$w$;
  v_freeze jsonb := $f$${body}$f$;
  v_started timestamptz;
  v_res jsonb;
  v_ms numeric;
  v_canon_ms numeric;
begin
  perform public.bank_write_level(v_write);
  insert into public.bank_reviews (level_id, item_kind, item_key, revision, reviewer, decision, comment)
  select '${LEVEL}', l.kind, l.key, l.revision, 'Probe reviewer', 'approved', null from public.bank_live_items('${LEVEL}') l;
  v_started := clock_timestamp();
  perform sum(length(public.bank_canonical_json(i->'content'))) from jsonb_array_elements(v_freeze->'items') i;
  v_canon_ms := extract(epoch from clock_timestamp() - v_started) * 1000;
  v_started := clock_timestamp();
  v_res := public.bank_freeze_level(jsonb_set(v_freeze, '{expected}', to_jsonb((select updated_at::text from public.bank_levels where id = '${LEVEL}'))));
  v_ms := extract(epoch from clock_timestamp() - v_started) * 1000;
  raise exception 'UNI405_PROBE %', jsonb_build_object('freeze_ms', round(v_ms), 'canonical_ms', round(v_canon_ms), 'version', v_res->'version',
    'items', jsonb_array_length(v_freeze->'items'), 'result', case when (v_res->>'version')::int = 1 and v_ms < 4000 then 'pass' else 'fail' end);
end $probe$;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes("--emit-hosted-probe")) {
    const out = process.argv[process.argv.indexOf("--emit-hosted-probe") + 1];
    assert.ok(out, "--emit-hosted-probe needs a file name");
    writeFileSync(out, hostedProbe());
    console.log(`bank_freeze_level_timing: wrote the hosted probe to ${out}`);
    process.exit(0);
  }
  const modulePath = process.env.PGLITE_MODULE ?? ".referral-tools/node_modules/@electric-sql/pglite/dist/index.js";
  const { PGlite } = await import(pathToFileURL(resolve(modulePath)).href);
  const dataDir = mkdtempSync(join(tmpdir(), "uni405-"));
  try {
    const cluster = new PGlite(dataDir);
    assert.equal((await cluster.query("show server_version_num")).rows[0].server_version_num.slice(0, 2), "17", "Supabase uses PostgreSQL 17");
    for (const role of ["anon", "authenticated", "service_role"]) await cluster.exec(`create role ${role}`);
    await cluster.exec("create database sql_ascii encoding 'SQL_ASCII' locale 'C' template template0");
    await cluster.close();
    for (const [database, encoding] of [["postgres", "UTF8"], ["sql_ascii", "SQL_ASCII"]]) {
      const db = new PGlite(dataDir, { database });
      assert.equal((await db.query("show server_encoding")).rows[0].server_encoding, encoding, `${database} is ${encoding}`);
      console.log(`bank_freeze_level_timing: ${encoding} database`);
      await db.query("begin");
      try {
        await check({ query: (text, args) => db.query(text, args), exec: (text) => db.exec(text) });
      } finally {
        await db.query("rollback");
      }
      assert.equal((await db.query("select count(*)::int n from pg_tables where tablename like 'bank\\_%'")).rows[0].n, 0, "nothing is left");
      await db.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
}
