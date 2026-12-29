'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {spawnSync}=require('node:child_process');
const {review}=require('../scripts/review.cjs');
const now=Date.UTC(2026,7,31,12), day=86400000;
const sample={user_id:'a'.repeat(24),source:'ssr',in_following:true,starred:false,
  incomplete:false,protected:false,checked_at:now,captured_at:new Date(now-30000).toISOString(),
  latest_note_time:now-367*day};
const assess=(fields={},asOf=now)=>review([{...sample,...fields}],asOf)[0];

for (const pagination of ['matched_total_more','end','matched_total']) {
  for (const relation_code of [1,2,3]) test('independent date tiers '+pagination+' / '+relation_code,()=>{
    for (const [days,age,tier] of [[2,'recent','keep'],[230,'intermediate','undecided'],
      [366,'intermediate','undecided'],[367,'over_366d','candidate']]){
      const r=assess({relation_code,pagination,latest_note_time:now-days*day});
      assert.deepEqual([r.date_tier,r.tier],[age,tier]);
    }
  });
}
test('legacy unknown pin remains unknown and can only support a positive keep',()=>{
  const legacy={review_reason:'status',starred:null};
  assert.equal(assess({...legacy,latest_note_time:now-2*day}).tier,'keep');
  const r=assess(legacy);
  assert.deepEqual([r.date_tier,r.tier,r.tier_reason],['over_366d','manual','unknown_star']);
  assert.equal(assess({...legacy,latest_note_time:null}).date_tier,'unknown');
});
test('missing and weak evidence are never inactivity',()=>{
  for(const fields of [{source:'card'},{source:'import'},{incomplete:true},{incomplete:null},
    {checked_at:undefined},{latest_note_time:now+1},{latest_note_time:null},{latest_note_time:12345}]){
    const r=assess(fields);
    assert.equal(r.date_tier,'unknown');assert.equal(r.tier,'manual');
  }
});
test('historical exports never silently age into candidates',()=>{
  const r=assess({latest_note_time:now-366*day},now+day*45);
  assert.deepEqual([r.date_tier,r.tier,r.tier_reason],['intermediate','manual','refresh']);
  assert.equal(assess({},now+day).tier,'manual');
});
test('preserves protection and checks evidence before proposing a candidate',()=>{
  for(const fields of [{starred:true},{protected:true}])assert.equal(assess(fields).tier,'keep');
  for(const fields of [{review_reason:'display_name'},{review_reason:'status'},{outcome:'unknown'},
    {protected:undefined},{starred:null},{captured_at:undefined},{in_following:undefined}])
    assert.equal(assess(fields).tier,'manual');
  assert.equal(assess({in_following:false}).tier,'absent');
});
test('malformed, duplicate, or empty local input is rejected',()=>{
  for(const list of [[],[sample,sample],[{...sample,user_id:'=1+2'}],[{...sample,starred:'false'}]])assert.throws(()=>review(list));
});
test('CLI distinguishes checked, verified and protected rows without exposing identifiers',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xhs-coverage-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'sample.json'), at=Date.now()-1000;
  const active={...sample,checked_at:at,latest_note_time:at-day,captured_at:new Date(at-day).toISOString()};
  fs.writeFileSync(file,JSON.stringify([active,{...active,user_id:'b'.repeat(24),source:'card'},
    {user_id:'c'.repeat(24),protected:true},{user_id:'d'.repeat(24),checked_at:at+day}]));
  const run=spawnSync(process.execPath,[path.join(__dirname,'../scripts/review.cjs'),file],{encoding:'utf8'});
  assert.equal(run.status,0);
  assert.deepEqual(JSON.parse(run.stdout).coverage,{checked:2,verified:1,unknown:3,protected:1});
  assert.doesNotMatch(run.stdout,/aaaaaa|bbbbbb|cccccc|dddddd/);
});
test('CLI emits no private text or formula and does not overwrite input or output',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xhs-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'mock.json'), csv=path.join(dir,'result.csv');
  const content=JSON.stringify([{...sample,nickname:'=1+2',bio:'private-test'}]);
  fs.writeFileSync(file,content);
  const run=()=>spawnSync(process.execPath,[path.join(__dirname,'../scripts/review.cjs'),file,csv],{encoding:'utf8'});
  const first=run();assert.equal(first.status,0);
  assert.doesNotMatch(first.stdout,/private-test|aaaaaaaaaa/);
  const result=fs.readFileSync(csv,'utf8');
  assert.doesNotMatch(result,/private-test|=1/);assert.match(result,/id_aaaaaaaa/);
  assert.notEqual(run().status,0);
  assert.equal(fs.readFileSync(file,'utf8'),content);assert.equal(fs.readFileSync(csv,'utf8'),result);
});

test('list completion time is authoritative even when a manual decision invalidates it',()=>{
  assert.equal(assess({collected_at:null}).tier,'manual');
  assert.equal(assess({collected_at:now-2000,captured_at:new Date(now-day-2000).toISOString()}).tier,'candidate');
});
