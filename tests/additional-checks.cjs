// Run from the repository root with local Chrome and Playwright.
// All pages and responses are intercepted. No connection to an existing browser.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {chromium}=require('playwright');
const js=fs.readFileSync('xhs-following-cleanup.user.js','utf8');
const host='https://www.rednote.com', owner='1'.repeat(24), a='a'.repeat(24), b='b'.repeat(24);
const route=id=>host+'/user/profile/'+id, key='xhs321readonly.www.rednote.com.'+owner;
const {review}=require(path.resolve('scripts/review.cjs'));
const old=Date.now()-420*86400000, at=Date.now()-10000;
const row=id=>({user_id:id,nickname:'Synthetic author',starred:false,in_following:true,source:'ssr',checked_at:at,latest_note_time:old,latest_note_date:new Date(old).toISOString().slice(0,10),incomplete:false,captured_at:new Date(at-5000).toISOString()});
const seed={owner,users:{[a]:row(a),[b]:row(b)},done:{[a]:at,[b]:at},results:{},batch:[],queue:[],protected:[],collected:at-1000,revision:1};
const mock=`
  window.unsafeWindow=window;
  window.GM_getValue=(k,d)=>localStorage.getItem(k)??d;
  window.GM_setValue=(k,v)=>{if(window.fail) throw Error('quota');localStorage.setItem(k,v)};
  window.GM_deleteValue=k=>localStorage.removeItem(k);
  window.GM_getTab=cb=>cb(JSON.parse(sessionStorage.tab||'{}'));
  window.GM_saveTab=t=>{sessionStorage.tab=JSON.stringify(t)};
  for(const k of ['setInterval','setTimeout']){
    const timer=window[k];window[k]=(fn,ms,...args)=>timer(fn,Math.max(ms/10,1),...args);
  }`;
async function run(browser,mode){
 const ctx=await browser.newContext({offline:true,serviceWorkers:'block'});
 try {
 const multi=['linkedPageTwo','linkedMoved','linkedDuplicateAvatar','linkedSameName'].includes(mode);
 const link=mode.startsWith('linked'), avatar='https://sns-avatar.rednotecdn.com/abc123456789012345678901';
 const visits=[],clicks=[],errors=[],replies=[];
 await ctx.addInitScript({content:mock+'\n'+js});
 let release, pending=new Promise(r=>release=r);
 await ctx.route('**/*',async r=>{
   const u=new URL(r.request().url()), id=u.pathname.split('/').pop();
   if(u.origin==='https://webapi.rednote.com' && u.pathname.endsWith('/followings/self')){
     const first=multi && !u.searchParams.get('cursor');
     const rec=first?{user_id:b,nickname:mode==='linkedSameName'?'Synthetic author':'Other',pin_status:1,follow_status:2}:{user_id:mode==='linkedWrongRow'?b:a,nickname:'Synthetic author',pin_status:mode==='linkedPinned'?1:0,follow_status:2};
     return r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{code:0,data:{user_list:[rec],total:mode==='linkedMoved'?3:2,has_more:mode!=='linkedWrongRow'&&(!multi||first),cursor:first?'next':'more'}}});
   }
   if(u.origin!==host)return r.abort();
   if(u.pathname==='/api/sns/web/v1/user/following'){
    if(u.searchParams.get('cursor')){await pending;return r.abort()}
    return r.fulfill({json:{code:0,data:{users:[{user_id:a,follow_status:1,nickname:'Synthetic author',pin_status:0}],has_more:false}}});
   }
   if(![owner,a,b].includes(id))return r.abort();
   visits.push(id);
   const second=clicks.length>0, basicInfo={userId:id,pin_status:0,follow_status:second?0:1};
   const note={note_id:'n1',time:old,user:{user_id:id}};
   const user={userInfo:{userId:owner},userPageData:{basicInfo},notes:[note]};
   let control=id;
   if(mode==='missingID'&&id===a){
     delete basicInfo.userId;control=b;
   }
   if(mode==='starAlias')note.user.pinStatus=1;
   if(mode==='nestedRecommendation')user.notes=[{recommendations:[note]}];
   if(mode==='conflictingAuthor')note.author={userId:b};
   if(mode==='conflictingDate'){note.publish_time=old;note.time=at}
   if(mode==='onlyRecommendation'){user.notes=[];user.recommendations=[note]}
   if(mode==='pinnedOnly')note.interact_info={sticky:true};
   if(mode==='missingPin')delete basicInfo.pin_status;
   if(mode==='missingRelation')delete basicInfo.follow_status;
   const nid='c'.repeat(24), works=mode.startsWith('works');
   if(works){
     delete user.notes;note.note_id=nid;user.posted={entries:[note]};
     if(mode==='worksNoId')delete basicInfo.userId;
     if(mode==='worksStar')note.user.pinStatus=1;
   }
   if(link){
     delete basicInfo.userId;delete basicInfo.pin_status;
     if(!second)delete basicInfo.follow_status;
     if(mode==='linkedConflict')basicInfo.userId=b;
     if(mode==='linkedPinChange')basicInfo.pin_status=1;
     if(mode==='linkedRelationConflict')basicInfo.follow_status=0;
     if(mode==='linkedNoResult' && second)delete basicInfo.follow_status;
     note.note_id=nid;
     user.notes.push({...note,note_id:'d'.repeat(24)});
   }
   const cards=link?user.notes.map(n=>`<section class="note-item"><a class="cover" href="/user/profile/${id}/${n.note_id}">cover</a>
      <a class="author" aria-current="page" href="/user/profile/${mode==='linkedOther'?b:id}"><img class="author-avatar" src="${avatar}"><span class="name">Synthetic author</span></a></section>`).join(''):'';
   const body=works?`<div class="user-page"><div class="reds-tab-item active">笔记</div>
     <div class="feeds-tab-container"><div class="tab-content-item"><div class="feeds-container">
     <section class="note-item"><a class="cover" href="/user/profile/${id}/${nid}">cover</a>
     <a class="author" aria-current="page" href="/user/profile/${mode==='worksMismatch'?b:id}">Synthetic author</a>
     ${mode==='worksPinned'?'<div class="top-wrapper">置顶</div>':''}
     </section></div></div></div></div>`:'';
   const virtual=mode.startsWith('worksVirtual')?`<div style="height:4500px"></div>
     <script>
     const card=document.querySelector('section.note-item'), src=window.__INITIAL_STATE__.user.posted.entries[0];
     window.addEventListener('scroll',()=>{
       const lower=window.scrollY>0;
       if(lower)document.body.dataset.scrolled='yes';
       card.hidden=lower;
       if('${mode}'==='worksVirtualStar')src.user.pinStatus=Number(lower);
       if('${mode}'==='worksVirtualConflict')src.time=lower?Date.now()-500:Frozen;
     });
     const Frozen=src.time;
     </script>`:'';
   const html=`<!doctype html><meta charset="utf-8"><title>fixture</title>
   <script>window.__INITIAL_STATE__=${JSON.stringify({user})};window.fail=${mode==='quotaAtVerify'&&second};</script>
   ${body}${virtual}<div class="side-bar"><a href="/user/profile/${owner}">我</a></div>
   ${link?`<div class="user-page"><div class="reds-tab-item active">笔记</div>
      <div class="feeds-tab-container"><div class="tab-content-item"><div class="feeds-container">${cards}</div></div></div>`:''}
   <div class="user-info" ${basicInfo.userId?'data-user-id="'+id+'"':''}>
   ${link?`<img class="user-image" src="${avatar}${mode==='linkedWrongAvatar'?'-other':''}"><span class="user-redId">mock</span>`:''}
   <span class="user-name">Synthetic author</span><button class="follow-button" onclick="console.log('sim-click:${control}');this.textContent='关注'">${second?'关注':'已关注'}</button></div>`;
   return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
 });
 const p=await ctx.newPage();p.setDefaultTimeout(7000);
 p.on('console',m=>{if(m.text().startsWith('sim-click:'))clicks.push(m.text().slice(10))});
 p.on('pageerror',e=>errors.push(e.message));
 p.on('dialog',async d=>{const ans=replies.shift();if(ans===undefined){errors.push('unexpected dialog');await d.dismiss()}else await d.accept(ans)});
 const wait=t=>p.locator('#xhs-status').filter({hasText:t}).waitFor();
 const click=t=>p.click('#xhs-'+t);
 const db=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
 await p.goto(route(owner));await wait('就绪');
 await p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,seed]);
 if(link){
   const data=structuredClone(seed);
   if(multi && mode!=='linkedMoved')data.users={[b]:data.users[b],[a]:data.users[a]};
   data.users[b].nickname='Other';data.users[b].starred=true;data.users[a].relation_code=2;
   await p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,data]);
   await p.reload();await wait('就绪');await click('recheck');await wait('等待第一页');
   await p.evaluate(async({avatar,url,multi,dup})=>{
     const div=document.createElement('div');div.className='reds-modal';
     div.innerHTML='<div class="xhs-panel-tab active"><span class="xhs-tab-label">关注</span></div><div class="xhs-following-list"><div class="xhs-following-scroll" style="height:120px"><div class="xhs-relation-item"><img class="xhs-relation-avatar-img" src="'+avatar+'"><span class="xhs-relation-name">Synthetic author</span><span class="xhs-relation-action">已关注</span></div></div></div>';
     if(multi){
       const list=div.querySelector('.xhs-following-scroll'), first=list.firstChild, next=first.cloneNode(true);
       first.querySelector('.xhs-relation-name').textContent='Other';
       first.querySelector('img').src=dup?avatar:avatar+'-other';
       list.addEventListener('scroll',async()=>{list.appendChild(next);await fetch(url+'next')},{once:true});
     }
     document.body.appendChild(div);await fetch(url);
   },{avatar,multi,dup:mode==='linkedDuplicateAvatar',url:'https://webapi.rednote.com/api/sns/web/v1/user/followings/self?user_id='+owner+'&tab_type=all&source=user_profile&order=2&cursor='});
   await wait(/候选身份复核完成|已停止/);
   const r=await db();
   assert.deepEqual(r.users,data.users);assert.deepEqual(r.done,data.done);assert.equal(r.collected,data.collected);
   if(['linkedPinned','linkedWrongRow','linkedDuplicateAvatar','linkedSameName'].includes(mode)){
     assert.deepEqual(r.identity.rows,{});assert.deepEqual(clicks,[]);console.log(mode,'blocked');return;
   }
   assert.equal(r.identity?.rows[a]?.id,a,await p.locator('#xhs-status').innerText());
   if(mode==='linkedMoved')assert(r.identity.changed && r.identity.total===3);
   if(mode==='linkedExpired'){r.identity.at-=601000;await p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,r])}
   await p.reload();await wait('就绪');
 }
 if(mode.startsWith('worksVirtual')){
   const data=structuredClone(seed);delete data.done[a];
   for(const k of ['source','checked_at','latest_note_time','latest_note_date','incomplete'])delete data.users[a][k];
   if(mode==='worksVirtualRetry'){data.users[a].source='unverified';data.done[a]=at;}
   await p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,data]);
   await p.reload();await wait('就绪');
   replies.push(mode==='worksVirtualRetry'?'复查 1':'1');await click('visit');await wait('本批补数据完成');
   const saved=await db(), r=saved.users[a];
   assert.equal(await p.getAttribute('body','data-scrolled'),'yes');
   assert.deepEqual(errors,[]);assert.deepEqual(clicks,[]);assert.equal(saved.done[a],r.checked_at);
   console.log(mode,r.source,r.incomplete,r.starred);
   assert.equal(r.source,'ssr');assert.equal(r.latest_note_time,old);
   assert.equal(r.starred,mode==='worksVirtualStar');
   assert.equal(r.incomplete,mode==='worksVirtualConflict');
   return;
 }
 if(mode==='offlineAfterResolution'||mode==='offlineExpiry'||mode==='reset'){
   const data=structuredClone(seed);
   if(mode==='offlineAfterResolution'){data.pending=a;data.results[a]='unknown'}
   if(mode==='offlineExpiry'){data.users[b].captured_at=new Date(Date.now()-86400000-60000).toISOString()}
   await p.evaluate(([k,s])=>localStorage.setItem(k,JSON.stringify(s)),[key,data]);
   await p.reload();await wait('就绪');
   if(mode==='reset'){
     replies.push('');await click('reset2');await wait('②进度已重置');const s=await db();
     assert.deepEqual(s.done,{});assert.equal(Object.keys(s.users).length,2);assert(!s.users[a].checked_at&&!s.users[b].latest_note_time);
     console.log(mode,'cleared dates, retained rows');return;
   }
   if(mode==='offlineAfterResolution'){
     replies.push('','');await click('resolve');await wait('已转人工核查');
   }
   const [download]=await Promise.all([p.waitForEvent('download'),click('json')]);
   const dataOut=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
   const site=dataOut[1].tier,local=review(dataOut)[1].tier;
   console.log(mode,JSON.stringify({site,local,errors}));
   assert.equal(site,local);
   for(const [i,r] of review(dataOut).entries()) {
     for(const k of ['tier','tier_reason','date_tier'])assert.equal(r[k],dataOut[i][k]);
   }
   return;
 }
 if(mode==='inFlight'){
   replies.push('1');await click('scroll');await wait('等待第一页');
   await p.evaluate(async()=>{
    const div=document.createElement('div');div.className='reds-modal';
    div.innerHTML='<div class="xhs-panel-tab active"><span class="xhs-tab-label">关注</span></div><div class="xhs-following-list"><div class="xhs-following-scroll" style="height:120px"><div class="xhs-relation-item"><span class="xhs-relation-name">Synthetic author</span><span class="xhs-relation-action">已关注</span></div></div></div>';
    document.body.appendChild(div);
    const url='/api/sns/web/v1/user/following';await fetch(url);fetch(url+'?cursor=pending').catch(()=>{});
   });
   await wait(/采集完成|已停止/);release();const saved=await db();
   console.log(mode,{savedRows:Object.keys(saved.users).length,originalRows:2,errors});assert.deepEqual(saved,seed);return;
 }
 await click('unfollow');await p.locator('#xhs-picker input').first().check();
 if(mode==='linkedExpired'){
   await click('review');await wait('复核未完成或过期');assert.deepEqual(clicks,[]);assert.deepEqual(errors,[]);
   console.log(mode,'expired before prompt');return;
 }
 replies.push('确认取关 1');await click('review');
 await wait(/本批取关核验完成|已停止/);
 const saved=await db(),status=await p.locator('#xhs-status').innerText();
 console.log(mode,JSON.stringify({visits:visits.length,simulatedClicks:clicks.length,clickedOtherFixture:clicks.includes(b),saved:saved.results[a]||'none',persistedPending:!!saved.pending,panelCountsSuccess:status.includes('已验证取关 1'),errors}));
 {
   assert.deepEqual(errors,[]);
   if(mode==='normal'||mode==='worksPaired'||mode==='linkedOK'||mode==='linkedPageTwo'||mode==='linkedMoved'){assert.deepEqual(clicks,[a]);assert.equal(saved.results[a],'verified')}
   else if(mode==='quotaAtVerify'||mode==='linkedNoResult'){assert.equal(saved.pending,a);assert(!status.includes('已验证取关 1'))}
   else {assert.deepEqual(clicks,[]);assert.deepEqual(saved.results,{})}
 }
 } finally {await ctx.close()}
}
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking']});
 try{for(const m of ['linkedMoved','linkedSameName','linkedPageTwo','linkedDuplicateAvatar','linkedOK','linkedPinned','linkedWrongRow','linkedOther','linkedWrongAvatar','linkedExpired','linkedPinChange','linkedRelationConflict','linkedConflict','linkedNoResult','worksVirtualRetry','worksVirtual','worksVirtualStar','worksVirtualConflict','normal','worksPaired','worksNoId','worksMismatch','worksStar','worksPinned','nestedRecommendation','conflictingAuthor','missingID','onlyRecommendation','pinnedOnly','conflictingDate','starAlias','missingPin','missingRelation','quotaAtVerify','inFlight','offlineAfterResolution','offlineExpiry','reset'])await run(browser,m)}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
