// Local SQL concurrency probe. Family and active-photo checks are synthetic seams.
// The real Send and receipt functions execute. No hosted data or provider calls.
const {Client}=require('pg');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const os=require('node:os'); const path=require('node:path');
const temp=require('node:fs').mkdtempSync(path.join(os.tmpdir(),'unica-send-receipt-'));
const data=path.join(temp,'data');
execFileSync('initdb',['-D',data,'-A','trust','--no-locale'],{stdio:'ignore'});
execFileSync('pg_ctl',['-D',data,'-l',path.join(temp,'postgres.log'),'-o',`-h '' -k ${temp} -p 51492`,'-w','start'],{stdio:'ignore'});
const fs=require('node:fs'); const assert=require('node:assert/strict');
const conf={host:temp,port:51492,database:'postgres',user:process.env.USER};
const p='11111111-1111-4111-8111-111111111111',c='22222222-2222-4222-8222-222222222222',a='33333333-3333-4333-8333-333333333333';
(async()=>{const db=new Client(conf), other=new Client(conf);await db.connect();await other.connect();
try {
await db.query(`create role anon; create role authenticated; create role service_role bypassrls;
create table scan_photos(id uuid primary key,parent_id uuid,child_id uuid,sent_at timestamptz,state text,created_at timestamptz,expires_at timestamptz,printed_revision int,photo_check jsonb,page_id uuid);
create table scan_calibrations(photo_id uuid,parent_id uuid,state text,printed_revision int,result jsonb,finished_at timestamptz,lease_token uuid,lease_until timestamptz,attempts int);
create table scan_limits(singleton boolean,active_jobs int);
insert into scan_limits values(true,2);
create function assert_family_writable(uuid) returns void language sql as 'select';
create function scan_photo_is_active(text,timestamptz,timestamptz) returns boolean language sql as 'select true';
create function begin_scan_calibration(uuid,uuid,uuid,int) returns jsonb language sql
  as 'select jsonb_build_object(''status'',state) from public.scan_calibrations where parent_id=$1 and photo_id=$2';
create function scan_active_jobs(uuid) returns int language sql as 'select 0';`);
await db.query(fs.readFileSync('supabase/migrations/20261105_scan_sent_check.sql','utf8'));
await db.query(fs.readFileSync('supabase/migrations/20261116190600_scan_send_receipt.sql','utf8'));
await db.query(`insert into scan_photos values($1,$2,$3,null,'saved',now(),null,1)`,[a,p,c]);
await db.query(`insert into scan_calibrations values($1,$2,'ready',1,'{"sheetCheck":1}')`,[a,p]);
const call=client=>client.query('select * from send_scan_photos_receipt($1,$2,$3)',[p,c,[a]]).then(r=>r.rows[0]);
await db.query('begin'); const first=await call(db); assert.deepEqual(first,{sent:[a],newly_sent:[a]});
let finished=false; const second=call(other).then(x=>{finished=true;return x;});
await db.query('select pg_sleep(0.05)'); assert.equal(finished,false); await db.query('commit');
assert.deepEqual(await second,{sent:[a],newly_sent:[]}); assert.deepEqual(await call(db),{sent:[a],newly_sent:[]});
const old=await db.query('select send_scan_photos($1,$2,$3) as ids',[p,c,[a]]);assert.deepEqual(old.rows[0].ids,[a]);
const grants=await db.query(`select has_function_privilege('anon','send_scan_photos_receipt(uuid,uuid,uuid[])','execute') anon,has_function_privilege('authenticated','send_scan_photos_receipt(uuid,uuid,uuid[])','execute') authenticated,has_function_privilege('service_role','send_scan_photos_receipt(uuid,uuid,uuid[])','execute') service`);assert.deepEqual(grants.rows[0],{anon:false,authenticated:false,service:true});
console.log('PASS first send, overlapping retry waits for commit, repeated retry, old RPC recovery, service-only grant');

const migrate = name => db.query(fs.readFileSync(path.join(__dirname, "../migrations", name), "utf8"));
await migrate("20261106_scan_recheck_admission.sql");
await migrate("20261114193254_scan_send_hold.sql");
await migrate("20261114200713_scan_send_hold_safety.sql");

async function addPreview(version) {
  const id = randomUUID();
  await db.query(`insert into scan_photos (id,parent_id,child_id,state,created_at,expires_at,printed_revision,send_after)
    values($1,$2,$3,'saved',now(),now()+interval '1 day',1,now()-interval '1 minute')`, [id,p,c]);
  await db.query(`insert into scan_calibrations (photo_id,parent_id,state,printed_revision,result,lease_token)
    values($1,$2,'ready',1,$3,$4)`, [id,p,{sheetCheck:version,parts:["straight"]},randomUUID()]);
  return id;
}
const stale = await addPreview(1);
const fresh = await addPreview(2);
const recheck = async (client,id,minVersion=2) =>
  (await client.query("select reopen_scan_calibration_v2($1,$2,$3,$4) as result", [p,id,randomUUID(),minVersion])).rows[0].result;
const due = async () =>
  (await db.query("select id from due_scan_sends($1,20)",[p])).rows.map(row=>row.id);
const heldSend = async (client, ids) =>
  (await client.query("select send_due_scan_photos($1,$2,$3) as ids",[p,c,ids])).rows[0].ids;
const manualSend = async ids =>
  (await db.query("select send_scan_photos($1,$2,$3) as ids",[p,c,ids])).rows[0].ids;
const calibration = async id =>
  (await db.query("select state,result,lease_token,lease_until,attempts from scan_calibrations where photo_id=$1",[id])).rows[0];

// Reproduce both rollover problems under the old SQL, keeping the change to the sent row inside a rollback.
assert((await due()).includes(stale));
await db.query("begin");
const legacyRecheck = await db.query("select reopen_scan_calibration($1,$2,$3,2) as result",[p,a,randomUUID()]);
assert.equal(legacyRecheck.rows[0].result.status,"started");
await db.query("rollback");

await migrate("20261213231451_scan_sheet_check_v2_rollover.sql");
const recheckGrants = await db.query(`select
  has_function_privilege('anon','reopen_scan_calibration_v2(uuid,uuid,uuid,integer,integer)','execute') anon,
  has_function_privilege('authenticated','reopen_scan_calibration_v2(uuid,uuid,uuid,integer,integer)','execute') authenticated,
  has_function_privilege('service_role','reopen_scan_calibration_v2(uuid,uuid,uuid,integer,integer)','execute') service`);
assert.deepEqual(recheckGrants.rows[0],{anon:false,authenticated:false,service:true});
assert.deepEqual(await call(db),{sent:[a],newly_sent:[]});
const sentCalibration = await calibration(a);
assert.deepEqual(await recheck(db,a),{status:"ready"});
assert.deepEqual(await calibration(a),sentCalibration);
assert.deepEqual(await due(),[fresh]);
assert.deepEqual(await manualSend([stale]),[]);
assert.deepEqual(await heldSend(db,[stale]),[]);
assert.equal((await calibration(stale)).result.sheetCheck,1);

assert.equal((await recheck(db,stale)).status,"started");
await db.query(`update scan_calibrations set state='ready',result='{"sheetCheck":2,"parts":["straight"]}' where photo_id=$1`,[stale]);
assert((await due()).includes(stale));
assert.deepEqual(await manualSend([stale]),[stale]);

// A send commits while a recheck waits for the family lock. It must keep the lease even with a newer version requested.
await db.query("begin");
assert.deepEqual(await heldSend(db,[fresh]),[fresh]);
let reopened = false;
const queuedRecheck = recheck(other,fresh,3).then(result=>{reopened=true;return result;});
await db.query("select pg_sleep(0.05)");
assert.equal(reopened,false);
const freshCalibration = await calibration(fresh);
await db.query("commit");
assert.deepEqual(await queuedRecheck,{status:"ready"});
assert.deepEqual(await calibration(fresh),freshCalibration);
console.log('PASS stale previews cannot send, version two releases pending sends, and sent old and racing calibrations keep their evidence');
}finally{await db.end();await other.end();execFileSync('pg_ctl',['-D',data,'-m','immediate','-w','stop'],{stdio:'ignore'});fs.rmSync(temp,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1});
