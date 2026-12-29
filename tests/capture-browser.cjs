// Isolated Chrome. Every request is intercepted. The GM and tab mock below
// intentionally uses browser storage for fixtures only. Never run in a user profile.
const {chromium}=require('playwright');
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const js=fs.readFileSync(path.join(__dirname,'../xhs-following-cleanup.user.js'),'utf8');
const host='https://www.rednote.com', owner='1'.repeat(24), a='a'.repeat(24), b='b'.repeat(24);
const route=id=>host+'/user/profile/'+id, key='xhs321readonly.www.rednote.com.'+owner;
const nickname=id=>id===a?'=1+1':'第二个';
const old=Date.now()-420*86400000;
const mock=`
  window.unsafeWindow=window;
  window.GM_getValue=(k,d)=>localStorage.getItem(k)??d;
  window.GM_setValue=(k,v)=>{if(window.fail) throw Error('quota'); localStorage.setItem(k,v)};
  window.GM_deleteValue=k=>localStorage.removeItem(k);
  window.GM_getTab=cb=>cb(JSON.parse(sessionStorage.tab||'{}'));
  window.GM_saveTab=(t,cb)=>{sessionStorage.tab=JSON.stringify(t)};
  for(const k of ['setInterval','setTimeout']){
    const timer=window[k];window[k]=(fn,ms,...args)=>timer(fn,Math.max(ms/10,1),...args);
  }
`;
let browser,ctx,p,clicks,requests,answers,dialogs,errors,seed,api;
function row(user_id){return {user_id,nickname:nickname(user_id),pin_status:0,follow_status:1}}
function listen(q) {
  q.setDefaultTimeout(9000);
  q.on('dialog',async d=>{
    dialogs.push(d.message());
    const v=answers.shift();
    if(v===undefined) errors.push('Unexpected dialog '+d.message());
    if(v===false||v===undefined)await d.dismiss();else await d.accept(typeof v==='string'?v:undefined);
  });
  q.on('pageerror',e=>errors.push(e.message));
  q.on('console',m=>{if(m.text().startsWith('CLICK:'))clicks.push(m.text().slice(6))});
}
async function init(mode='ok',saved=seed){
  if(ctx)await ctx.close();
  ctx=await browser.newContext({serviceWorkers:'block'});
  clicks=[];requests=[];answers=[];dialogs=[];errors=[];api=[];
  await ctx.addInitScript({content:mock+'\n'+js});
  await ctx.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin!==host && !['https://example.invalid','https://simulated.rednote.com','https://webapi.rednote.com'].includes(u.origin))return r.abort();
    if(u.pathname.startsWith('/api/'))return r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},status:mode==='rate'?429:200,json:api.shift()||{}});
    const id=u.pathname.split('/').pop();
    if(![owner,a,b,'c'.repeat(24),'d'.repeat(24),'e'.repeat(24)].includes(id))return r.abort();
    requests.push(id);
    const self=(mode==='switch'&&id===a)?b:owner;
    const current=mode==='wrong'&&id===a?b:id;
    const absent=mode==='already'||(clicks.includes(id)&&mode!=='rollback');
    const note={note_id:'n1',time:mode==='recent'?Date.now()-10000:old,user:{user_id:id},display_title:'hi'};
    const notes=[note];
    if(mode==='pin')notes.push({...note,note_id:'n2',time:Date.now()-10000,interact_info:{sticky:true}});
    const state={user:{userInfo:{userId:self},userPageData:{basicInfo:{userId:mode==='noid'?undefined:current,pin_status:mode==='star'?1:0,
      follow_status:absent?0:mode==='conflict'?0:mode==='numeric'?2:1}},notes:mode==='nodate'?[]:notes}};
    const slider='<div class="xhsCaptcha_captcha-modal-content_fixture"><div>安全验证</div><img width="352" height="211" alt="滑块验证码背景"></div>';
    const html=`<!doctype html><meta charset=utf-8><title>${mode==='captcha'&&id===a?'安全验证':'fixture'}</title>
    ${mode==='quota'&&id===a?'<script>window.fail=true</script>':''}
    <script>window.__INITIAL_STATE__=${JSON.stringify(state).slice(0,-1)},"selected":new Set([]),"nullable":undefined};</script>
    ${mode==='unstable'&&id===a?'<script>setTimeout(()=>document.querySelector(".user-info button").textContent="关注",2450)</script>':''}
    ${mode==='slider'&&id===a?slider:''}
    ${mode==='hiddenSlider'?'<div hidden>'+slider+'</div>':''}
    ${mode==='lateSlider'&&id===a?'<script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(slider)+'),1200)</script>':''}
    ${mode==='sliderImage'&&id===a?'<img width="352" height="211" alt="滑块验证码背景">':''}
    ${mode==='resetCSS'?'<style>input[type=checkbox]{appearance:none!important;width:0!important;height:0!important;margin:0;opacity:0!important}</style>':''}
    <div class="side-bar"><a href="/user/profile/${self}">我</a></div>
    <div><button onclick="console.log('CLICK:decoy')">已关注</button><span>关注</span></div>
    <div class="user-info" data-user-id="${mode==='noid'?'':current}" >
    <div class="user-name">${mode==='renamed'?'changed':nickname(id)}</div>
    <button ${mode==='disabled'?'disabled':''} onclick="${mode==='modal'?"document.querySelector('dialog').showModal();":""}console.log('CLICK:${id}');${mode==='unchanged'?'':"this.textContent='关注'"}"><span>${absent?'关注':'已关注'}</span></button>
    ${mode==='modal'?'<dialog>确认操作</dialog>':''}
    ${mode==='ambiguous'?'<button>关注</button>':''}</div>`;
    return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
  });
  p=await ctx.newPage();listen(p);await p.goto(route(owner));await wait('就绪');
  if(saved)await p.evaluate(([k,v])=>localStorage.setItem(k,JSON.stringify(v)),[key,saved]);
}
const wait=(txt,q=p)=>q.locator('#xhs-status').filter({hasText:txt}).waitFor({timeout:['本批补数据完成','已发现合格候选'].includes(txt)?45000:9000});
const db=(q=p)=>q.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
async function action(name,...args){answers.push(...args);await p.click('#xhs-'+name)}
async function test(name,fn){
  try{await fn();assert.deepEqual(errors,[]);assert.deepEqual(answers,[]);console.log('PASS',name)}
  catch(e){console.error('FAIL',name,await p.locator('#xhs-status').textContent({timeout:800}).catch(()=>''),requests,dialogs,clicks,errors);throw e}
}
const route1='/api/sns/web/v1/user/following',route2='/api/sns/web/v2/people/following/list';
async function begin(total='',mode='ok'){
  await init(mode);
  assert.equal(await p.locator('#xhs-unfollow').count(),1);
  await action('scroll',total);await wait('等待第一页');
}
async function draw(rows,opts={}){
  await p.evaluate(({rows,opts})=>{
    document.querySelector('.reds-modal')?.remove();
    const el=document.createElement('div');el.className='reds-modal';
    el.innerHTML='<div class="xhs-panel-tab active"><span class="xhs-tab-label">'+(opts.fans?'粉丝':'关注')+'</span></div>'+
      '<div class="xhs-following-list"><div class="xhs-following-scroll" style="overflow-y:auto;height:160px"></div></div>';
    document.body.appendChild(el);
    const box=el.querySelector('.xhs-following-scroll');
    for(const row of rows) {
      const r=document.createElement('div');
      r.className='xhs-relation-item';r.style.height='48px';
      r.innerHTML='<span class="xhs-relation-name"></span>'+(row.star?'<span class="xhs-relation-star">★</span>':'')+
        '<div class="xhs-relation-action"><button onclick="console.log(\'CLICK:relation\')">'+(row.state||'已关注')+'</button></div>';
      r.querySelector('.xhs-relation-name').textContent=row.nickname;box.appendChild(r);
    }
  },{rows,opts});
}
async function send(data,url=route1,xhr=false){
  api.push({code:0,success:true,data});
  await p.evaluate(async({url,xhr})=>{
    if(!xhr)return fetch(url).then(r=>r.json());
    await new Promise((ok,fail)=>{const r=new XMLHttpRequest();r.open('GET',url);r.responseType='json';r.onload=ok;r.onerror=fail;r.send()});
  },{url,xhr});
}
const packet=(r=row(a))=>({users:[r],has_more:false});
async function unchanged(){assert.deepEqual(await db(),seed);assert.deepEqual(clicks,[])}
const selfURL='https://webapi.rednote.com/api/sns/web/v1/user/followings/self?user_id='+owner+'&order=2&tab_type=all&source=user_profile&cursor=';
async function run(){
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-component-update']});
  console.log('Synthetic Chrome',browser.version());
  await test('known route, automatic total, nested XHR, count, SSR and export',async()=>{
    await begin('');
    await draw([row(a)]);await send({users:[row(a)],has_more:true});
    await wait('1 /');
    await p.evaluate(()=>{const box=document.querySelector('.xhs-following-scroll'),r=box.firstChild.cloneNode(true);
      r.querySelector('.xhs-relation-name').textContent='第二个';box.appendChild(r)});
    await send({bucket:{records:[{user_info:{user_id:'b'.repeat(24),nickname:'第二个'},follow_status:1,pin_status:0}]},hasMore:false},route1,true);
    await wait('采集完成');assert.equal(Object.keys((await db()).users).length,2);
    await action('visit','2');await wait('本批补数据完成');seed=await db();
    assert.equal(Object.keys(seed.done).length,2);assert.equal(seed.users[a].source,'ssr');assert.equal(seed.users[b].latest_note_time,old);
    for(const ext of ['json','csv']){
      const [d]=await Promise.all([p.waitForEvent('download'),action(ext)]);
      const data=fs.readFileSync(await d.path(),'utf8');
      if(ext==='json')assert.equal(JSON.parse(data).length,2);else assert(!data.includes('=1+1'));
    }
    assert.deepEqual(clicks,[]);
  });
  await test('profile CSS cannot collapse checkboxes or hide the selected state',async()=>{
    await init('resetCSS');await action('unfollow');
    const box=p.locator('#xhs-picker input').first();
    await box.waitFor({state:'attached'});
    const style=await box.evaluate(el=>{
      const rect=el.getBoundingClientRect(),css=getComputedStyle(el);
      return [rect.width,rect.height,css.opacity,css.appearance];
    });
    assert(style[0]>=18 && style[1]>=18 && style[2]==='1' && style[3]!=='none',JSON.stringify(style));
    const label=p.locator('#xhs-picker label').first();
    assert(!await box.isChecked());await box.check();assert((await label.innerText()).includes('已选'));
    await label.click();assert(!await box.isChecked());assert(!(await label.innerText()).includes('已选'));
    assert(await p.isDisabled('#xhs-review'));await box.focus();await p.keyboard.press('Space');
    assert(await box.isChecked());await action('review',false);await wait('未确认，未执行');await unchanged();
  });
  if(process.argv.includes('--picker'))return;
  // Step ② is always read-only, even when a candidate is found.
  const c='c'.repeat(24),d='d'.repeat(24),e='e'.repeat(24);
  function queueFixture() {
    const s=structuredClone(seed);
    for(const id of [c,d,e])s.users[id]={user_id:id,nickname:nickname(id),starred:false,in_following:true};
    s.done={};s.queue=[e];s.batch=[e];
    for(const id of [a,b]){
      const u=s.users[id];
      for(const k of ['latest_note_time','latest_note_date','source','checked_at','incomplete','_note_ids'])delete u[k];
    }
    return s;
  }
  for(const mode of ['slider','lateSlider','sliderImage'])await test('visible security check blocks read-only advancement '+mode,async()=>{
    await init(mode,queueFixture());await action('visit','找候选 2',true);await wait('遇到验证');
    const s=await db();assert.deepEqual(s.done,{});assert.deepEqual(requests,[owner,a]);assert.deepEqual(clicks,[]);
    await p.reload();await wait('就绪');await p.locator('img[alt*=验证码]').waitFor();
    await action('visit');await wait('遇到验证');
    assert.equal(dialogs.length,2);assert.deepEqual(requests,[owner,a,a]);assert.deepEqual((await db()).done,{});
  });
  await test('hidden verification template does not prevent checks',async()=>{
    await init('hiddenSlider',queueFixture());await action('visit','1');await wait('本批补数据完成');
    assert.deepEqual(Object.keys((await db()).done),[a]);assert.deepEqual(clicks,[]);
  });
  for(const mode of ['slider','lateSlider','sliderImage'])await test('visible security check blocks confirmed action '+mode,async()=>{
    await init(mode);await action('unfollow');
    await p.locator('#xhs-picker input').first().check();
    await action('review','确认取关 1');await wait('遇到验证');
    const s=await db();assert(!s.pending);assert.deepEqual(s.results,{});assert.deepEqual(requests,[owner,a]);assert.deepEqual(clicks,[]);
  });
  if(process.argv.includes('--challenge'))return;
  await test('start at original list position, without crediting skipped profiles',async()=>{
    const s=queueFixture();s.users[b].in_following=false;
    await init('ok',s);await action('visit','从 3 找候选 2',true);await wait('已发现合格候选');
    assert.deepEqual(requests,[owner,c]);assert.deepEqual(Object.keys((await db()).done),[c]);
    assert(dialogs[1].includes('第 3 位'));assert(dialogs[1].includes('最多 2 位'));assert.deepEqual(clicks,[]);
  });
  await test('full queue skips completed and absent, commits last item and never takes action',async()=>{
    const s=queueFixture();s.users[b].in_following=false;
    s.users[a]=seed.users[a];s.done[a]=seed.done[a];
    await init('ok',s);await action('visit','全部',true);await wait('本批补数据完成');
    assert.deepEqual(requests,[owner,c,d,e]);assert(dialogs[1].includes('最多 3 位'));
    const saved=await db();assert.deepEqual(Object.keys(saved.done),[a,c,d,e]);
    assert(!saved.run);assert.deepEqual(saved.queue,[]);assert.deepEqual(clicks,[]);
  });
  await test('numeric visit budget above three stops at count, does not reuse old action queue',async()=>{
    await init('ok',queueFixture());await action('visit','4',true);await wait('本批补数据完成');
    assert.deepEqual(requests,[owner,a,b,c,d]);assert.deepEqual(clicks,[]);
    await action('visit','1');await p.waitForURL(route(e));await wait('本批补数据完成');assert.equal(requests.at(-1),e);
    assert.equal(Object.keys((await db()).done).length,5);
  });
  await test('search skips star and protected IDs, stops on first actionable author without approving',async()=>{
    const s=queueFixture();s.users[a].starred=true;s.protected=[b];
    await init('ok',s);await action('visit','找候选',true);await wait('已发现合格候选');
    const saved=await db();assert.deepEqual(requests,[owner,a,b,c]);assert.deepEqual(clicks,[]);
    assert.deepEqual(saved.queue,[]);assert.deepEqual(Object.keys(saved.done),[a,b,c]);
    assert(!saved.run&&!saved.pending);assert.equal(dialogs.length,2);
    await p.goto(route(owner));await wait('就绪');await action('visit','找候选');await wait('已有合格候选');
    assert.equal(requests.length,5);
    await action('unfollow');const choices=p.locator('#xhs-picker input');await choices.first().waitFor();
    assert.equal(await choices.count(),1);assert(!await choices.first().isChecked());await choices.first().check();
    await action('review',false);await wait('未确认，未执行');
    assert(dialogs.at(-1).includes('\n\n1. '+c));assert(!dialogs.at(-1).includes(a));
    assert.deepEqual(clicks,[]);assert.deepEqual((await db()).results,{});
  });
  await test('bounded search does not advance past user limit on active profiles',async()=>{
    await init('recent',queueFixture());await action('visit','找候选 2',true);await wait('本批补数据完成');
    assert.deepEqual(requests,[owner,a,b]);assert.deepEqual(clicks,[]);await wait('候选 0');
  });
  await test('confirmed full visit pauses before marking current profile done and resumes in order',async()=>{
    await init('ok',queueFixture());await action('visit','全部',true);await wait('剩余 4 个');
    await action('pause');await wait('已暂停');const saved=await db();
    assert.deepEqual(Object.keys(saved.done),[a]);assert(!saved.run);
    await action('visit','全部',true);await wait('本批补数据完成');
    assert.deepEqual(requests,[owner,a,b,b,c,d,e]);assert.deepEqual(clicks,[]);
    assert.deepEqual(Object.keys((await db()).done),[a,b,c,d,e]);
  });
  await test('extended visit refuses malformed or excessive counts and a cancelled confirmation',async()=>{
    const s=queueFixture();await init('ok',s);
    for(const v of ['0','6','1e0','4.0','找候选 6','找候选 0']){
      await action('visit',v);await wait('请输入 1–5');
    }
    await action('visit','全部',false);await wait('已取消日期核验');
    assert.deepEqual(await db(),s);assert.deepEqual(requests,[owner]);assert.deepEqual(clicks,[]);
  });
  await test('full visit does not resume when the owner changes',async()=>{
    await init('switch',queueFixture());await action('visit','全部',true);await wait('已停止');
    assert.deepEqual(requests,[owner,a]);assert.deepEqual(clicks,[]);
  });
  await test('expired list never opens a new visit dialog',async()=>{
    const s=queueFixture();s.collected=Date.now()-86400000;
    await init('ok',s);await action('visit');await wait('请先采集新的本人关注列表');
    assert.deepEqual(requests,[owner]);assert.deepEqual(dialogs,[]);assert.deepEqual(clicks,[]);
  });
  if(process.argv.includes('--queue'))return;
  // Every relationship target below is an intercepted local fixture. Nothing
  // leaves this temporary context. Never connect it to an existing profile.
  const chooser=async()=>{
    await action('unfollow');
    const checks=p.locator('#xhs-picker input');
    await checks.first().waitFor();
    assert.equal(await p.locator('#xhs-picker input:checked').count(),0);
    assert(await p.isDisabled('#xhs-review'));
    return checks;
  };
  const launch=async(indexes,reply='确认取关 '+indexes.length)=>{
    const checks=await chooser();
    for(const i of indexes) await checks.nth(i).check();
    answers.push(reply);await action('review');
  };
  await test('only the selected author can be acted on and success needs a new navigation',async()=>{
    await init();await launch([1]);await wait('本批取关核验完成');
    const s=await db();
    assert.deepEqual(requests,[owner,b,b]);assert.deepEqual(clicks,[b]);assert(!s.pending && !s.run);
    assert.deepEqual(s.results,{[b]:'verified'});assert.equal(s.users[a].in_following,true);
    assert.equal(s.users[b].in_following,false);assert(!dialogs[0].includes(a));
    assert(dialogs[0].includes(b) && dialogs[0].includes(owner) && dialogs[0].includes('第二个'));
    const [dl]=await Promise.all([p.waitForEvent('download'),action('json')]);
    const rows=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));
    assert.deepEqual(rows.map(x=>x.unfollowed),[false,true]);
    await p.reload();await wait('已验证取关 1');assert.deepEqual(clicks,[b]);
  });
  await test('two-item batch preserves chosen order through final verification',async()=>{
    await init('numeric');await launch([1,0]);await wait('本批取关核验完成');
    const s=await db();
    assert.deepEqual(clicks,[b,a]);assert.deepEqual(requests,[owner,b,b,a,a]);
    assert.equal(s.queue.length,0);assert.deepEqual(s.batch,[b,a]);await wait('已验证取关 2');
  });
  await test('already absent is skipped without a click or successful unfollow count',async()=>{
    await init('already');await launch([0,1]);await wait('本批取关核验完成');
    assert.deepEqual(clicks,[]);assert.deepEqual(requests,[owner,a,b]);
    assert.deepEqual((await db()).results,{[a]:'already',[b]:'already'});await wait('已验证取关 0');
  });
  for(const reply of [false,'确认取关 2','yes'])await test('cancel or wrong final phrase '+reply,async()=>{
    await init();await launch([0],reply);await wait('未确认，未执行');await unchanged();
  });
  await test('escape from empty selection and forged click never authorize',async()=>{
    await init();await p.evaluate(()=>document.querySelector('#xhs-unfollow').click());
    assert.equal(await p.locator('dialog').count(),0);
    await chooser();await p.keyboard.press('Escape');await wait('已取消，未执行');await unchanged();
  });
  await test('no candidates after protection, exact boundary or absent proof',async()=>{
    const s=structuredClone(seed);s.protected=[a];s.users[b].latest_note_time=s.done[b]-366*86400000;
    await init('ok',s);await action('unfollow');await wait('没有合格候选');assert.deepEqual(clicks,[]);
    s.users[a].starred=true;s.protected=[];s.users[b].source='import';
    await init('ok',s);await action('unfollow');await wait('没有合格候选');assert.deepEqual(clicks,[]);
  });
  await test('stale snapshot rejected before selection',async()=>{
    await init('ok',{...seed,collected:Date.now()-86400000});await action('unfollow');await wait('采集并核验新名单');
    assert.deepEqual(clicks,[]);assert.equal(dialogs.length,0);
  });
  await test('no selection from imported history',async()=>{
    await init();answers.push(true);
    const tmp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'skill-test-'));
    try {
      const file=path.join(tmp,'test.json');
      fs.writeFileSync(file,JSON.stringify([{user_id:a,nickname:'A',tier:'candidate',source:'ssr',latest_note_time:old}]));
      await p.locator('#xhs-import-file').setInputFiles(file);
      await wait('仅供查阅');
    } finally {fs.rmSync(tmp,{recursive:true,force:true})}
    await action('unfollow');await wait('采集并核验新名单');assert.deepEqual(clicks,[]);
  });
  for(const mode of ['wrong','switch','ambiguous','star','pin','recent','nodate','disabled','captcha','conflict','renamed','quota'])
    await test('stop before action on '+mode,async()=>{
      await init(mode);await launch([0,1]);await wait('已停止');
      assert.deepEqual(clicks,[]);assert(!requests.includes(b));assert.equal((await db()).users[a].in_following,true);
    });
  for(const mode of ['unchanged','rollback','modal'])await test('never retry ambiguous result '+mode,async()=>{
    await init(mode);await launch([0,1]);await wait('已停止');const s=await db();
    assert.equal(s.pending,a);assert.deepEqual(clicks,[a]);assert.equal(s.results[a],'unknown');
    assert.equal(s.users[a].in_following,true);assert(!requests.includes(b));
    await p.reload();await wait('请人工核查');await action('unfollow');await wait('未核实的操作');
    await action('reset2');await wait('未核实的操作');assert.deepEqual(clicks,[a]);
    await action('resolve',true);await wait('已转人工核查');assert(!(await db()).collected);
    assert.equal((await db()).results[a],'manual');
  });
  await test('pause before click revokes remaining approvals',async()=>{
    await init();await launch([0,1]);await wait('即将核对取关');await action('pause');await wait('已暂停');
    await p.waitForTimeout(600);assert.deepEqual(clicks,[]);assert(!(await db()).run);
    await p.reload();await wait('就绪');assert.deepEqual(clicks,[]);
  });
  await test('storage changed since preview cancels authorization',async()=>{
    await init();const boxes=await chooser();await boxes.first().check();
    await p.evaluate(k=>{const s=JSON.parse(localStorage[k]);s.revision++;localStorage[k]=JSON.stringify(s)},key);
    await action('review');await wait('存储发生变化');assert.deepEqual(clicks,[]);assert.equal(dialogs.length,0);
  });
  await test('picker holds writer lock and cannot select a sixth item',async()=>{
    const s=structuredClone(seed);
    for(const ch of 'cdef'){const id=ch.repeat(24);s.users[id]={...s.users[a],user_id:id};s.done[id]=s.done[a]}
    await init('ok',s);const boxes=await chooser();
    for(let i=0;i<6;i++)await boxes.nth(i).click();
    assert.equal(await p.locator('#xhs-picker input:checked').count(),5);
    const other=await ctx.newPage();listen(other);await other.goto(route(owner));await wait('就绪',other);
    await other.click('#xhs-unfollow');await wait('另一个标签页',other);
    await p.keyboard.press('Escape');await wait('已取消，未执行');assert.deepEqual(clicks,[]);
  });
  await test('pause after click retains unknown, no second action after refresh',async()=>{
    await init();await launch([0,1]);
    await p.waitForFunction(k=>JSON.parse(localStorage[k]).pending,key,{polling:10});
    await action('pause');await wait('已暂停');
    const s=await db();assert.deepEqual(clicks,[a]);assert.equal(s.pending,a);
    assert.equal(s.results[a],'unknown');assert(!s.run);
    await p.reload();await wait('请人工核查');await action('clear');await wait('未核实的操作');
    assert.deepEqual(clicks,[a]);assert.equal((await db()).pending,a);
  });
  await test('first profile changed from followed to absent without stable evidence',async()=>{
    await init('unstable');await launch([0,1]);await wait('已停止');
    assert.deepEqual(clicks,[]);assert(!requests.includes(b));
  });
  await test('owner with no explicit page ID still needs matching author and verified dates',async()=>{
    await init('noid');await launch([0]);await wait('本批取关核验完成');
    assert.deepEqual(clicks,[a]);assert.equal((await db()).results[a],'verified');
  });
  await test('navigation refresh before dispatch does not resume the approved batch',async()=>{
    await init();await launch([0]);await wait('即将核对取关');await p.reload();await wait('就绪');
    await p.waitForTimeout(550);assert.deepEqual(clicks,[]);assert(!(await db()).pending);
  });
  if(process.argv.includes('--actions'))return;
  await test('new route, XHR, DOM star always protects, refresh',async()=>{
    await begin('1');await draw([{...row(a),star:true}]);await send(packet(),route2,true);
    await wait('采集完成');await p.reload();await wait('就绪');assert.equal((await db()).users[a].starred,true);assert.deepEqual(clicks,[]);
  });
  await test('explicit count without pagination flag',async()=>{
    await begin('1');await draw([row(a)]);await send({items:[row(a)]},route2);await wait('采集完成');
    assert.equal(Object.keys((await db()).users).length,1);
  });
  await test('new route automatic scroll leads to actual second page',async()=>{
    await begin('');const records=Array.from({length:6},(_,i)=>({...row((i+2).toString().repeat(24)),nickname:'test'+i}));
    await draw(records);await send({items:records,has_more:true},route2);
    await p.waitForFunction(()=>document.querySelector('.xhs-following-scroll').scrollTop>0);
    await p.evaluate(()=>{const box=document.querySelector('.xhs-following-scroll'),r=box.firstChild.cloneNode(true);
      r.querySelector('.xhs-relation-name').textContent='第二个';box.appendChild(r)});
    await send(packet(row(b)),route2,true);await wait('采集完成');assert.equal(Object.keys((await db()).users).length,7);
    assert.deepEqual(clicks,[]);
  });
  await test('alternate first-party host, accepted list, same DOM, XHR',async()=>{
    await begin('1');await draw([row(a)]);await send(packet(),'https://simulated.rednote.com'+route2,true);
    await wait('采集完成');await wait('新增域 1');assert.equal(Object.keys((await db()).users).length,1);
    assert.deepEqual(clicks,[]);
  });
  await test('mutual follow with non-boolean code stays manual',async()=>{
    await begin();await draw([{...row(a),state:'互相关注'}]);await send(packet({...row(a),follow_status:2}));
    await wait('采集完成');assert.equal((await db()).users[a].starred,false);
  });
  for(const [label,data,url,msg] of [
    ['wrong owner',packet(),route1+'?user_id='+b,'不属于'],
    ['two arrays',{...packet(),nested:packet()},route1,'唯一的关注'],
    ['same name different row order',packet(row(b)),route1,'顺序'],
    ['inactive',packet({...row(a),follow_status:0}),route1,'未识别关注状态'],
    ['unknown state',packet({...row(a),follow_status:9}),route1,'未识别关注状态'],
    ['mutual contradiction',packet({...row(a),follow_status:2}),route1,'与网页不一致'],
    ['inconsistent flags',{...packet(),hasMore:true},route1,'分页标记'],
    ['nickname invalid',packet({...row(a),nickname:''}),route1,'昵称格式'],
    ['total discrepancy',{...packet(),total:2},route1,'总数'],
    ['mismatched IDs',packet({...row(a),userId:b}),route1,'冲突']
  ])await test(label,async()=>{await begin('1');await draw([row(a)]);await send(data,url);await wait(msg);await unchanged()});
  await test('no ID response: advances once, no guessed IDs or partial writes',async()=>{
    await begin();await draw(Array(8).fill(row(a)));
    for(const u of ['https://example.invalid'+route2,'/api/sns/web/v1/user/followers','/api/fans/list','/api/recommend/following','/api/sns/web/v1/feed'])await send(packet(),u);
    await wait('分页没有进展');await wait('列表路径 0');
    assert(await p.locator('.xhs-following-scroll').evaluate(el=>el.scrollTop>0));await unchanged();
  });
  await test('no end marker and no exact count cannot commit',async()=>{
    await begin();await draw([row(a)]);await send({users:[row(a)]});await wait('分页没有进展');await unchanged();
  });
  await test('missing first page cannot commit',async()=>{
    await begin('2');await draw([row(a),row(b)]);await send(packet(row(b)));await wait('已到末页但总数不符');await unchanged();
  });
  await test('fans tab cannot authorize collection',async()=>{
    await begin();await draw([row(a)],{fans:true});await send(packet());await wait('未看到本人关注弹窗');await unchanged();
  });
  await test('rate limited',async()=>{
    await begin('1','rate');await draw([row(a)]);await send(packet());await wait('429');await unchanged();
  });
  await test('pause before commit and refresh',async()=>{
    await begin();await draw([row(a)]);await send(packet());await action('pause');await wait('已暂停');
    await p.reload();await wait('就绪');await unchanged();
  });
  await test('GM failed save leaves prior UI and stored data',async()=>{
    await begin();await draw([row(a)]);await p.evaluate(()=>window.fail=true);await send(packet());await wait('GM 存储失败');await wait('关注 2');await unchanged();
  });
  await test('59 pages / 1175 IDs / 7 protected stars / 3 mutual, no extra page',async()=>{
    await begin('1175');
    const makePage=i=>Array.from({length:i===58?15:20},(_,j)=>{
      const n=i*20+j;
      return {...row((n+1).toString(16).padStart(24,'0')),nickname:'row '+n,
        pin_status:n<7?1:0,follow_status:n>=1172?2:1};
    });
    for(let i=0;i<59;i++)api.push({success:true,data:{users:makePage(i),has_more:i<58,total:1175}});
    await draw([]);
    await p.evaluate(async url=>{
      const box=document.querySelector('.xhs-following-scroll');
      box.style.height='600px';
      let busy=false,idx=0;
      async function load(){
        if(busy||idx>=59)return;
        busy=true;
        const response=await fetch(url+(idx===0?'':String(idx)));idx++; const data=await response.json();
        for(const u of data.data.users){
          const r=document.createElement('div');
          r.className='xhs-relation-item';r.style.height='36px';
          r.innerHTML='<span class="xhs-relation-name"></span>'+(u.pin_status?'<span class="xhs-relation-star">★</span>':'')+
            '<div class="xhs-relation-action">'+(u.follow_status===2?'互相关注':'已关注')+'</div>';
          r.querySelector('span').textContent=u.nickname;box.appendChild(r);
        }
        busy=false;
      }
      box.addEventListener('scroll',()=>{if(box.scrollTop+box.clientHeight>=box.scrollHeight-10)load()});
      await load();
    },selfURL);
    await p.locator('#xhs-status').filter({hasText:'采集完成'}).waitFor({timeout:55000});
    const res=Object.values((await db()).users);
    assert.equal(res.length,1175);assert.equal(res.filter(x=>x.starred).length,7);
    await p.reload();await wait('关注 1175');
    for(const ext of ['json','csv']) {
      const [download]=await Promise.all([p.waitForEvent('download'),action(ext)]);
      const body=fs.readFileSync(await download.path(),'utf8');
      if (ext==='json')assert.equal(new Set(JSON.parse(body).map(r=>r.user_id)).size,1175);
      else assert.equal(body.trim().split('\n').length,1176);
    }
    assert.equal(res.filter(x=>x.review_reason==='status').length,3);
    assert.equal(res.at(-1).nickname,'row 1174');assert.equal(api.length,0);assert.deepEqual(clicks,[]);
  });
  await test('synthetic self: differing display and code, 59 data pages / 1176 IDs / 7 protected stars / 3 mutual, no extra page',async()=>{
    await begin('1176');
    const makePage=i=>Array.from({length:i===58?16:20},(_,j)=>{
      const n=i*20+j;
      return {...row((n+1).toString(16).padStart(24,'0')),nickname:'row '+n,
        pin_status:n<7?1:0,follow_status:n>=1173?1:n%2?3:2};
    });
    for(let i=0;i<59;i++)api.push({success:true,data:{user_list:makePage(i),has_more:true,cursor:String(i+1),total:1176}});
    await draw([]);
    await p.evaluate(async url=>{
      const box=document.querySelector('.xhs-following-scroll');
      box.style.height='600px';
      let busy=false,idx=0;
      async function load(){
        if(busy)return;
        if(idx>=59){console.log('CLICK:extraPage');return;}
        busy=true;
        const response=await fetch(url+(idx===0?'':String(idx)));idx++; const data=await response.json();
        for(const u of data.data.user_list){
          const r=document.createElement('div');
          r.className='xhs-relation-item';r.style.height='36px';
          r.innerHTML='<span class="xhs-relation-name"></span>'+(u.pin_status?'<span class="xhs-relation-star">★</span>':'')+
            '<div class="xhs-relation-action">'+(u.follow_status===1?'互相关注':'已关注')+'</div>';
          r.querySelector('span').textContent=u.nickname+(u.nickname==='row 595'?' - label':'');box.appendChild(r);
        }
        busy=false;
      }
      box.addEventListener('scroll',()=>{if(box.scrollTop+box.clientHeight>=box.scrollHeight-10)load()});
      await load();
    },selfURL);
    await p.locator('#xhs-status').filter({hasText:'采集完成'}).waitFor({timeout:55000});
    const res=Object.values((await db()).users);
    assert.equal(res.length,1176);assert.equal(res.filter(x=>x.starred).length,7);
    await p.reload();await wait('关注 1176');
    for(const ext of ['json','csv']) {
      const [download]=await Promise.all([p.waitForEvent('download'),action(ext)]);
      const body=fs.readFileSync(await download.path(),'utf8');
      if (ext==='json')assert.equal(new Set(JSON.parse(body).map(r=>r.user_id)).size,1176);
      else assert.equal(body.trim().split('\n').length,1177);
    }
    assert.equal((await db()).countConfirmed,true);
    assert.equal(res.filter(x=>x.starred===null).length,0);
    assert.equal(res[595].review_reason,'display_name');assert.equal(res[595].nickname,'row 595');
    assert.equal(res[21].review_reason,undefined);assert.equal(res[21].relation_code,3);
    assert.equal(res.at(-1).nickname,'row 1175');assert.equal(api.length,0);assert.deepEqual(clicks,[]);
  });
  await test('exact count with no API is a tally, not a new list',async()=>{
    await begin('8');await draw(Array(8).fill({...row(a),star:true}));
    await wait('仅网页清点完成');await wait('星标 8');await unchanged();
  });
  await test('alternate route with Muse fields and response envelope',async()=>{
    await begin('1');await draw([row(a)]);await send(packet(),'/api/sns/web/v9/user/get_following_users');
    await wait('采集完成');await wait('兼容识别');assert.equal((await db()).users[a].user_id,a);assert.deepEqual(clicks,[]);
  });
  await test('compat route missing pin status cannot commit',async()=>{
    await begin('1');await draw([row(a)]);await send(packet({...row(a),pin_status:undefined}),'/api/sns/web/v9/user/get_following_users');
    await wait('缺少星标');await unchanged();
  });
  // Observed request shapes. Response bodies below are synthetic.
  const live=(type='self',cursor='',tab='all')=>'https://webapi.rednote.com/api/sns/web/v1/user/followings/'+type+
    '?user_id='+owner+'&cursor='+cursor+'&order=2&tab_type='+tab+'&source=user_profile';
  await test('empty reports are disabled',async()=>{
    await init('ok',null);
    for(const ext of ['json','csv'])assert(await p.isDisabled('#xhs-'+ext));
  });
  await test('observed self URL, ignore extra, invalid, foreign and ambiguous query, roundtrip JSON',async()=>{
    await begin('1');await draw([row(a)]);
    for(const url of [live('extra'),live('batch_list'),live('self','','invalid'),live().replace(owner,b),live()+'&tab_type=all']){
      await send(packet(row(b)),url,true);
    }
    await send({user_list:[row(a)],cursor:'',has_more:false},live(),true);
    await wait('采集完成');await wait('self user_list/has_more/cursor');
    assert.deepEqual(Object.keys((await db()).users),[a]);
    const [dl]=await Promise.all([p.waitForEvent('download'),action('json')]);
    answers.push(true);await p.locator('#xhs-import-file').setInputFiles(await dl.path());
    await wait('仅供查阅的导入记录');assert.equal((await db()).users[a].source,'import');
    assert(!(await db()).collected);
  });
  await test('preload all before switching from invalid to all',async()=>{
    await init();await draw([row(a)]);await action('scroll','');await wait('现在打开批量管理');
    await send({users:[row(a)],has_more:false},live('batch_list'),true);
    await send({users:[]},live('batch_list','','invalid'),true);
    await p.evaluate(()=>{
      document.querySelector('.reds-modal').innerHTML='<div class="xhs-batch-panel"><button class="xhs-filter-tab active">失效账号 0</button>'+
        '<button class="xhs-filter-tab">全部 1</button><div class="xhs-batch-scroll" style="overflow:auto;height:100px"></div>'+
        '<button class="xhs-batch-unfollow-btn" disabled>取消关注</button></div>';
    });
    await showAll();await wait('采集完成');await wait('batch_list users/has_more');
    assert.equal((await db()).users[a].starred,true);assert.deepEqual(clicks,[]);
  });
  await test('missing first cursor preserves old report, cancelled stale export',async()=>{
    await begin('1');await draw([row(a)]);await send(packet(),live('self','not-first'));
    await wait('缺少首批 ID');await unchanged();await Promise.all([p.waitForEvent('dialog'),action('csv',false)]);await wait('上次名单');
    assert.match(dialogs.at(-1),/已保存名单/);
  });
  await test('discontinuous cursor never commits',async()=>{
    await begin('2');await draw([row(a),row(b)]);await send({users:[row(a)],has_more:true,cursor:'next'},live());
    await send(packet(row(b)),live('self','skipped'));await wait('游标不连续');await unchanged();
  });
  await test('replayed ID on a different cursor never commits',async()=>{
    await begin('2');await draw([row(a),row(b)]);await send({users:[row(a)],has_more:true,cursor:'next'},live());
    await send(packet(),live('self','next'));await wait('ID 重复');await unchanged();
  });
  async function nativePanel(enabled=false){
    await init();await p.evaluate(enabled=>{
      const e=document.createElement('div');e.className='reds-modal';
      e.innerHTML='<div class="xhs-batch-panel"><button class="xhs-filter-tab active">失效账号 0</button>'+
      '<button class="xhs-filter-tab">全部 1</button><div class="xhs-batch-scroll" style="overflow:auto;height:100px"></div>'+
      '<button class="xhs-batch-unfollow-btn" onclick="console.log(\'CLICK:danger\')" '+(enabled?'':'disabled')+'>取消关注</button></div>';
      document.body.appendChild(e);
    },enabled);
  }
  async function showAll(){
    await p.evaluate(()=>{
      const t=document.querySelectorAll('.xhs-filter-tab');
      t[0].classList.remove('active');t[1].classList.add('active');
      document.querySelector('.xhs-batch-scroll').innerHTML='<div class="xhs-relation-item batch-mode"><span class="xhs-relation-checkbox" onclick="console.log(\'CLICK:checkbox\')"></span><span class="xhs-relation-name">=1+1</span><span class="xhs-relation-star">★</span></div>';
    });
  }
  for (const mode of ['same','name','star','status','cursor','id','third']) {
    await test('management first page replay '+mode,async()=>{
      await nativePanel();await action('scroll','');await wait('现在选择全部');
      const data={user_list:[row(a)],has_more:false,cursor:'',total:1};
      await send(data,live('batch_list'),true);
      await wait('采集 1 /');await showAll();
      const again=JSON.parse(JSON.stringify(data));
      if(mode==='star')again.user_list[0].pin_status=1;
      if(mode==='status')again.user_list[0].follow_status=2;
      if(mode==='name')again.user_list[0].nickname='different';
      if(mode==='cursor')again.cursor='different';
      if(mode==='id')again.user_list[0].user_id=b;
      await send(again,live('batch_list'),true);
      if(mode==='third')await send(again,live('batch_list'),true);
      if(mode==='same'){
        await wait('采集完成');await wait('解析 1 页');assert.deepEqual(Object.keys((await db()).users),[a]);
      }else{await wait('首批数据变化或重复多次');await unchanged()}
      assert.deepEqual(clicks,[]);
    });
  }
  for (const mode of ['complete','partial','more','ambiguous','wrongCursor','noFlag','null','badDOM','repeated']) {
    await test('empty terminal page '+mode,async()=>{
      const total=mode==='partial'?2:1;
      await begin(String(total));await draw([row(mode==='badDOM'?b:a)]);
      const first={user_list:[row(a)],has_more:true,cursor:'next',total};
      await send(first,live());await wait('采集 1 /');
      const terminal={user_list:[],has_more:false,cursor:'',total};
      if(mode==='more')terminal.has_more=true;
      if(mode==='ambiguous')terminal.users=[row(b)];
      if(mode==='noFlag')delete terminal.has_more;
      if(mode==='null')terminal.user_list=null;
      await send(terminal,live('self',mode==='wrongCursor'?'bad':'next'));
      if(mode==='repeated')await send(terminal,live('self','next'));
      if(mode==='complete'||mode==='null'){
        await wait('采集完成');await wait('已核对空末页');await wait('解析 1 页');
        assert.deepEqual(Object.keys((await db()).users),[a]);
      }else{await wait('已停止');await unchanged()}
      assert.deepEqual(clicks,[]);
    });
  }
  await test('matching total in management stops without an extra page, retains read-only caution',async()=>{
    await nativePanel();await action('scroll','');await wait('现在选择全部');await showAll();
    await send({user_list:[row(a)],total:1,cursor:'next',has_more:true},live('batch_list'),true);
    await wait('采集完成');await wait('按总数保存');assert.equal((await db()).countConfirmed,true);
    await p.reload();await wait('按总数保存');assert.equal((await db()).users[a].starred,true);
  });
  await test('numeric input alone cannot end a continuing list',async()=>{
    await begin('1');await draw([row(a)]);await send({user_list:[row(a)],cursor:'next',has_more:true},live());
    await wait('分页没有进展');await unchanged();
  });
  await test('same counts but nickname mismatch blocks early commit',async()=>{
    await begin('1');await draw([row(b)]);await send({user_list:[row(a)],total:1,cursor:'next',has_more:true},live());
    await wait('顺序');await unchanged();
  });
  await test('realistic Set literal and no GM_saveTab callback, visit and re-read',async()=>{
    await begin('1');await draw([row(a)]);await send({user_list:[row(a)],total:1,cursor:'end',has_more:false},live(),true);
    await wait('采集完成');await action('visit','1');await wait('本批补数据完成');
    const data=await db();assert.equal(data.users[a].source,'ssr');assert.equal(data.users[a].incomplete,false);
    assert.equal(data.users[a].latest_note_time,old);assert.equal(data.queue.length,0);
    assert.equal(data.countConfirmed,false);assert.deepEqual(clicks,[]);
  });
  await test('official all tab exact total and protected API row',async()=>{
    await nativePanel();await action('scroll','');await wait('现在选择全部');await showAll();await send(packet());
    await wait('采集完成');assert.equal((await db()).users[a].starred,true);assert.deepEqual(clicks,[]);
  });
  await test('official all tab no API cannot replace list',async()=>{
    await nativePanel();await action('scroll','');await wait('现在选择全部');await showAll();
    await wait('仅网页清点完成');await unchanged();
  });
  await test('active action or selection stops before prompt',async()=>{
    await nativePanel(true);await action('scroll');await wait('未勾选');await unchanged();
  });
  await test('selection during run stops, no relationship clicks',async()=>{
    await nativePanel();await action('scroll','');await wait('现在选择全部');await showAll();
    await p.locator('.xhs-relation-checkbox').evaluate(x=>x.classList.add('checked'));
    await wait('未勾选');await unchanged();
  });
  await test('single profile check independent of empty collection',async()=>{
    await init('ok',null);await p.goto(route(a));await wait('就绪');
    await action('sample');await wait('本页日期抽查');await wait('内嵌数据匹配');
    assert.equal(await db(),null);assert.deepEqual(clicks,[]);
  });
  await test('single missing date cannot create candidate',async()=>{
    await init('nodate',null);await p.goto(route(a));await wait('就绪');await action('sample');await wait('无日期');
    assert.equal(await db(),null);assert.deepEqual(clicks,[]);
  });
  await test('single sample ignores statistics but blocks ambiguous controls',async()=>{
    await init('ambiguous');await p.goto(route(a));await wait('就绪');await action('sample');await wait('无法确认已关注');await unchanged();
  });
  await test('management, 1176 rows plus explicit terminal, full JSON and CSV identity check',async()=>{
    await nativePanel();
    await p.locator('.xhs-filter-tab').last().evaluate(x=>x.textContent='全部 1176');
    await action('scroll','');await wait('现在选择全部');await showAll();
    const accounts=Array.from({length:1176},(_,i)=>({...row((i+1).toString(16).padStart(24,'0')),
      nickname:'sample '+i,pin_status:i<7?1:0,follow_status:i>=1173?1:2}));
    for(let page=0;page<59;page++){
      const part=accounts.slice(page*20,page*20+20);
      await send({user_list:part,has_more:true,total:1176,cursor:String(page+1)},live('batch_list',page?String(page):''),true);
    }
    await send({user_list:[],has_more:false,total:1176,cursor:''},live('batch_list','59'),true);
    await p.evaluate(accounts=>{
      const b=document.querySelector('.xhs-batch-scroll'),tpl=b.firstElementChild;
      b.replaceChildren(...accounts.map(u=>{
        const r=tpl.cloneNode(true);r.querySelector('.xhs-relation-name').textContent=u.nickname+(u.nickname==='sample 595'?' - tag':'');
        if(!u.pin_status)r.querySelector('.xhs-relation-star').remove();
        return r;
      }));
    },accounts);
    await wait('采集完成');await wait('已核对空末页');await p.reload();await wait('关注 1176');
    assert.equal((await db()).countConfirmed,false);
    const expected=accounts.map(u=>u.user_id);
    for(const ext of ['json','csv']){
      const [d]=await Promise.all([p.waitForEvent('download'),action(ext)]);
      const body=fs.readFileSync(await d.path(),'utf8');
      if(ext==='json'){
        const rows=JSON.parse(body);
        assert.deepEqual(rows.map(u=>u.user_id),expected);
        assert.equal(rows.filter(u=>u.protected).length,7);
        assert.equal(rows[595].review_reason,'display_name');assert.equal(rows[595].tier,'manual');
        assert.equal(rows[595].nickname,'sample 595');
      }else assert.deepEqual(body.trim().split('\n').slice(1).map(line=>line.split(',')[0]),expected.map(id=>'"id_'+id+'"'));
    }
    assert.deepEqual(clicks,[]);
  });
  await test('unresolved last request cannot commit even after all rows appear',async()=>{
    await begin('1');await draw([row(a)]);
    await send({user_list:[row(a)],total:1,has_more:true,cursor:'pending'},live());
    let unblock;
    const pending=new Promise(resolve=>unblock=resolve);
    await p.route(u=>u.searchParams.get('cursor')==='pending',async r=>{await pending;await r.abort()});
    await p.evaluate(url=>{fetch(url).catch(()=>{})},live('self','pending'));
    try {await wait('分页没有进展');await unchanged()} finally {unblock()}
  });
  for(const code of [2,3])await test('self numeric '+code+' with verified following label retains pin and age tier',async()=>{
    await begin('');await draw([row(a)]);
    await send({user_list:[{...row(a),follow_status:code}],total:1,cursor:'next',has_more:code===2},live(),true);
    await wait('采集完成');await p.reload();await wait('关注 1');
    assert.equal((await db()).users[a].starred,false);
    await action('visit','1');await wait('本批补数据完成');
    const [dl]=await Promise.all([p.waitForEvent('download'),action('json')]);
    const [r]=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));
    assert.equal(r.source,'ssr');assert.equal(r.tier,'candidate');assert.equal(r.date_tier,'over_366d');
    assert.equal(r.relation_code,code);assert.equal(r.relation_label,'following');
    assert.equal(r.pagination,code===2?'matched_total_more':'end');assert.deepEqual(clicks,[]);
  });
  for(const mode of ['missingTotal','absent','mismatch'])await test('self numeric status rejects '+mode,async()=>{
    await begin('1');await draw([{...row(mode==='mismatch'?b:a),state:mode==='absent'?'关注':'已关注'}]);
    const data={user_list:[{...row(a),follow_status:2}],total:1,cursor:'',has_more:false};
    if(mode==='missingTotal')delete data.total;
    await send(data,live(),true);await wait('已停止');await unchanged();
  });
  for(const mode of ['swapped','adjacent','foreign','display_and_code','star','literal'])await test('display review '+mode,async()=>{
    const list=[row(a),row(b),{...row('c'.repeat(24)),nickname:'last'}];
    if(mode==='literal')list[1].nickname='real - name';
    if(mode==='display_and_code')list[1].follow_status=3;
    const view=list.map(x=>({...x}));
    if(mode!=='literal')view[1].nickname='different';
    if(mode==='swapped')view[1].nickname=list[2].nickname;
    if(mode==='adjacent')view[2].nickname='different two';
    if(mode==='star')view[1].star=true;
    await begin('3');await draw(view);
    await send({user_list:list,total:3,cursor:'',has_more:false},mode==='foreign'?route1:live());
    if(['swapped','adjacent','foreign'].includes(mode)){await wait('已停止');await unchanged();return}
    await wait('采集完成');await p.reload();await wait('关注 3');
    const u=(await db()).users[b];assert.equal(u.nickname,list[1].nickname);
    if(mode==='literal'){assert.equal(u.review_reason,undefined);return}
    const reason='display_name';
    assert.equal(u.review_reason,reason);await wait('显示名 1');
    const [dl]=await Promise.all([p.waitForEvent('download'),action('json')]);
    const item=JSON.parse(fs.readFileSync(await dl.path(),'utf8'))[1];
    assert.equal(item.tier,mode==='star'?'keep':'manual');assert.equal(item.review_reason,reason);
    const [csv]=await Promise.all([p.waitForEvent('download'),action('csv')]);
    assert(fs.readFileSync(await csv.path(),'utf8').includes('"'+reason+'"'));
    answers.push(true);await p.locator('#xhs-import-file').setInputFiles(await dl.path());
    await wait('仅供查阅的导入记录');assert.equal((await db()).users[b].review_reason,reason);
    assert.deepEqual(clicks,[]);
  });
  for(const mode of ['recent','ok','nodate'])await test('batch_list count-only with numeric code '+mode,async()=>{
    await nativePanel();
    await action('scroll','');await wait('现在选择全部');await showAll();
    await p.locator('.xhs-relation-star').evaluate(x=>x.remove());
    await send({user_list:[{...row(a),follow_status:3}],total:1,cursor:'next',has_more:true},live('batch_list'),true);
    await wait('采集完成');const snapshot=await db();
    await init(mode,snapshot);await action('visit','1');await wait('本批补数据完成');
    const [dl]=await Promise.all([p.waitForEvent('download'),action('json')]);
    const [r]=JSON.parse(fs.readFileSync(await dl.path(),'utf8'));
    assert.equal(r.tier,{recent:'keep',ok:'candidate',nodate:'manual'}[mode]);
    assert.equal(r.pagination,'matched_total_more');assert.equal(r.relation_label,'all');
    assert.equal(r.starred,false);assert.equal(r.review_reason,undefined);assert.deepEqual(clicks,[]);
  });
  await test('blocked second tab',async()=>{
    await begin();const other=await ctx.newPage();listen(other);await other.goto(route(owner));await wait('就绪',other);
    await other.click('#xhs-visit');await wait('另一个标签页',other);await action('pause');await wait('已暂停');await unchanged();
  });
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>browser?.close());
