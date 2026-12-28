// In-memory transport fixtures. Never reads browser data or makes network requests.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict'),{test}=require('node:test');
const src=fs.readFileSync(require('node:path').join(__dirname,'../xhs-following-cleanup.user.js'),'utf8');
const owner='1'.repeat(24),origin='https://www.rednote.com',pathname='/user/profile/'+owner;
const list=origin+'/api/sns/web/v2/relation/following/list?user_id='+owner+'&fixture=private';
function setup(shared=false){
  let reads=0;
  const body=()=>{reads++;return {data:{users:[{user_id:'b'.repeat(24),nickname:'private',follow_status:1,pin_status:0}],has_more:false}}};
  function transport(){
    return {fetch:async url=>({url,status:200,clone:()=>({text:()=>Promise.resolve(JSON.stringify(body()))})}),
      XMLHttpRequest:class extends EventTarget{
        open(){}send(){this.status=200;this.responseType='json';this.dispatchEvent(new Event('load'));this.dispatchEvent(new Event('loadend'))}
        get response(){return body()}
      }};
  }
  const c={...transport(),URL,location:{hostname:'www.rednote.com',origin,pathname,href:origin+pathname},
    document:{title:'test',querySelectorAll:()=>[]},addEventListener(){},setInterval(){},clearInterval(){},setTimeout(){},GM_getValue:()=>null};
  c.window=c.top=c;c.unsafeWindow=shared?c:transport();
  c.unsafeWindow.__INITIAL_STATE__={user:{userInfo:{userId:owner}}};
  vm.runInNewContext(src.replace('  boot();',`
    store=freshStore(ownerId());running=true;release=()=>{};
    globalThis.start=()=>capture={total:1,users:{},token:epoch,fetch:0,xhr:0,host:0,
      routes:0,pages:0,pending:0,dom:0,chain:Promise.resolve()};
    globalThis.report=s=>stats(s);
    globalThis.quit=()=>pause();
  `),c);
  return {c,reads:()=>reads};
}
for(const shared of [true,false])for(const side of ['window','unsafeWindow'])for(const kind of ['fetch','xhr']){
  test([shared?'shared':'distinct',side,kind,'exactly once'].join(' '),async()=>{
    const {c,reads}=setup(shared),s=c.start(),target=c[side];
    if(kind==='fetch')await target.fetch(list);
    else {const r=new target.XMLHttpRequest();r.open('GET',list);r.send()}
    await s.chain;assert.equal(reads(),1);assert.equal(s.pages,1);assert.equal(s[kind],1);
    assert.doesNotMatch(c.report(s),/private|rednote|111111/);
  });
}
test('final redirect host overrides original request; no response opened',async()=>{
  const {c,reads}=setup(),s=c.start(),r=new c.XMLHttpRequest();
  r.open('GET',list);r.responseURL='https://example.invalid/api/user/following';r.send();
  await s.chain;assert.equal(reads(),0);
});
test('idle, pre-session, and cancelled responses ignored',async()=>{
  const {c,reads}=setup();await c.fetch(list);
  const a=c.fetch(list),s=c.start();await a;
  const b=c.fetch(list);c.quit();await b;await s.chain;assert.equal(reads(),0);
});
test('no relationship operation present',()=>{
  assert.doesNotMatch(src,/startUnfollow|doUnfollow|xhs-unfollow|followButton|\.dispatchEvent\(new MouseEvent/);
  assert.deepEqual(src.split('\n').filter(l=>l.includes('.click(')).map(l=>l.match(/\w+\.click\(\)/)[0]),['a.click()','file.click()']);
});
for(const domain of ['regional.rednote.com','cluster.service.xiaohongshu.com','rednote.com']){
  test('fixture list on '+domain+' works once with fetch and XHR',async()=>{
    for(const kind of ['xhr','fetch']){
      const {c,reads}=setup(),s=c.start(),url=list.replace('www.rednote.com',domain);
      if(kind==='fetch')await c.fetch(url);
      else {const r=new c.XMLHttpRequest();r.open('GET',url);r.responseURL=url;r.send()}
      await s.chain;
      assert.equal(s.started,1);assert.equal(s.listStarts,1);assert.equal(s.extra,1);
      assert.equal(reads(),1);assert.equal(s.pages,1);assert.equal(s.routes,1);
      assert.doesNotMatch(c.report(s),/https|private|rednote|xiaohongshu|111111/);
    }
  });
}
for(const bad of ['https://notrednote.com','https://rednote.com.example.invalid','https://rednote.com@example.invalid',
  'https://example.invalid@rednote.com','https://a.rednote.com:8443','http://a.rednote.com',
  'https://a..rednote.com','https://bad-.xiaohongshu.com','https://rednote.com.invalid']){
  test('no response body or host match on '+bad,async()=>{
    const {c,reads}=setup(),s=c.start();
    await c.fetch(list.replace(origin,bad));await s.chain;
    assert.equal(reads(),0);assert.equal(s.host,0);assert.equal(s.outside,1);assert.equal(s.routes,0);
  });
}
test('new domain requires final URL; third-party redirect and unrelated bodies ignored',async()=>{
  const {c,reads}=setup(),s=c.start();
  for(const end of ['', 'https://example.invalid/api/sns/web/v1/user/following']){
    const r=new c.XMLHttpRequest();r.open('GET',list.replace(origin,'https://edge.rednote.com'));
    r.responseURL=end;r.send();
  }
  for(const path of ['feed','followers','unfollow','recommend/following','profile?next=following'])
    await c.fetch('https://edge.rednote.com/api/sns/web/v1/user/'+path);
  await s.chain;assert.equal(s.listStarts,2);assert.equal(s.routes,0);assert.equal(reads(),0);
  assert.equal(s.outside,1);assert.equal(s.related,3);
});
