// Test isolated functions of the published script, without browser or dependencies.
const assert=require('node:assert/strict'), {test}=require('node:test');
const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const code=fs.readFileSync(path.resolve(__dirname,'../xhs-following-cleanup.user.js'),'utf8');
const now=Date.UTC(2026,7,31,15), day=86400000, cutoff=now-366*day;
const owner='1'.repeat(24), id='a'.repeat(24);
const ctx={location:{pathname:'/',hostname:'www.rednote.com',origin:'https://www.rednote.com'},
  Date:class extends Date{static now(){return now}},confirm:()=>false,URL,XMLHttpRequest:class {},
  addEventListener(){},setInterval(){},setTimeout(){},clearInterval(){}};
ctx.window=ctx.top=ctx;
vm.runInNewContext(code.replace('  boot();',`
  globalThis.api={tier,recordNote,parseIds,importRows,scanInitialState,store};
`),ctx);
const {tier,recordNote,parseIds,importRows,scanInitialState,store}=ctx.api;
store.done[id]=now;store.collected=now;
const sample={incomplete:false,user_id:id,nickname:'n',in_following:true,starred:false,source:'ssr',checked_at:now,latest_note_time:cutoff-1};
for (const [name,ts,expected] of [
  ['365 days',now-365*day,'undecided'],['exactly 366 days',cutoff,'undecided'],
  ['366 days minus 1ms',cutoff+1,'undecided'],['366 days plus 1ms',cutoff-1,'candidate'],
  ['six months UTC clamped',Date.UTC(2026,1,28,15),'keep'],
  ['no date',null,'manual'],['seconds import',Math.floor(now/1000),'manual'],['future',now+1,'manual']
])test(name,()=>assert.equal(tier({...sample,latest_note_time:ts},now),expected));
test('selection and exclusions',()=>{
  assert.throws(()=>parseIds(id+' '+id));assert.throws(()=>parseIds('../invalid'));
  store.protected=[id];assert.equal(tier(sample,now),'keep');store.protected=[];
  assert.equal(tier({...sample,starred:true},now),'keep');
  assert.equal(tier({...sample,in_following:false},now),'absent');
});
test('no authority from partial, stale, API, or imported information',()=>{
  for(const extra of [{checked_at:now-day},{source:'import'},{source:'api'},{source:'unverified'},
    {incomplete:true},{starred:undefined},{starred:null},{in_following:'false'}])
    assert.equal(tier({...sample,...extra},now),'manual');
});
test('original author and note aliases, pin and dedup',()=>{
  const rec={user_id:id,_note_ids:{}};
  recordNote({note_id:'old',time:cutoff-5,user:{user_id:id},title:'old'},rec);
  const pinned={noteId:'new',publish_time:now/1000,author:{userId:id},interact_info:{sticky:true}};
  recordNote(pinned,rec);recordNote(pinned,rec);
  assert.equal(rec.latest_note_time,now);assert.equal(rec.latest_note_title,'');
  assert.equal(Object.keys(rec._note_ids).length,2);
});
test('unrelated author, unverified global and recent contradiction',()=>{
  const n={note_id:'n1',time:cutoff-1,user:{user_id:id}};
  ctx.document={querySelectorAll:()=>[]};
  ctx.__INITIAL_STATE__={notes:[n]};
  assert.equal(scanInitialState(id).source,'unverified');
  ctx.document.querySelectorAll=()=>[{textContent:'window.__INITIAL_STATE__='+JSON.stringify({notes:[n]})}];
  assert.equal(scanInitialState(id).source,'ssr');assert.equal(scanInitialState(owner).latest_note_time,undefined);
  ctx.__INITIAL_STATE__.notes[0]={...n,time:now};assert.equal(scanInitialState(id).source,'unverified');
});
test('reject duplicate, malformed, unknown fields and wrong units during import',()=>{
  const r={user_id:id,nickname:'A',latest_note_time:cutoff-1,unfollowed:true};
  assert.doesNotThrow(()=>importRows(JSON.stringify([r])));
  for(const bad of [[r,r],[{...r,user_id:'__proto__'}],[{...r,latest_note_time:now/1000}],
    [{...r,starred:'false'}],[{...r,run:{}}]])assert.throws(()=>importRows(JSON.stringify(bad)));
});
test('no debug, cookie, dynamic evaluation, broad grant or local fallback',()=>{
  assert.doesNotMatch(code,/GM_xmlhttpRequest|localStorage|document\.cookie|GM_cookie|xhs-debug|eval\(|new Function\(|@require|@connect/);
});
const nid='9'.repeat(24);
const fixture={noteId:nid,noteCard:{user:{userId:id},publishTime:cutoff-1}};
function probeState(embedded,live={},cards=[]){
  ctx.__INITIAL_STATE__=live;
  ctx.document={querySelectorAll:s=>s.startsWith('script')?embedded.map(textContent=>({textContent})):
    cards.map(path=>({href:ctx.location.origin+path,getClientRects:()=>[{}]}))};
  return scanInitialState(id);
}
const script=x=>'window.__INITIAL_STATE__='+JSON.stringify({user:{notes:[[x]]}})+';window.misc={"unrelated":true};';
test('state extraction handles multiple assignments, nested cards, undefined and escaped quotes',()=>{
  const r=probeState([script({...fixture,text:'"} undefined {'}).replace('"user":{','"unknown":undefined,"user":{')]);
  assert.equal(r.source,'ssr');assert.equal(r.latest_note_time,cutoff-1);assert.equal(r.incomplete,false);
});
test('card link matches owner and note only, never sufficient to propose a candidate',()=>{
  const r=probeState([],{notes:[fixture]},['/user/profile/'+id+'/'+nid+'?fixture=not-saved']);
  assert.equal(r.source,'card');assert.doesNotMatch(JSON.stringify(r),/not-saved/);
  assert.equal(tier({...sampleRecord(),...r},now),'manual');
  assert.equal(probeState([],{notes:[fixture]},['/user/profile/'+owner+'/'+nid]).source,'unverified');
});
function sampleRecord(){return {user_id:id,starred:false,checked_at:now,in_following:true}}
test('edited timestamps and generic timestamps are insufficient',()=>{
  for (const key of ['last_update_time','timestamp','updateTime']){
    const r=probeState([script({noteId:nid,user:{userId:id},[key]:cutoff-1})]);
    assert.equal(r.latest_note_time,undefined);assert(r.incomplete);
  }
});
test('conflicting sources or unaccounted visible cards require manual review',()=>{
  const conflict=probeState([script(fixture)],{notes:[{noteId:nid,user:{userId:id},time:cutoff-50}]});
  assert(conflict.incomplete);assert.notEqual(conflict.source,'ssr');
  const missing=probeState([script(fixture)],{},['/user/profile/'+id+'/'+'d'.repeat(24)]);
  assert(missing.incomplete);assert.equal(tier({...sampleRecord(),...missing},now),'manual');
});
test('never execute malformed inline content',()=>{
  const r=probeState(['window.__INITIAL_STATE__={"noteId":"x","value":danger()};']);
  assert(r.incomplete);assert.match(r.diagnostic,/失败 1/);
});
test('observed new Set([]) outside strings, preserve text, braces and escaped quotes',()=>{
  const title='a "quoted" } new Set([]) undefined';
  const note={note_id:nid,user:{user_id:id},time:cutoff-1,display_title:title};
  const content='window.__INITIAL_STATE__={"set":new Set([]),"other":undefined,"notes":['+JSON.stringify(note)+']};window.next={};';
  const data=probeState([content],{notes:[note]},['/user/profile/'+id+'/'+nid]);
  assert.equal(data.source,'ssr');assert.equal(data.incomplete,false);
  assert.equal(data.latest_note_title,title);assert.equal(data.latest_note_time,cutoff-1);
  assert.match(data.diagnostic,/解析 1 \/ 失败 0/);
});
test('nonempty and executable expressions never qualify as a supported Set literal',()=>{
  for (const value of ['new Set([1])','new Set([danger()])','new Set([]).size','danger()','new Set([]) + 1']) {
    const data=probeState(['window.__INITIAL_STATE__={"set":'+value+',"notes":['+JSON.stringify(fixture)+']}']);
    assert.equal(data.source,'unverified');assert.equal(data.incomplete,true);
  }
});
test('reconciled count does not suppress read-only tiers',()=>{
  store.countConfirmed=true;
  try{assert.equal(tier(sample,now),'candidate')}finally{delete store.countConfirmed}
});
for(const review_reason of ['status','display_name','display_name_and_status'])test('review stays manual even if other flags clear: '+review_reason,()=>{
  assert.equal(tier({...sample,review_reason},now),'manual');
  assert.equal(tier({...sample,review_reason,starred:true},now),'keep');
  store.protected=[id];
  try{assert.equal(tier({...sample,review_reason},now),'keep')}finally{store.protected=[]}
});
test('reject non-enumerated review reason on import',()=>{
  assert.throws(()=>importRows(JSON.stringify([{user_id:id,nickname:'fixture',review_reason:'=10+20'}])),/未知人工核对标记/);
});

function planVisit(ids,completed,input,age=day/2,delay=0) {
  let clock=now;
  const browser={location:ctx.location, URL,XMLHttpRequest:class {},
    Date:class extends Date{static now(){return clock}},
    document:{querySelectorAll:()=>[],title:''},__INITIAL_STATE__:{user:{userInfo:{userId:owner}}},
    GM_getValue:()=>null,addEventListener(){},setInterval(){},setTimeout(){},clearInterval(){},
    prompt:()=>input,confirm:()=>{clock+=delay;return true}};
  browser.window=browser.top=browser;
  // Stop immediately before navigation. Keep the real queue and identity checks.
  vm.runInNewContext(code.replace('  boot();',`
    running=true;release=()=>{};nextProfile=()=>{};
    globalThis.plan=(fixture)=>{store=fixture;visitProfiles(0)};
  `),browser);
  const fixture={owner,collected:now-age,protected:[],results:{},queue:[],
    users:Object.fromEntries(ids.map(user_id=>[user_id,{user_id,in_following:true}])),
    done:Object.fromEntries(ids.slice(0,completed).map(id=>[id,now]))};
  browser.plan(fixture);
  return fixture;
}
test('large resumed visits preserve the original order, limit and collection expiry',()=>{
  const ids=Array.from({length:1250},(_,i)=>i.toString(16).padStart(24,'0'));
  for(const [input,n,search] of [['全部',1200,false],['找候选',1200,true],['找候选 30',30,true],['150',150,false]]) {
    const s=planVisit(ids,50,input);
    assert.deepEqual(Array.from(s.queue),ids.slice(50,50+n));
    assert.equal(s.run.type,'visit');assert.equal(s.run.stopOnCandidate,search);
    assert.equal(s.run.until,now+day/2);
  }
});
test('time spent confirming a visit cannot renew the collection',()=>{
  assert.throws(()=>planVisit([id],0,'全部',day-1,1),/采集已过期/);
  assert.throws(()=>planVisit([id],0,'全部',-1),/采集新的本人关注列表/);
});

test('explicit search offset is absolute and leaves prior coverage intact',()=>{
  const ids=Array.from({length:100},(_,i)=>i.toString(16).padStart(24,'0'));
  const s=planVisit(ids,12,'从 21 找候选 15');
  assert.deepEqual(Array.from(s.queue),ids.slice(20,35));
  assert.deepEqual(Object.keys(s.done),ids.slice(0,12));assert(s.run.stopOnCandidate);
  assert.deepEqual(Array.from(planVisit(ids,22,'从21找候选').queue),ids.slice(22));
  for(const v of ['从 0 找候选','从 101 找候选','从 99 找候选 3','从 1e2 找候选','从 2 全部']) {
    assert.throws(()=>planVisit(ids,12,v));
  }
});

test('a lone pinned profile note does not establish inactivity',()=>{
  const n={note_id:nid,time:cutoff-1,user:{user_id:id},interact_info:{sticky:true}};
  const rec=probeState([script(n)]);
  assert.equal(rec.incomplete,true);
});
test('a recommended item and a contradictory publication time are not reliable feed evidence',()=>{
  const n={note_id:nid,time:cutoff-1,user:{user_id:id}};
  assert.notEqual(probeState(['window.__INITIAL_STATE__='+JSON.stringify({user:{notes:[],recommendations:[n]}})]).source,'ssr');
  assert(probeState([script({...n,publish_time:now})]).incomplete);
  assert(probeState([script({...n,user:{user_id:id,pinStatus:1}})]).starred);
});
