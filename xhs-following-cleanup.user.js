// ==UserScript==
// @name         小红书关注清理 · 确认名单后取关
// @namespace    xiaohongshu-following-cleanup-readonly
// @version      3.6.4
// @description  默认只读采集和分层。仅在你勾选名单并输入确认文字后逐个取关。
// @match        https://www.rednote.com/*
// @match        https://www.xiaohongshu.com/*
// @noframes
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_getTab
// @grant        GM_saveTab
// @grant        unsafeWindow
// @run-at       document-start
// @license      MIT
// ==/UserScript==

// MIT License
//
// Copyright (c) 2026
// Copyright (c) 2026 Xiaohongshu Following Cleanup contributors
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

(function () {
  'use strict';
  // The local report tool uses exactly the same classifier without a browser.
  const DAY = 86400000, MAX = 5000;
  if (typeof window === 'undefined') {
    if (typeof module === 'object') module.exports = { classify };
    return;
  }
  if (window.top !== window || !['https://www.rednote.com','https://www.xiaohongshu.com'].includes(location.origin)) return;
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const UNFOLLOW_EXCLUDE = []; // 可选：沿用昵称保护。优先使用面板中的固定 ID 保护。
  const idOK = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
  const timeOK = t => Number.isSafeInteger(t) && t >= Date.UTC(2010, 0) && t <= Date.now();
  const profileId = () => location.pathname.match(/^\/user\/profile\/([a-f0-9]{24})\/?$/)?.[1];
  class CheckError extends Error {}
  const check = (ok, message) => { if (!ok) throw new CheckError(message); };
  const freshStore = owner => ({ owner, users:{}, queue:[], done:{}, protected:[], results:{}, batch:[], revision:0 });
  const key = owner => 'xhs321readonly.' + location.hostname + '.' + owner;
  let store = freshStore(null), raw = null, release, epoch = 0, running = false, capture, blocked = false;
  let previousList=false;
  let notice = '', tab, ready = false, scrolling = false;
  function flag(value) {
    if ([1,'1',true].includes(value)) return true;
    if ([0,'0',false].includes(value)) return false;
    return null;
  }
  function ownerId() {
    const root = page.__INITIAL_STATE__ || page.__INITIAL_DATA__ || page.__NEXT_DATA__;
    const me = root?.user?.userInfo || root?.user?.me || root?.me;
    const ids = [me?.userId, me?.user_id];
    for (const a of document.querySelectorAll('.side-bar a[href*="/user/profile/"],a[data-testid="my-profile"]')) {
      const url = new URL(a.href);
      if (url.origin === location.origin) ids.push(url.pathname.split('/').filter(Boolean).pop());
    }
    const found = [...new Set(ids.filter(Boolean))];
    check(found.length === 1 && idOK(found[0]), '无法核对登录账号，请在本人主页检查登录和页面结构');
    return found[0];
  }
  function read(owner) {
    const value = GM_getValue(key(owner), null);
    const s = value === null ? freshStore(owner) : JSON.parse(value);
    check(s.owner === owner && s.users && s.done && s.results && Array.isArray(s.protected) &&
      Array.isArray(s.queue) && Array.isArray(s.batch) && Number.isSafeInteger(s.revision), 'GM 数据损坏，请停止使用');
    store = s; raw = value;
  }
  // 同源互斥锁只在执行期间持有。换页时用本标签页一次性票据与 GM 中的当前项配对。
  async function acquire(owner,token) {
    check(navigator.locks && !release, '缺少 Web Locks 或任务正在运行');
    await new Promise((resolve,reject) => {
      navigator.locks.request('xhs32-writer', {ifAvailable:true}, async lock => {
        check(token===epoch && lock, '另一个标签页正在执行，请只用一个标签页');
        read(owner);
        const held = new Promise(done => { release = done; });
        resolve();
        await held;
      }).catch(reject);
    });
  }
  // A slider can appear over a normal profile without changing its title or URL.
  function visibleChallenge() {
    const selector='[class*="xhsCaptcha_captcha-modal"],[class*="xhsCaptcha_slider-stage"],img[alt*="验证码"]';
    return [...document.querySelectorAll(selector)].some(el =>
      el.getClientRects().length && getComputedStyle(el).visibility!=='hidden');
  }
  function safe() {
    check(!blocked && !visibleChallenge() && !/安全验证|访问频繁|登录验证|操作频繁|验证码/.test(document.title) &&
      ![...document.querySelectorAll('.captcha-container,.login-container,[data-testid="captcha"],[role="dialog"]')]
        .some(el => el.getClientRects().length && /安全验证|登录|访问频繁|验证码|captcha|sign in/i.test(el.textContent)),
      '遇到验证、登录或限流，请停止并人工核对');
  }
  function guard(token, readOnly=false) {
    check(running && release && token === epoch, '已停止');
    if (!readOnly) {
      safe();
      check(document.querySelectorAll('#xhs-status').length<=1,'检测到多个脚本，请仅启用一个版本并刷新');
    }
    check(ownerId() === store.owner && GM_getValue(key(store.owner), null) === raw, '账号或存储发生变化，已停止');
  }
  function save() {
    const before=raw;
    let next;
    try {
      guard(epoch);
      next = JSON.stringify({...store,revision:store.revision+1});
      GM_setValue(key(store.owner), next);
      check(GM_getValue(key(store.owner), null) === next, '写入结果不符');
    } catch (e) {
      // Discard speculative counts, removals and pending-state changes.
      store = before===null ? freshStore(store.owner) : JSON.parse(before);
      blocked = true;
      if (e instanceof CheckError) throw e;
      throw new Error('GM 存储失败，已停止。显示上次确认的记录，请刷新并核实最后一项');
    }
    raw = next; store.revision++;
    updatePanel();
  }
  function stop(reason) {
    abandonPicker?.();
    epoch++; running = false; scrolling = false; capture = null;
    release?.(); release = null;
    updatePanel(reason);
  }
  function getTab() {
    return new Promise((resolve,reject) => {
      const timer = setTimeout(()=>reject(new Error('读取标签页超时')),4000);
      GM_getTab(t => { clearTimeout(timer); resolve(t || {}); });
    });
  }
  async function saveTab(ticket) {
    tab.xhs321readonly = ticket;
    // Some managers acknowledge writes without invoking a callback.
    // Verify the one-shot handoff using the same per-tab read API as boot.
    GM_saveTab(tab,()=>{});
    for (let attempt=0;attempt<8;attempt++) {
      const saved=(await getTab()).xhs321readonly;
      if (ticket==null ? saved==null : saved?.hop===ticket.hop && saved.id===ticket.id &&
          saved.owner===ticket.owner && saved.host===ticket.host) return;
      await sleep(100);
    }
    throw new CheckError('标签页任务未能读回，暂停跳转');
  }
  function pause(message=store.pending?'已暂停，请人工核查未确认项':'已暂停。① 重新采集，② 可继续，③ 须重新选人确认。') {
    if (!running) {
      if (!ready) { epoch++; updatePanel('已暂停，等待页面就绪'); }
      return;
    }
    // 即使写入失败也先令所有等待中的操作失效。
    epoch++;
    try {
      if (release && store.run) { delete store.run; save(); }
    } catch { message='保存失败，已停止。请人工核对最后一项'; }
    stop(message);
  }
  async function execute(fn, ticket) {
    if (running || !ready) return;
    running = true;
    const token = ++epoch;
    try {
      const owner = ownerId();
      if (ticket) check(ticket.owner === owner && ticket.host === location.hostname,'账号或站点已变化');
      await acquire(owner,token);
      if (token !== epoch) return;
      if (fn===inspectCurrent) {
        guard(token);
        check(!store.run && !store.pending,'请先结束已有任务');
        inspectCurrent(); stop(notice); return;
      }
      const exporting = fn === exportJson || fn === exportCsv;
      guard(token, exporting);
      if (exporting) { fn(); stop(notice); return; }
      if (ticket && store.run?.hop!==ticket.hop) throw new Error('已取消或失效的跳转');
      if (!ticket && store.run) {
        check(store.run.until < Date.now() || fn === clearAll || fn === resolvePending ||
          confirm('存在未结束的跨页任务。确定终止原任务？'), '已取消');
        delete store.run; save();
      }
      if (store.pending && !ticket) check(fn===resolvePending,
        '有未核实的操作，请先人工核查');
      await fn(token,ticket);
      if (token === epoch && !store.run) stop(notice);
    } catch (e) {
      if (token !== epoch) return;
      if (ticket && release && store.run?.hop===ticket.hop && store.run.current===ticket.id) {
        try {
          delete store.run;
          save();
        } catch { /* 保留原始错误，禁止重试 */ }
      }
      stop('已停止：'+e.message);
    }
  }
  window.addEventListener('pagehide', () => stop('页面已离开，需重新确认'));
  // ---------- 数据提取：仅在①接收关注列表，在②读取当前作者的内嵌笔记 ----------
  function pick(obj, keys) {
    for (const k of keys) if (obj && obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
    return undefined;
  }

  function recordUser(u) {
    if (!u || typeof u !== 'object') return;
    const id = pick(u, ['user_id', 'userId', 'id', 'userid']);
    const nickname = pick(u, ['nickname', 'nick_name', 'name', 'user_name']);
    check(idOK(id) && id!==store.owner,'关注 ID 无效');
    const status=u.follow_status ?? u.followStatus;
    // Do not infer a mutual relationship from the numeric code. Only a
    // reconciled owner list can corroborate these non-boolean variants.
    const numeric=[2,'2',3,'3'].includes(status);
    check(numeric || flag(status)===true,'未识别关注状态');
    check([u.userId,u.user_id].every(value=>value==null || value===id) &&
      [u.follow_status,u.followStatus].every(value=>value==null || (numeric ? String(value)===String(status) : flag(value)===true)),'账号或关注状态冲突');
    check(typeof nickname === 'string' && nickname.trim() && nickname.length <= 100 &&
      !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(nickname), '昵称格式异常');
    const rec = { user_id:id, nickname:nickname.trim(), in_following:true };
    rec.starred = flag(u.pin_status ?? u.pinStatus ?? u.starred ?? u.is_star);
    if ([u.pin_status,u.pinStatus,u.starred,u.is_star].some(v=>flag(v)===true)) rec.starred=true;
    const unread = pick(u, ['unread_count', 'unread_note_count', 'new_note_count', 'unread_notes']);
    if (Number.isSafeInteger(unread) && unread >= 0) rec.unread_count = unread;
    const bio = pick(u, ['desc', 'bio', 'description', 'introduction']);
    if (typeof bio === 'string' && !/篇笔记未看/.test(bio)) rec.bio = bio.slice(0, 200);
    rec.captured_at = new Date().toISOString();
    rec.relation_code=numeric ? Number(status) : 1;
    const prev = capture.users[id];
    check(!prev || (prev.nickname === rec.nickname && prev.starred === rec.starred && prev.relation_code===rec.relation_code),'关注名单在采集期间变化');
    capture.users[id] = rec;
  }

  function recordNote(n, rec) {
    if (!n || typeof n !== 'object') return;
    const keys=['publish_time','publishTime','time','created_at','create_time','createdAt','createTime'];
    const authors=[n.user,n.author,n.user_info,n.userInfo].filter(Boolean);
    const ids=authors.flatMap(a=>[a.user_id,a.userId,a.id]).filter(v=>v!=null);
    if (!ids.includes(rec.user_id)) return;
    if (ids.some(v=>v!==rec.user_id)) {rec.incomplete=true;return;}
    const pins=authors.flatMap(a=>[a.pin_status,a.pinStatus,a.starred,a.is_star]).filter(v=>v!=null);
    if (pins.some(v=>flag(v)===true)) rec.starred=true;
    if (pins.some(v=>flag(v)===null)) rec.incomplete=true;
    const dates=keys.map(k=>n[k]).filter(v=>v!=null && v!=='').map(v=>{
      const num=Number(v);
      return num>0 && num<1e12 ? num*1000 : num;
    });
    const ts=dates[0];
    if (dates.some(v=>v!==ts)) rec.incomplete=true;
    const nid = pick(n, ['note_id', 'noteId', 'id']);
    if ([n.note_id,n.noteId].some(v=>v!=null && v!==nid)) {rec.incomplete=true;return;}
    if (!timeOK(ts) || typeof nid !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(nid)) {
      rec.incomplete = true; return;
    }
    if (rec.unpinned instanceof Set) {
      const sticky=[n.sticky,n.interact_info?.sticky,n.interactInfo?.sticky].filter(v=>v!=null);
      // Some feeds omit sticky on ordinary notes. Never ignore a positive
      // marker or an unrecognized value in another copy of the same item.
      if (sticky.some(v=>flag(v)!==false)) rec.pinned.add(nid);
      if (!rec.pinned.has(nid)) rec.unpinned.add(nid);
      else rec.unpinned.delete(nid);
    }
    if (rec._note_ids[nid] && rec._note_ids[nid]!==ts) rec.incomplete=true;
    if (!rec.latest_note_time || ts > rec.latest_note_time) {
      rec.latest_note_time = ts;
      rec.latest_note_date = new Date(ts).toISOString().slice(0, 10);
      const title = pick(n, ['display_title', 'title']);
      rec.latest_note_title = typeof title === 'string' ? title.slice(0, 100) : '';
    }
    rec._note_ids[nid] = Math.max(rec._note_ids[nid] || 0, ts);
  }

  function walk(obj, depth, rec) {
    if (!obj || typeof obj !== 'object' || depth > 8) return;
    if (Array.isArray(obj)) { obj.forEach(x => walk(x, depth + 1, rec)); return; }
    if (!rec && (obj.user_id || obj.userId) && (obj.follow_status !== undefined || obj.followStatus !== undefined)) recordUser(obj);
    if (rec && (obj.note_id || obj.noteId)) {
      const card=obj.noteCard ?? obj.note_card;
      if (card && typeof card==='object') {
        const nid=obj.noteId ?? obj.note_id;
        if ([card.note_id,card.noteId].some(v=>v!=null && v!==nid)) rec.incomplete=true;
        else recordNote({...obj,...card,noteId:nid},rec);
      } else if (obj.user || obj.author || obj.user_info || obj.userInfo) recordNote(obj, rec);
    }
    // In the profile feed accept direct entries (including nested arrays) only.
    // A nested recommendation must never qualify as a post in this feed.
    if (rec?.directFeed) return;
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (v && typeof v === 'object') walk(v, depth + 1, rec);
    }
  }

  // Keep Muse's page-owned fetch/XHR flow. Only inspect following-list candidates
  // during an explicit run. Never include a URL, query, body or nickname in errors.
  const normalizeName = s => s.normalize('NFC').replace(/\s+/g,' ').trim();
  // Read the site's own exact count without activating any management controls.
  function nativeTotal(loading=false) {
    const panels=[...document.querySelectorAll('.reds-modal .xhs-batch-panel')].filter(el=>el.getClientRects().length);
    if (!panels.length) return 0;
    check(panels.length===1,'管理面板不唯一');
    const root=panels[0];
    const all=[...root.querySelectorAll('button.xhs-filter-tab')].map(el=>el.textContent.trim().match(/^全部\s*([1-9][0-9]{0,3})$/)).filter(Boolean);
    if (loading && !all.length && !root.querySelector('.xhs-relation-checkbox.checked,[aria-checked="true"],input:checked') &&
        !root.querySelector('button.xhs-batch-unfollow-btn:enabled')) return 0;
    check(all.length===1 && Number(all[0][1])<=MAX &&
      root.querySelector('button.xhs-batch-unfollow-btn')?.disabled===true &&
      !root.querySelector('.xhs-relation-checkbox.checked,[aria-checked="true"],input:checked'),
      '请选择未勾选的管理视图并检查总数');
    return Number(all[0][1]);
  }
  // Two native list views. Never click a management button, checkbox or an account.
  function visibleList() {
    const visible=b=>b.getClientRects().length && b.clientHeight>0;
    const regular=[...document.querySelectorAll('.reds-modal .xhs-following-list .xhs-following-scroll')]
      .filter(b=>visible(b) &&
        b.closest('.reds-modal').querySelector('.xhs-panel-tab.active .xhs-tab-label')?.textContent.trim()==='关注');
    const managed=[...document.querySelectorAll('.reds-modal .xhs-batch-panel .xhs-batch-scroll')].filter(visible);
    check(regular.length+managed.length<=1,'有多个关注弹窗，请关闭后重试');
    const box=regular[0] || managed[0];
    if (!box) return null;
    const batch=!!managed.length;
    let total=0;
    if (batch) {
      const root=box.closest('.xhs-batch-panel');
      const active=root.querySelector('.xhs-filter-tab.active');
      const m=active?.textContent.trim().match(/^全部\s*([1-9][0-9]{0,3})$/);
      if (!m) return null;
      total=Number(m[1]);
      check(total<=MAX && root.querySelector('button.xhs-batch-unfollow-btn')?.disabled===true &&
        !root.querySelector('.xhs-relation-checkbox.checked,[aria-checked="true"],input:checked'),
        '管理视图有勾选或控件变化，请退出。未执行任何操作');
    }
    const rows=[];
    for (const r of box.querySelectorAll(':scope > .xhs-relation-item')) {
      const name=r.querySelector('.xhs-relation-name')?.textContent.trim();
      if (!name) continue;
      check(batch===r.classList.contains('batch-mode'),'列表视图变化');
      rows.push({name,avatar:capture?.verify?avatarKey(r.querySelector('img.xhs-relation-avatar-img')):'',state:batch?'全部':r.querySelector('.xhs-relation-action')?.textContent.trim(),
        star:!!r.querySelector('.xhs-relation-star')});
    }
    return {box,rows,batch,total};
  }

  // Count-only fallback. No name or inferred ID enters GM, the queue or an export.
  function countView(s,rows) {
    const verified=rows.every(r=>s.batch ? r.state==='全部' : /^(已关注|互相关注)$/.test(r.state));
    check(verified && rows.length===s.total && s.total>0,'网页行数或关注状态不符');
    const star=rows.filter(r=>r.star).length;
    stop('仅网页清点完成，未取得 ID。共 '+rows.length+' 行，星标 '+star+
      '。未覆盖旧名单。可从头像打开主页，点“本页日期抽查”。'+stats(s));
  }

  // Direct read-only probe on a profile the user has already opened. No queue
  // update, database write, profile visit or relationship action.
  function inspectCurrent() {
    const id=profileId();
    check(idOK(id) && id!==store.owner,'从关注列表头像打开一位作者的主页再抽查');
    const headers=[...document.querySelectorAll('.user-info')].filter(h=>h.getClientRects().length);
    check(headers.length===1 && headers[0].querySelector('.user-name')?.textContent.trim(),'主页头部不明确');
    const controls=[...headers[0].querySelectorAll('button')].filter(b=>
      b.getClientRects().length && /^(关注|已关注|互相关注)$/.test(b.textContent.trim()));
    check(controls.length===1 && /^(已关注|互相关注)$/.test(controls[0].textContent.trim()),'无法确认已关注，停止抽查');
    const info=scanInitialState(id);
    check(profileId()===id && ownerId()===store.owner,'主页发生变化');
    const date=info.latest_note_time?new Date(info.latest_note_time).toISOString():'无日期';
    const source=info.source==='ssr'?'内嵌数据匹配':info.source==='card'?'可见笔记 ID 匹配，发布时间未核实':'未核实';
    let evidence='未在名单中';
    if (store.users[id]) {
      try {
        const rel=relationship(id);
        evidence=rel.following && !info.starred && !info.incomplete && info.source==='ssr' &&
          info.latest_note_time===store.users[id].latest_note_time ?
          (rel.linked?'本人列表、头像、作者链接、关系、星标和日期一致':'作者、关注、星标和已存日期核对一致') : '请人工核对日期或星标';
      } catch(e) {
        if (!(e instanceof CheckError)) throw e;
        evidence='操作会停止 · '+e.message;
      }
    }
    updatePanel('本页日期抽查 · '+date+' · '+source+' · '+Object.keys(info._note_ids).length+
      ' 篇'+(info.incomplete?'，可能不完整':'')+'。'+info.diagnostic+'。'+evidence+'。未写入名单');
  }

  // Never create an ID from a display name. Require an unambiguous list of
  // records, even when the site adds a nesting level or renames the container.
  function listRows(data) {
    const matches=[];
    function scan(v, depth) {
      if (!v || typeof v!=='object' || depth>6) return;
      if (Array.isArray(v)) {
        if (!v.length || v.length>MAX) return;
        const rows=v.map(item=>item?.user_id || item?.userId ? item :
          (item?.user_info ?? item?.userInfo ?? item?.user ?? item));
        if (rows.every((u,i)=>u && (u.user_id || u.userId) &&
          (u.follow_status!=null || u.followStatus!=null || v[i].follow_status!=null || v[i].followStatus!=null))) {
          matches.push(rows.map((u,i)=>{
            if (u===v[i]) return u;
            const outer=v[i];
            for (const k of ['userId','user_id','pin_status','pinStatus','follow_status','followStatus'])
              check(outer[k]==null || u[k]==null || outer[k]===u[k],'嵌套字段冲突');
            return {...outer,...u};
          }));
        }
        return;
      }
      for (const child of Object.values(v)) scan(child,depth+1);
    }
    scan(data,0);
    check(matches.length===1,'未识别到唯一的关注记录数组');
    return matches[0];
  }
  function handleJson(data,url,session) {
    if (!session || session!==capture) return;
    guard(session.token);
    if (session.verify) check(profileRoute(url)==='self' && ownPage(url,session) &&
      Array.isArray(data?.data?.user_list) && Number(data.data.total)>0 &&
      data.data.user_list.every(u=>idOK(u?.user_id) && typeof u.nickname==='string' &&
        typeof u.follow_status==='number' && typeof u.pin_status==='number'),
      '复核仅接受本人普通关注列表的明确身份和关系字段');
    const d=data?.data ?? data?.result ?? (Array.isArray(data) ? data : undefined);
    check(d && data.success!==false && (data.code==null || data.code===0),'列表返回错误');
    const owners=['user_id','userId','target_user_id','targetUserId','owner_id','ownerId']
      .flatMap(k=>[...url.searchParams.getAll(k),...(Array.isArray(d)?[]:[d[k]])]).filter(v=>v!=null);
    check(owners.every(v=>v===store.owner) && profileId()===store.owner,'列表不属于当前账号');
    for (const total of [d.total,d.total_count,d.totalCount].filter(t=>t!=null)) {
      check(/^[1-9]\d*$/.test(String(total)) && Number(total)<=MAX,'站点总数格式不明');
      check(!session.total || Number(total)===session.total,'站点总数与已知人数不符');
      session.total=Number(total);
    }
    const live=profileRoute(url);
    if (live) {
      const cursor=url.searchParams.get('cursor');
      // The management panel can prefetch all before tab activation, then
      // request the first page once more. Never deduplicate by cursor alone.
      if (live==='batch_list' && !cursor && Array.isArray(d.user_list) &&
          d.total!=null && d.has_more!=null && typeof d.cursor==='string') {
        const first=listRows(d);
        check(first.length===d.user_list.length && first.every((u,i)=>
          u===d.user_list[i] && idOK(u.user_id) && typeof u.nickname==='string' &&
          typeof u.follow_status==='number' && typeof u.pin_status==='number'),
          '管理页首批字段不完整');
        const signature=JSON.stringify([d.total,d.has_more,d.hasMore,d.cursor,
          first.map(u=>[u.user_id,u.userId,u.nickname,u.follow_status,u.followStatus,
            u.pin_status,u.pinStatus,u.starred,u.is_star])]);
        if (session.pages===1) {
          check(!session.repeatedFirst && session.path===url.origin+url.pathname &&
            session.firstBatch===signature,'管理页首批数据变化或重复多次');
          session.repeatedFirst=true;
          return;
        }
        if (!session.pages) session.firstBatch=signature;
      }
      check((session.pages===0)===(cursor===''),'缺少首批 ID 或分页重新开始，请刷新后从①开始');
      session.cursors ??= new Set();
      // A full list can be followed by a terminal response with no rows.
      // It can end pagination but cannot add IDs or bypass finishCollection.
      if ((Array.isArray(d.user_list) && !d.user_list.length) ||
          (d.user_list===null && session.exactPage)) {
        check(!session.terminal && session.path===url.origin+url.pathname &&
          session.pages>0 && session.received && session.nextCursor && cursor===session.nextCursor &&
          !session.cursors.has(cursor) && session.total>0 && Number(d.total)===session.total &&
          Object.keys(session.users).length===session.total && flag(d.has_more)===false &&
          (d.hasMore==null || flag(d.hasMore)===false) &&
          Object.entries(d).every(([k,v])=>k==='user_list' || v===null || typeof v!=='object'),
          '末页为空但证据不足，原数据保留');
        session.terminal=true;
        session.more=false;
        session.cursors.add(cursor);
        session.schema=live+' 已核对空末页';
        return;
      }
      check(!session.cursors.has(cursor) && session.more!==false,'游标重复或末页后仍有分页');
      if (session.nextCursor) check(cursor===session.nextCursor,'分页游标不连续');
      session.cursors.add(cursor);
      session.nextCursor=typeof d.cursor==='string'?d.cursor:'';
      // Display only fixed schema names, never values, IDs or query strings.
      const keys=['users','user_list','items','list','followings','follows','has_more','hasMore','cursor','total','total_count'];
      session.schema=live+' '+keys.filter(k=>Object.hasOwn(d,k)).join('/')+
        ' · 数组 '+(Array.isArray(d.user_list)?d.user_list.length:d.user_list===null?'null':'其他')+
        ' · 更多 '+String(flag(d.has_more));
      const arr=Object.values(d).find(v=>Array.isArray(v) && v.length && typeof v[0]==='object');
      if (arr?.[0]) {
        const known=['user_id','userId','user_info','userInfo','user','nickname','nick_name','name',
          'follow_status','followStatus','pin_status','pinStatus','starred','is_star','unread_note_count'];
        session.shape=known.filter(k=>Object.hasOwn(arr[0],k)).map(k=>k+':'+typeof arr[0][k]).join(' ');
      }
    }
    let list;
    try { list=listRows(d); }
    catch(e) {
      if (session.shape) session.schema+=' '+session.shape;
      throw e;
    }
    if (live) {
      session.schema+=' '+['user_id','nickname','nick_name','follow_status','pin_status','userId','followStatus','pinStatus']
        .filter(k=>Object.hasOwn(list[0],k)).map(k=>k+':'+typeof list[0][k]).join(' ');
      check(list.every(u=>!session.users[u.user_id??u.userId]) &&
        new Set(list.map(u=>u.user_id??u.userId)).size===list.length,'分页 ID 重复，原数据保留');
    }
    if (session.compat) {
      check(list.every(u=>u.pin_status!=null || u.pinStatus!=null),'兼容路径缺少星标字段');
      check(session.total || d.has_more!=null || d.hasMore!=null,'兼容路径缺少完整性依据');
    }
    const path=url.origin+url.pathname;
    check(!session.path || session.path===path,'分页来源变化');
    session.path=path;
    const before=Object.keys(session.users).length;
    for (const u of list) recordUser(u);
    const count=Object.keys(session.users).length;
    check(count>before,'分页没有新增有效 ID');
    check(count<=(session.total || MAX),'采集人数超过预期');
    const flags=[d.has_more,d.hasMore].filter(v=>v!=null).map(flag);
    check(flags.every(f=>f!==null && f===flags[0]),'分页标记不一致');
    session.more=flags[0] ?? null;
    // An empty response cursor alone is insufficient proof of completeness.
    if (live && session.more===null && !session.total && d.cursor==='') {
      throw new CheckError('缺少可靠末页标志，请输入官方准确总数重新采集');
    }
    // Only the site's total on the current data page can finish early.
    // An input prompt or a rounded profile counter alone is not evidence.
    session.exactPage=!!live && session.total>0 && Number(d.total)===session.total &&
      Array.isArray(d.user_list) && d.user_list.length===list.length &&
      session.total===count && session.cursors.size===session.pages+1;
    session.received=true;
    session.pages++;
    updatePanel('采集 '+count+' / '+(session.total || '待核对')+'，等待网页显示');
  }

  // Keep the original response scope bounded by DNS labels. The match grants
  // for the two www pages and the separate list-path filter remain unchanged.
  function site(u) {
    if (u.protocol!=='https:' || u.port || u.username || u.password) return false;
    const host=u.hostname;
    return host.length<=253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*(?:xiaohongshu|rednote)\.com$/.test(host);
  }
  function oldHost(u) {
    return /^(www|edith|api)\.(xiaohongshu|rednote)\.com$/.test(u.hostname);
  }
  // Classify request starts separately from responses. Keep only counts, so
  // redirects or missing responses can be distinguished without logging URLs.
  function started(s,input) {
    if (!s || s!==capture) return;
    try {
      if (typeof input!=='string' || !input) return;
      const u=new URL(input,location.href);
      if (!site(u)) return;
      s.started=(s.started||0)+1;
      if (ownPage(u,s) && (listRoute(u) || compatibilityRoute(u))) s.listStarts=(s.listStarts||0)+1;
    } catch { /* never interfere with page requests */ }
  }
  // These two endpoints share a prefix with /extra, which is NOT a list.
  // The site also prefetches filtered tabs before the user selects 全部.
  function profileRoute(u) {
    if (u.origin!=='https://webapi.rednote.com' || location.hostname!=='www.rednote.com') return '';
    return u.pathname.match(/^\/api\/sns\/web\/v1\/user\/followings\/(self|batch_list)$/)?.[1] || '';
  }
  function ownPage(u, s) {
    const route=profileRoute(u);
    if (!route) return true;
    const q=u.searchParams;
    return (route==='batch_list')===!!s.wantBatch &&
      ['user_id','tab_type','source','order','cursor'].every(k=>q.getAll(k).length===1) &&
      q.get('user_id')===store.owner && q.get('tab_type')==='all' &&
      q.get('source')==='user_profile' && q.get('order')==='2';
  }
  function listRoute(u) {
    if (profileRoute(u)) return true;
    // Follow list families, including nested/versioned routes. Exclude follower,
    // recommendation, relationship mutations and arbitrary substring matches.
    const path=u.pathname.replace(/\/$/,'');
    return /^\/api\/(?:[a-z0-9_-]+\/)*(?:followings?|following[_-]?list|follows|follow[_-]?list|(?:followings?|follow)\/(?:list|page)|(?:relation|friend)\/(?:list|follow))$/i.test(path)
      && !/(?:^|\/)(?:fans|followers?|recommend\w*|suggest\w*|unfollow|delete|remove|cancel)(?:\/|$)/i.test(path);
  }
  // A narrowly scoped adaptation of Muse's schema recognition. Accept only
  // explicit list-like relationship paths, never arbitrary site JSON.
  function compatibilityRoute(u) {
    const path=u.pathname.toLowerCase();
    if (!/^\/(?:api|web|sns)\/[a-z0-9_\/-]{1,160}$/.test(path) ||
        /fans|follower|recommend|suggest|unfollow|delete|remove|cancel|add|update|create|modify|search|feed|check|status|message/.test(path)) return false;
    const parts=path.split('/').filter(Boolean);
    const last=parts.at(-1);
    return /^(?:get[_-]?)?(?:my[_-]?)?follow(?:ing|ings|ed|s)?[_-]?(?:users?|list|page|accounts?)(?:[_-]?v\d+)?$/.test(last) ||
      (parts.some(p=>/^(?:following|followings|follow|followed|follow_list|following_list)$/.test(p)) &&
        /^(?:users?|list|page|all|batch|items|v\d+)$/.test(last));
  }
  function stats(s) {
    return '站内发起 '+(s.started||0)+'，其中列表 '+(s.listStarts||0)+
      '。响应 fetch '+s.fetch+' / XHR '+s.xhr+'，站内 '+s.host+'，新增域 '+(s.extra||0)+
      '，列表路径 '+s.routes+'，其他关系路径 '+(s.related||0)+'，域外同类路径 '+(s.outside||0)+
      (s.compat?'，兼容识别':'')+'，解析 '+s.pages+' 页，页面 '+s.dom+' 行，ID '+Object.keys(s.users).length+(s.schema?' · '+s.schema:'');
  }
  function observe(input,status,s,getBody,kind,finalKnown) {
    const active=s && s===capture;
    if (active) s[kind]++;
    try {
      if (typeof input!=='string' || !input) return;
      const url=new URL(input,location.href);
      if (!site(url)) {
        if (active && listRoute(url)) s.outside=(s.outside||0)+1;
        return;
      }
      const strict=listRoute(url), compat=!strict && compatibilityRoute(url);
      const listed=strict || compat, original=oldHost(url);
      if (active) {
        s.host++;
        if (!original) s.extra=(s.extra||0)+1;
        if (!listed && /follow|relation|friend/i.test(url.pathname)) s.related=(s.related||0)+1;
      }
      if ([401,403,429].includes(status)) {
        blocked=true;
        if (running) stop('HTTP '+status+'，已停止。请人工核查，勿自动重试');
        return;
      }
      if (!active || !listed || !ownPage(url,s) || ((!original || compat) && !finalKnown)) return;
      if (compat) s.compat=true;
      guard(s.token);
      check(profileId()===store.owner,'已离开本人主页');
      s.routes++;
      check(status===200,'关注接口请求失败');
      s.pending++;
      const body=getBody();
      s.chain=s.chain.then(async()=>{
        const result=await body;
        if (s!==capture) return;
        check(result.ok,'关注响应读取失败');
        let data=result.value;
        if (typeof data==='string') {
          check(data.length<=5*1024*1024,'列表返回过大');
          try { data=JSON.parse(data); } catch { throw new CheckError('列表返回非 JSON'); }
        }
        handleJson(data,url,s);
      }).catch(e=>{
        if (s===capture) stop('已停止：'+reason(e)+'。'+stats(s)+'。原数据保留');
      }).finally(()=>{s.pending--;});
    } catch(e) {
      if (active && s===capture) stop('已停止：'+reason(e)+'。'+stats(s)+'。原数据保留');
    }
  }
  // Only errors generated by our own checks are suitable for display.
  function reason(e) { return e instanceof CheckError ? e.message : '响应格式或读取异常'; }
  function result(value) {
    return Promise.resolve(value).then(value=>({ok:true,value}),()=>({ok:false}));
  }
  // Chrome may expose distinct page and userscript globals. Install once per
  // actual entry point. Retain Muse's window variant if it is independent.
  const hooks=new Set(), xhrUrls=new WeakMap();
  function attach(target) {
    const origFetch=target.fetch;
    if (typeof origFetch==='function' && !hooks.has(origFetch)) {
      const wrapped=function(...args) {
        const session=capture;
        let initial;
        if (session) {
          try {
            const arg=args[0];
            initial=typeof arg==='string' ? arg : arg?.url || arg?.href;
            started(session,initial);
          } catch { /* diagnostic counts are best effort */ }
        }
        return origFetch.apply(this,args).then(resp=>{
          observe(resp.url || initial,resp.status,session,()=>result(resp.clone().text()),'fetch',!!resp.url);
          return resp;
        });
      };
      try { target.fetch=wrapped; hooks.add(wrapped); } catch { /* XHR may still work */ }
    }
    const proto=target.XMLHttpRequest?.prototype;
    if (!proto || hooks.has(proto.send)) return;
    const origOpen=proto.open, origSend=proto.send;
    const opened=function(...args) {
      xhrUrls.delete(this);
      const returned=origOpen.apply(this,args);
      if (capture && typeof args[1]==='string') xhrUrls.set(this,args[1]);
      return returned;
    };
    const sent=function(...args) {
      const s=capture, initial=xhrUrls.get(this);
      started(s,initial);
      xhrUrls.delete(this);
      const loaded=()=>{
        observe(this.responseURL || initial,this.status,s,()=>result(
          this.responseType==='json'?this.response:this.responseText),'xhr',!!this.responseURL);
      };
      this.addEventListener('load',loaded,{once:true});
      this.addEventListener('loadend',()=>this.removeEventListener('load',loaded),{once:true});
      return origSend.apply(this,args);
    };
    try { proto.open=opened; proto.send=sent; hooks.add(sent); }
    catch { if (proto.open===opened) proto.open=origOpen; }
  }
  attach(page);
  if (page!==window) attach(window);

  function exactSnapshot(s,rows) {
    return s.exactPage && s.received && !s.pending && s.listStarts===s.routes &&
      s.total===rows.length && s.total===Object.keys(s.users).length;
  }
  function finishCollection(s,rows) {
    guard(s.token);
    const records=Object.values(s.users);
    check(s===capture && profileId()===store.owner && s.received && !s.pending &&
      (s.more!==true || exactSnapshot(s,rows)) && (s.total ? s.total===records.length : s.more===false) &&
      s.listStarts===s.routes && rows.length===records.length && records.length>0,'列表不完整，原数据保留');
    // Identity comes only from the authenticated list, never a display name.
    // Do not split punctuation: genuine nicknames can contain " - " too.
    const exact=exactSnapshot(s,rows);
    const verifiedRoute=exact && s.path==='https://webapi.rednote.com/api/sns/web/v1/user/followings/'+
      (s.batch?'batch_list':'self');
    const apiNames=records.map(u=>normalizeName(u.nickname));
    const webNames=rows.map(r=>normalizeName(r.name));
    const apiSet=new Set(apiNames), webSet=new Set(webNames);
    const aligned=i=>apiNames[i]===webNames[i];
    for (const [i,u] of records.entries()) {
      const r=rows[i];
      check(s.batch ? r.state==='全部' : /^(已关注|互相关注)$/.test(r.state),
        '网页和接口顺序或关系不一致，第 '+(i+1)+' 行');
      if (!aligned(i)) {
        // A single differing display between matching neighbors may be a
        // remark. Do not assume which name is correct or permit a swap.
        check(exact && i>0 && i+1<records.length && aligned(i-1) && aligned(i+1) &&
          !apiSet.has(webNames[i]) && !webSet.has(apiNames[i]),
          '网页和接口顺序或关系不一致，第 '+(i+1)+' 行');
        u.review_reason='display_name';
      }
      if (u.relation_code!==1 && !verifiedRoute) {
        check(s.batch || r.state==='互相关注','未知关注状态与网页不一致');
        u.review_reason=u.review_reason?'display_name_and_status':'status';
      }
      // Star evidence is independent of the relationship subtype.
      u.relation_label=s.batch?'all':r.state==='互相关注'?'mutual':'following';
      if (r.star) u.starred=true;
    }
    const prior=store;
    store={...freshStore(store.owner), protected:store.protected,users:s.users,
      revision:store.revision,collected:Date.now(),countConfirmed:s.more===true,
      pagination:s.more===true?'matched_total_more':s.more===false?'end':'matched_total'};
    try { save(); } catch(e) { store=prior; throw e; }
    const stars=records.filter(r=>r.starred).length;
    previousList=false;
    stop('采集完成。'+(store.countConfirmed?'已按核对总数停止，接口仍标有更多。':'')+stats(s)+'，星标保护 '+stars+'。请先抽查。');
  }
  // Compare a fresh prefix of the owner's ordinary following list, without
  // replacing the date queue or extending the original collection lifetime.
  const PROOF_TTL=10*60*1000;
  function avatarKey(img) {
    if (!img?.src) return '';
    const u=new URL(img.src,location.href), path=u.pathname.split('!')[0];
    return u.protocol==='https:' && /(^|[.])rednotecdn[.]com$/.test(u.hostname) &&
      /^[/][a-zA-Z0-9_./-]{16,240}$/.test(path) && !/default|placeholder/i.test(path) ? path : '';
  }
  function currentProof(id) {
    const v=store.identity, row=v?.rows?.[id];
    return row && v.owner===store.owner && v.collected===store.collected &&
      timeOK(v.at) && Date.now()-v.at<PROOF_TTL && row.id===id &&
      row.name===store.users[id]?.nickname && row.following===true && row.starred===false ? row : null;
  }
  function finishIdentity(s,rows,targets) {
    const prior=Object.values(store.users), list=Object.values(s.users);
    // The owner feed can reorder between visits. Compare API and DOM in
    // this capture, then join the old candidate by immutable ID only.
    check(s===capture && !s.batch && !s.compat && s.total>=list.length &&
      s.path==='https://webapi.rednote.com/api/sns/web/v1/user/followings/self' &&
      s.received && !s.pending && s.listStarts===s.routes && rows.length===list.length &&
      s.cursors?.size===s.pages && s.pages>0,'本次列表来源、分页或网页人数不一致');
    const changed=s.total!==prior.length || list.some((r,i)=>r.user_id!==prior[i]?.user_id);
    const proof={owner:store.owner,collected:store.collected,at:s.began,rows:{},changed,total:s.total};
    check(Date.now()-s.began<PROOF_TTL,'复核超时，请重新核对');
    for (const id of targets) {
      const idx=list.findIndex(r=>r.user_id===id), r=list[idx], ui=rows[idx];
      check(r && eligible(id) && r.nickname===store.users[id].nickname &&
        normalizeName(ui.name)===normalizeName(r.nickname) && ui.avatar &&
        rows.filter(x=>normalizeName(x.name)===normalizeName(ui.name)).length===1 &&
        list.filter(x=>normalizeName(x.nickname)===normalizeName(r.nickname)).length===1 &&
        prior.filter(x=>normalizeName(x.nickname)===normalizeName(r.nickname)).length===1 &&
        rows.filter(x=>x.avatar===ui.avatar).length===1,'复核身份不唯一、头像缺失或昵称变化');
      check(r.starred===false && !ui.star && /^(已关注|互相关注)$/.test(ui.state) &&
        r.relation_code===store.users[id].relation_code &&
        (!['mutual','following'].includes(store.users[id].relation_label) ||
          store.users[id].relation_label===(ui.state==='互相关注'?'mutual':'following')),
        '星标或关系变化，请暂停并核查');
      proof.rows[id]={id,name:r.nickname,avatar:ui.avatar,following:true,starred:false};
    }
    proof.required=targets; store.identity=proof;
    save();
    stop('候选身份复核完成 '+targets.length+' 人。请关闭列表，10 分钟内核对③。未替换名单或进度。');
  }
  function verifyList(token) { return autoScrollFollowing(token,null,true); }
  async function autoScrollFollowing(token,ticket,verify=false) {
    check(profileId()===store.owner,'请打开自己的主页');
    const exact=nativeTotal();
    const open=visibleList();
    // When launched from the ordinary list, arm BEFORE entering management.
    const arm=!!open && !open.batch;
    check(arm || !open,exact?'请在未勾选的其他筛选页点①，再选全部':'请先关闭关注弹窗，刷新后从①开始');
    const targets=verify?Object.keys(store.users).filter(eligible):[];
    if (verify) {
      check(!open && !exact && location.hostname==='www.rednote.com','在 RedNote 本人页关闭关注弹窗再复核');
      check(targets.length,'没有合格候选');
      store.identity={rows:{},required:targets}; save();
    }
    const input=verify?'':prompt(arm?'点确定后进入批量管理，再切到顶部「全部」。不勾选任何人，核对完整后替换名单。':exact?'已读取全部 '+exact+' 人，点确定后选择“全部”。请勿勾选。完整验证后替换已保存的名单。':'确认后打开本人关注列表。留空自动核对，或填写准确人数。缺少 ID 时仅清点网页，不覆盖已有名单。ID 齐全并核对通过后替换已保存的名单和进度。',exact?String(exact):'');
    if (input===null) return;
    const value=input.trim();
    check(!value || (/^[1-9]\d*$/.test(value) && Number(value)<=MAX),'请输入准确人数 1–5000 或留空');
    check(!exact || !value || exact===Number(value),'输入与全部人数不符');
    if (!verify) previousList=true;
    const s=capture={verify,began:Date.now(),wantBatch:arm || !!exact,total:exact || Number(value),users:{},token,fetch:0,xhr:0,host:0,routes:0,pages:0,
      pending:0,dom:0,chain:Promise.resolve()};
    updatePanel(verify?'请打开本人普通关注列表，等待第一页。仅复核候选，不替换进度。':arm?'现在打开批量管理，只切换顶部「全部」，等待第一页…':exact?'现在选择全部，等待第一页…':'现在打开关注列表，等待第一页…');
    let box,stalled=0,previous='',atEnd=0,previousAtEnd='',probe=false;
    scrolling=true;
    for (let step=0; step<1200; step++) {
      await sleep(box?900+Math.random()*600:500);
      guard(token);
      check(profileId()===store.owner && s===capture,'已离开本人主页');
      if (arm && !box) {
        const total=nativeTotal(true);
        if (!total) {
          check(step<119,'未进入管理页，请从普通列表重新开始');
          continue;
        }
        check(!s.total || total===s.total,'全部人数与预期不符');
        s.total=total;
      }
      if (exact) check(nativeTotal()===exact,'管理面板关闭或总数变化');
      const view=visibleList();
      if (!view) {
        check(!box,'关注弹窗已关闭，采集停止');
        check(step<119,'未看到本人关注弹窗。'+stats(s));
        continue;
      }
      check(!box || view.box===box,'关注弹窗已切换');
      if (!box) {
        check(s.wantBatch===view.batch,'切换了列表类型，已停止');
        s.batch=view.batch;
        if (s.batch && view.total) {
          check(!s.total || s.total===view.total,'全部人数与预期不符');
          s.total=view.total;
        }
      }
      check(s.batch===view.batch && (!s.batch || view.total===s.total),'列表类型或总数变化');
      box=view.box;
      const rows=view.rows, count=Object.keys(s.users).length;
      s.dom=rows.length;
      check(s.dom<=MAX && (!s.total || s.dom<=s.total),'网页人数超过预期');
      const mark=[s.dom,count,box.scrollTop,box.scrollHeight].join('/');
      stalled=mark===previous ? stalled+1 : 0;
      previous=mark;
      updatePanel('采集中。'+stats(s));
      const bottom=box.scrollTop+box.clientHeight>=box.scrollHeight-10;
      // A visible list can precede the first matching response. Give the page
      // one normal pagination opportunity. Never accept a missing first page.
      if (!s.received && s.dom && !s.pending && !probe && stalled>=2 && !bottom) {
        probe=true;
        box.scrollTop=box.scrollHeight;
        box.dispatchEvent(new Event('scroll',{bubbles:true}));
        continue;
      }
      if (!s.received && !s.pending && s.dom && !s.routes && s.total) {
        // Count only when the expected size is known. Never synthesize an ID.
        if (s.dom===s.total && bottom && stalled>=3) { countView(s,rows);return; }
        if (probe && !bottom && stalled>=1) {
          box.scrollTop+=Math.max(300,box.clientHeight*0.8);
          box.dispatchEvent(new Event('scroll',{bubbles:true}));
        }
      }
      check(stalled<12,'分页没有进展。'+stats(s)+'。请用本页日期抽查或网页清点');
      if (!s.received || s.pending || !s.dom || s.listStarts!==s.routes) continue;
      check(!(probe && s.dom>count && stalled>=3),'缺少首批 ID，请刷新。'+stats(s));
      if (s.more===false && ((s.total && s.total!==count) || s.dom!==count) && stalled>=3)
        throw new CheckError('已到末页但总数不符。'+stats(s));
      if (s.dom!==count) continue;
      if (verify) {
        if (targets.every(id=>s.users[id])) {
          if (mark!==previousAtEnd) atEnd=0;
          previousAtEnd=mark;
          if (++atEnd>=2) {finishIdentity(s,rows,targets);return;}
          continue;
        }
        check(s.more!==false && count<s.total,'候选不在当前列表，请重新核对');
        box.scrollTop=box.scrollHeight;
        box.dispatchEvent(new Event('scroll',{bubbles:true}));
        continue;
      }
      // A last batch can be visible before the viewport reaches the bottom.
      // Stop driving the list when we have all IDs. Recheck the DOM after
      // two quiet intervals. Never mask an outstanding list response.
      if (s.exactPage && s.total===count && s.dom===count) {
        if (!exactSnapshot(s,rows)) {atEnd=0;continue;}
        if (mark!==previousAtEnd) atEnd=0;
        previousAtEnd=mark;
        if (++atEnd>=3) {finishCollection(s,rows);return;}
        continue;
      }
      if (bottom) {
        if (mark!==previousAtEnd) atEnd=0;
        previousAtEnd=mark;
        if (++atEnd>=3 && (s.more===false || (s.more===null && s.total===count))) {
          finishCollection(s,rows);return;
        }
      } else {
        atEnd=0;
        box.scrollTop+=Math.max(300,box.clientHeight*0.8);
        box.dispatchEvent(new Event('scroll',{bubbles:true}));
      }
    }
    throw new CheckError('采集超时。'+stats(s));
  }


  // ---------- 依次打开博主主页补数据（可断点续跑） ----------
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  function visitProfiles(token) {
    check(timeOK(store.collected) && Date.now()-store.collected < DAY,'请先采集新的本人关注列表');
    // Rebuild in collection order from completed checks, never from an action queue.
    const pool = Object.values(store.users);
    const unchecked = u => u.in_following===true && !store.done[u.user_id];
    let ids = pool.filter(unchecked).map(u => u.user_id);
    const retry=pool.filter(u=>u.in_following===true && store.done[u.user_id] &&
      u.source==='unverified' && !store.results[u.user_id]).map(u=>u.user_id);
    if (!ids.length && !retry.length) { updatePanel('没有待补数据的账号'); return; }
    const input=prompt('② 只读核验，剩余 '+ids.length+' 人。首次建议抽查 3 人。\n'+
      (retry.length?'输入「复查 2」可重查已查但未核实的前 2 人，最多 '+retry.length+' 人。\n':'')+
      '输入人数或「全部」按顺序核验。\n输入「找候选」遇首位候选就停，也可输入「找候选 30」最多再查 30 人。\n可指定起点，如「从 21 找候选 30」。序号从 1 开始，按原采集名单计算。',ids.length?String(Math.min(3,ids.length)):'复查 1')?.trim();
    if (!input) { updatePanel('已取消日期核验'); return; }
    const search=/^(?:从\s*([1-9]\d*)\s*)?找候选(?:\s+([1-9]\d*))?$/.exec(input);
    const start=Number(search?.[1] || 1);
    if (search?.[1]) {
      check(Number.isSafeInteger(start) && start<=pool.length,'起点必须在原采集名单范围内');
      // Slice before filtering. Never treat earlier unchecked IDs as completed.
      ids=pool.slice(start-1).filter(unchecked).map(u=>u.user_id);
      if (!ids.length) { updatePanel('指定起点后没有待核验账号'); return; }
    }
    const recheck=/^复查\s*([1-9]\d*)$/.exec(input);
    if (recheck) {
      check(retry.length,'没有需要复查的日期');
      ids=retry;
    }
    const count=recheck ? recheck[1] : search ? search[2] : input==='全部' ? undefined : input;
    const n=count===undefined ? ids.length : Number(count);
    check((count===undefined || /^[1-9]\d*$/.test(count)) && Number.isSafeInteger(n) && n>0 && n<=ids.length,
      '请输入 1–'+ids.length+' 的整数、全部或找候选');
    if (search && pool.some(u=>eligible(u.user_id))) {
      updatePanel('已有合格候选，请回本人主页查看③。未访问新主页。'); return;
    }
    if ((n>3 || search || input==='全部') && !confirm('将依次访问最多 '+n+' 位作者的主页，只核验日期，不取关。\n'+
      (search?.[1]?'从原名单第 '+start+' 位起，跳过已查账号，之前的进度保持不变。\n':'')+
      (search?'发现首位合格候选即停止。':'按当前名单顺序核验。')+
      '可随时暂停，大量访问可能触发限流或账号限制。继续？')) {
      updatePanel('已取消日期核验'); return;
    }
    guard(token);
    const until=store.collected+DAY;
    check(Date.now()<until,'采集已过期，请重新采集');
    store.queue = ids.slice(0,n);
    store.run = {type:'visit', until, stopOnCandidate:!!search};
    return nextProfile(token);
  }

  async function nextProfile(token, verify=false) {
    guard(token);
    const job = store.run;
    if (!store.queue.length) {
      delete store.run; save();
      updatePanel(job.type==='unfollow'?'本批取关核验完成，请立即导出留档。':'本批补数据完成。仅卡片匹配或证据不足的日期需人工核对。'); return;
    }
    const id = store.queue[0]; // 完成后才出队，含最后一项
    check(idOK(id) && Date.now()<job.until, '任务已过期');
    job.current = id; job.verify = verify; job.hop = crypto.randomUUID();
    job.arrive = Date.now()+60000;
    save();
    await saveTab({hop:job.hop,id,owner:store.owner,host:location.hostname});
    guard(token);
    setTimeout(()=>{ if (token===epoch) pause('页面未跳转，已暂停'); },20000);
    location.href = '/user/profile/' + id;
  }

  // 主页首屏笔记常在页面内嵌状态里（不走接口），直接读内嵌数据
  // Parse a single state value, not every brace through the end of the script.
  // Never run page code. Mask only bare undefined and the observed empty Set literal.
  function initialObject(sc) {
    const t=sc.textContent || '';
    if (t.length>6000000) return;
    const marker=/(?:^|[;\n])\s*(?:window\s*\.\s*)?__(?:INITIAL_STATE|INITIAL_DATA|NEXT_DATA)__\s*=\s*/g;
    const assignment=marker.exec(t);
    if (!assignment && !/^__(INITIAL_STATE|INITIAL_DATA|NEXT_DATA)__$/.test(sc.id)) return;
    const start=assignment?marker.lastIndex:t.search(/\S/);
    if (t[start]!=='{') return;
    let depth=0, quoted=false;
    for(let i=start;i<t.length;i++) {
      const c=t[i];
      if (quoted && c==='\\') {i++;continue;}
      if (c==='"') quoted=!quoted;
      if (quoted) continue;
      if (c==='{') depth++;
      if (c==='}' && --depth===0) {
        return JSON.parse(t.slice(start,i+1).replace(
          /"(?:[^"\\]|\\.)*"|\bundefined\b|\bnew\s+Set\s*\(\s*\[\s*\]\s*\)/g,
          part=>part[0]==='"'?part:'null'));
      }
    }
  }
  // RedNote sometimes nests posts outside user.notes. Only match embedded
  // dates to exact cover + author pairs in the active profile works tab.
  // Never use a card to authorize the relationship button.
  function profileWorks(id) {
    const empty={items:new Map(),bad:false};
    if (profileId()!==id) return empty;
    const roots=[...document.querySelectorAll('.user-page')].filter(e=>e.getClientRects().length);
    if (roots.length!==1) return empty;
    const root=roots[0], active=[...root.querySelectorAll('.reds-tab-item.active')].filter(e=>e.getClientRects().length);
    if (active.length!==1 || active[0].textContent.trim()!=='笔记') return empty;
    const path='/user/profile/'+id, items=new Map();
    for(const item of root.querySelectorAll('.feeds-tab-container .tab-content-item .feeds-container > section.note-item')) {
      if(!item.getClientRects().length) continue;
      const covers=item.querySelectorAll('a.cover[href]'), authors=item.querySelectorAll('a.author[href][aria-current="page"]');
      const cover=covers[0], author=authors[0], nid=cover?.pathname.split('/').pop();
      if(covers.length!==1 || authors.length!==1 || !cover.getClientRects().length || !author.getClientRects().length ||
         cover.origin!==location.origin || author.origin!==location.origin || author.pathname!==path ||
         !idOK(nid) || cover.pathname!==path+'/'+nid || items.has(nid) || item.closest('aside,.recommendations'))
        return {items:new Map(),bad:true};
      items.set(nid,!!item.querySelector('.top-wrapper') || item.textContent.includes('置顶'));
    }
    return {items,bad:false};
  }
  function scanInitialState(id) {
    const rec={user_id:id,_note_ids:{}}, embedded={user_id:id,_note_ids:{},unpinned:new Set(),pinned:new Set()};
    const feed={user_id:id,_note_ids:{},unpinned:new Set(),pinned:new Set(),directFeed:true};
    let parsed=0, failed=0, stage='', problem='';
    for(const k of ['__INITIAL_STATE__','__INITIAL_DATA__','__NEXT_DATA__']) {
      if(page[k]) walk(page[k],0,rec);
    }
    for(const sc of document.querySelectorAll('script:not([src])')) {
      try {
        stage='解析';
        const obj=initialObject(sc);
        if(!obj) continue;
        parsed++;
        stage='遍历';
        walk(obj,0,embedded);
        const u=obj.user || obj;
        // Other page data can contradict the feed, but cannot establish inactivity.
        const posts=u.notes ?? u.userPageData?.notes;
        if (Array.isArray(posts)) walk(posts,0,feed);
        const more=u.notesHasMore ?? u.notes_has_more ?? u.notesData?.hasMore;
        if (flag(Array.isArray(more)?more[0]:more)===true) embedded.incomplete=true;
      } catch(e) {
        failed++;
        problem=stage+(e instanceof SyntaxError?'语法':e instanceof RangeError?'范围':'异常');
      }
    }
    const times={...rec._note_ids};
    let conflict=false;
    for(const [key,t] of Object.entries(embedded._note_ids)) {
      if (times[key] && times[key]!==t) conflict=true;
      times[key]=Math.max(times[key]||0,t);
    }
    const best=(embedded.latest_note_time||0)>=(rec.latest_note_time||0)?embedded:rec;
    const cards=new Set();
    for(const link of document.querySelectorAll('section.note-item a.cover[href]')) {
      if(!link.href || !link.getClientRects().length) continue;
      const url=new URL(link.href);
      const m=url.pathname.match(/^\/user\/profile\/([a-f0-9]{24})\/([a-f0-9]{24})\/?$/);
      if (url.origin===location.origin && m && m[1]===id) cards.add(m[2]);
    }
    const latestOnPage=[...cards].some(n=>times[n] && times[n]===best.latest_note_time);
    const missing=[...cards].some(n=>!times[n]);
    const works=profileWorks(id);
    const paired=[...works.items].filter(([nid])=>embedded._note_ids[nid]);
    const matched=paired.some(([nid])=>embedded._note_ids[nid]===best.latest_note_time);
    const ordinary=paired.some(([nid,pinned])=>!pinned && !embedded.pinned.has(nid));
    const direct=feed.latest_note_time && feed.latest_note_time===best.latest_note_time;
    const ssr=!conflict && !feed.incomplete && (direct || matched);
    const pinnedOnly=works.items.size ? !ordinary : !feed.unpinned.size;
    delete embedded.unpinned; delete embedded.pinned;
    return {...best, _note_ids:times,
      source:ssr?'ssr':latestOnPage?'card':'unverified',
      incomplete:Boolean(rec.incomplete || embedded.incomplete || failed || conflict || missing || works.bad || (ssr && pinnedOnly)),
      diagnostic:'内嵌解析 '+parsed+' / 失败 '+failed+problem+' · 内嵌笔记 '+Object.keys(embedded._note_ids).length+
        ' · 页面状态 '+Object.keys(rec._note_ids).length+' · 卡片 '+cards.size+' · 作品匹配 '+paired.length+(conflict?' · 时间冲突':''),
      starred:!!(rec.starred || embedded.starred)};
  }
  function target(token) {
    guard(token);
    const job=store.run, id=profileId();
    check(job && Date.now()<job.until && id && id===job.current && id===store.queue[0] && store.users[id],
      '任务过期或主页不匹配');
    return id;
  }
  function clearDates(u) {
    for (const k of ['latest_note_time','latest_note_date','latest_note_title','notes_last_90d',
      'notes_captured','_note_ids','source','checked_at','incomplete']) delete u[k];
  }
  async function processProfile(token,ticket) {
    const job = store.run;
    check(job && job.hop===ticket.hop && job.current===ticket.id && Date.now()<job.arrive,'跳转已过期');
    const id = target(token);
    check(performance.getEntriesByType('navigation')[0]?.type === 'navigate','刷新后需重新确认');
    check(!store.pending || (job.verify && store.pending===id),'有未核实的操作');
    if(job.type==='unfollow') return doUnfollow(token,id);
    check(job.type==='visit' && !job.verify,'未知任务');
    updatePanel('补数据中，含本页剩余 ' + store.queue.length + ' 个');
    const start = Date.now();
    while (Date.now()-start < 12000) {
      target(token);
      window.scrollBy(0, window.innerHeight * 0.9);
      if (Date.now()-start > 4500 && scanInitialState(id).latest_note_time) break;
      await sleep(700);
    }
    // RedNote can unmount the latest cards while scrolling. Recheck the
    // first screen without discarding contrary evidence seen lower down.
    target(token);
    const lower=scanInitialState(id);
    if (window.scrollY>0) window.scrollTo({top:0,behavior:'instant'});
    await sleep(800 + Math.random() * 700);
    target(token);
    const u=store.users[id], notes=scanInitialState(id);
    if (lower.starred) notes.starred=true;
    if (lower.incomplete || (lower.latest_note_time && lower.latest_note_time!==notes.latest_note_time))
      notes.incomplete=true;
    for (const [nid,time] of Object.entries(lower._note_ids)) {
      if (notes._note_ids[nid] && notes._note_ids[nid]!==time) notes.incomplete=true;
      else notes._note_ids[nid]=time;
    }
    clearDates(u);
    const starred = notes.starred ? true : u.starred;
    delete notes.diagnostic;
    Object.assign(u,notes,{starred,checked_at:Date.now()});
    store.done[id]=u.checked_at;
    store.queue.shift();
    if (job.stopOnCandidate && eligible(id)) {
      store.queue=[]; delete store.run; save();
      updatePanel('已发现合格候选，② 已停止。请回本人主页查看③。未执行取关。');
      return;
    }
    return nextProfile(token);
  }

  // ---------- 本地保护和分层 ----------
  function protectedUser(u) {
    return u.starred === true || store.protected.includes(u.user_id) || UNFOLLOW_EXCLUDE.includes(u.nickname);
  }
  // Evaluate publication age at observation time. An old export must not
  // silently age into a candidate without another profile observation.
  function classify(u, now, context) {
    const {checked_at:at, latest_note_time:last}=u;
    const valid=t=>Number.isSafeInteger(t) && t>=Date.UTC(2010,0) && t<=now;
    let date_tier='unknown';
    if (u.source==='ssr' && u.incomplete===false && valid(at) && valid(last) && last<=at) {
      const six=new Date(at), day=six.getUTCDate();
      six.setUTCDate(1); six.setUTCMonth(six.getUTCMonth()-6);
      six.setUTCDate(Math.min(day,new Date(Date.UTC(six.getUTCFullYear(),six.getUTCMonth()+1,0)).getUTCDate()));
      date_tier=at-last>366*DAY?'over_366d':last>=six.getTime()?'recent':'intermediate';
    }
    const result=(tier,tier_reason)=>({date_tier,tier,tier_reason});
    if (u.starred===true || context.protected) return result('keep','protected');
    if (u.in_following===false) return result('absent','not_following');
    if (context.pending || u.in_following!==true) return result('manual','relationship');
    if (u.review_reason && u.review_reason!=='status') return result('manual','identity');
    if (date_tier==='unknown') return result('manual','unverified_date');
    // Old releases erased negative star evidence for non-boolean codes.
    // A recent post can justify keeping an account, never guessing a missing pin.
    if (date_tier==='recent') return result('keep','recent');
    if (!context.checked || !valid(context.collected) || at<context.collected ||
        now-context.collected>=DAY || now-at>=DAY) return result('manual','refresh');
    if (u.starred!==false) return result('manual','unknown_star');
    if (u.review_reason==='status') return result('manual','legacy_status');
    if (date_tier==='intermediate') return result('undecided','intermediate');
    return result('candidate','over_366d');
  }
  function assess(u,now) {
    return classify(u,now,{protected:protectedUser(u),pending:store.pending===u.user_id || !!store.results[u.user_id] || !!u.legacy_unfollowed,
      checked:store.done[u.user_id]===u.checked_at,collected:store.collected});
  }
  function tier(u,now) { return assess(u,now).tier; }
  function pagination() {
    return store.pagination || (store.countConfirmed?'matched_total_more':store.collected?'legacy':'import');
  }
  function parseIds(text) {
    const ids = text.trim() ? text.trim().split(/[\s,，]+/) : [];
    check(ids.every(idOK) && ids.length===new Set(ids).size && ids.length<=MAX,'ID 格式无效或重复');
    return ids;
  }
  function exclusions() {
    const answer=prompt('输入完整保护 ID 名单，空格分隔。重名请核对主页 ID。',store.protected.join(' '));
    if (answer===null) return;
    const ids=parseIds(answer);
    const removed=store.protected.filter(id=>!ids.includes(id));
    if (removed.length && !confirm('确认移除保护？\n'+removed.join('\n'))) return;
    store.protected=ids; save(); updatePanel('已保存保护名单');
  }
  // No implicit selection. The native final prompt is built from GM, never from
  // the editable page. Only trusted checkbox events update the closure.
  const MAX_BATCH=5;
  let abandonPicker;
  function pickBatch(candidates) {
    return new Promise(resolve=>{
      const box=document.createElement('dialog'), chosen=new Set();
      box.id='xhs-picker';
      box.style.cssText='width:min(540px,85vw);border:none;border-radius:16px;padding:22px;background:white;color:#222;font:14px/1.6 system-ui';
      const add=(tag,text,parent=box)=>{
        const el=document.createElement(tag);
        el.textContent=text; parent.appendChild(el); return el;
      };
      add('h2','选择要取关的账号');
      add('p','本人 '+store.owner+' · 共 '+candidates.length+' 位候选。只选已核对的账号，最多 5 人。');
      const list=add('div','');
      list.style.cssText='max-height:45vh;overflow:auto;margin:12px 0';
      const cancel=add('button','取消'), review=add('button','核对名单（0）');
      cancel.type=review.type='button';
      review.id='xhs-review'; review.disabled=true;
      for(const b of [cancel,review]) b.style.cssText='padding:8px 14px;margin-right:12px;cursor:pointer';
      for(const u of candidates) {
        const row=add('label','',list);
        row.style.cssText='display:block;border-bottom:1px solid #ddd;padding:9px 0;cursor:pointer;overflow-wrap:anywhere';
        const cb=document.createElement('input'); cb.type='checkbox';
        // The host resets native input appearance, leaving an invisible 0 × 0 checkbox.
        cb.style.cssText='all:revert!important;appearance:auto!important;display:inline-block!important;'+
          'width:20px!important;height:20px!important;opacity:1!important;vertical-align:middle!important;'+
          'margin:0 6px 0 0!important;cursor:pointer!important;accent-color:#16604d!important';
        row.appendChild(cb);
        const indicator=add('strong','',row);
        indicator.style.color='#16604d';
        add('bdi',' '+u.nickname,row);
        add('span',' · '+u.latest_note_date+' UTC'+(u.relation_label==='mutual'?' · 互关':''),row);
        add('div',u.user_id,row).style.fontFamily='monospace';
        cb.addEventListener('change',e=>{
          if(!e.isTrusted) return;
          if(cb.checked && chosen.size<MAX_BATCH) chosen.add(u.user_id);
          else { chosen.delete(u.user_id); cb.checked=false; }
          indicator.textContent=cb.checked?'已选 ':'';
          row.style.backgroundColor=cb.checked?'#eaf7f2':'';
          review.textContent='核对名单（'+chosen.size+' / '+MAX_BATCH+'）';
          review.disabled=!chosen.size;
        });
      }
      const end=ids=>{
        if(!abandonPicker) return;
        abandonPicker=null; box.remove(); resolve(ids);
      };
      abandonPicker=()=>end([]);
      box.oncancel=box.onclose=()=>end([]);
      cancel.onclick=()=>end([]);
      review.onclick=e=>{ if(e.isTrusted && chosen.size) end([...chosen]); };
      document.body.appendChild(box);
      box.showModal();
    });
  }
  function eligible(id) {
    const u=store.users[id];
    return idOK(id) && id!==store.owner && u?.user_id===id && !store.results[id] &&
      !u.review_reason && !u.legacy_unfollowed && tier(u,Date.now())==='candidate';
  }
  async function startUnfollow(token) {
    check(profileId()===store.owner,'请在本人主页核对取关名单');
    check(!store.pending && store.collected && Date.now()-store.collected<DAY,'请先采集并核验新名单，导入仅供查阅');
    const candidates=Object.values(store.users).filter(u=>eligible(u.user_id));
    if(!candidates.length) {updatePanel('没有合格候选。请先检查②的日期覆盖率。');return;}
    const ids=await pickBatch(candidates);
    guard(token);
    if(!ids.length) {updatePanel('已取消，未执行');return;}
    check(ids.length<=MAX_BATCH && new Set(ids).size===ids.length && ids.every(eligible),'名单已变化，请重新核验');
    const rechecked=()=>ids.every(id=>!store.identity?.required?.includes(id) || currentProof(id));
    check(rechecked(),'候选身份复核未完成或过期，请重新复核');
    const approved=ids.map(id=>{
      const u=store.users[id];
      return {id,name:u.nickname,time:u.latest_note_time,checked:u.checked_at};
    });
    const at=Date.now(), phrase='确认取关 '+ids.length;
    const lines=approved.map(({id,name,time},i)=>
      (i+1)+'. '+id+' · '+new Date(time).toISOString().slice(0,10)+' UTC\n'+name);
    const answer=prompt(['即将实际取关 '+ids.length+' 人 · 本人 '+store.owner,
      ...lines,'请核对每个 ID、日期和星标。可能触发限流，重新关注可能通知对方。','输入「'+phrase+'」执行，取消则不操作。'].join('\n\n'),'');
    if(answer!==phrase) {updatePanel('未确认，未执行');return;}
    guard(token);
    check(profileId()===store.owner && Date.now()-at<120000 && rechecked() && ids.every(eligible),'确认过期或名单变化，请重新核对');
    store.batch=ids.slice(); store.queue=ids.slice();
    store.run={type:'unfollow',approved,index:0,until:at+10*60000};
    return nextProfile(token);
  }

  // RedNote omits a numeric ID on some headers. A fresh signed-in list
  // row must bind the same avatar to the button's header AND multiple works.
  function linkedHeader(id,h,proof) {
    const root=h.closest('.user-page');
    if (!proof || !root || !h.querySelector('.user-redId')?.textContent.trim() ||
        avatarKey(h.querySelector('img.user-image'))!==proof.avatar) return false;
    const works=profileWorks(id);
    if (works.bad || works.items.size<2) return false;
    const authors=[...root.querySelectorAll('.feeds-tab-container .tab-content-item .feeds-container > section.note-item a.author[aria-current="page"]')]
      .filter(a=>a.getClientRects().length);
    return authors.length===works.items.size && authors.every(a=>a.origin===location.origin &&
      a.pathname==='/user/profile/'+id && a.querySelector('.name')?.textContent.trim()===proof.name &&
      avatarKey(a.querySelector('img.author-avatar'))===proof.avatar);
  }
  // Match the active profile header, not recommendation cards or follower stats.
  function relationship(id,checkState=true) {
    const visible=el=>el.getClientRects().length && getComputedStyle(el).visibility==='visible';
    check(![...document.querySelectorAll('[role="dialog"],dialog[open],.reds-modal')].some(visible),
      '页面出现弹窗，请人工核查');
    const headers=[...document.querySelectorAll('.user-info')].filter(visible);
    check(headers.length===1,'主页头部不唯一');
    const h=headers[0], names=[...h.querySelectorAll('.user-name')].filter(visible);
    // Only the profile's own metadata or header can identify this control.
    // Include the original document on full navigations. The client may have
    // replaced its initial object by the time the profile is visible.
    const statesOnPage=[page.__INITIAL_STATE__?.user];
    for (const sc of document.querySelectorAll('script:not([src])')) {
      const user=initialObject(sc)?.user;
      if (user?.userPageData || user?.userPageId) statesOnPage.push(user);
    }
    const profiles=statesOnPage.flatMap(s=>[s?.userPageData,s?.userPageData?.basicInfo,s?.userPageData?.relationInfo]).filter(Boolean);
    const ids=[...statesOnPage.map(s=>s?.userPageId),...profiles.flatMap(p=>[p.userId,p.user_id]),
      h.dataset.userId,...[...h.querySelectorAll('button[data-user-id]')].map(b=>b.dataset.userId)].filter(Boolean);
    const proof=currentProof(id);
    if (store.identity?.required?.includes(id)) check(proof,'候选身份复核未完成或过期');
    const linked=linkedHeader(id,h,proof);
    if (proof) check(linked,'复核头像或作品作者变化，已停止');
    check(ids.length>0 || linked,'缺少作者 ID，请回本人页复核候选身份');
    check(ids.every(v=>v===id) && names.length===1 && names[0].textContent.trim()===store.users[id].nickname,
      '作者身份或昵称变化');
    const buttons=[...h.querySelectorAll('button')].filter(b=>visible(b) && /^(已关注|互相关注|关注)$/.test(b.textContent.trim()));
    const btn=buttons[0], subject=btn?.closest('[data-user-id]')?.dataset.userId;
    check(buttons.length===1 && (!subject || subject===id) && !btn.disabled &&
      btn.getAttribute('aria-disabled')!=='true' && !btn.closest('aside,.recommendations,[inert]'),'主页关注按钮缺失、不可用或不唯一');
    const following=btn.textContent.trim()!=='关注';
    if (linked) check(btn.matches('button.follow-button') && btn.closest('.user-info')===h,
      '关注按钮与复核作者不匹配');
    if(checkState) {
      const fields=keys=>profiles.flatMap(o=>keys.map(k=>o?.[k])).filter(v=>v!=null);
      const states=fields(['follow_status','followStatus','followed','isFollowing']);
      check(states.length>0 || (linked && following),'缺少主页关系');
      check(states.every(v=>following?(flag(v)===true || [2,3,'2','3'].includes(v)):flag(v)===false),
        '主页关系状态冲突');
      const pins=fields(['pin_status','pinStatus','starred','is_star','isStar']);
      if(following) check(pins.length>0 || linked,'缺少主页星标状态');
      if(following) check(pins.every(v=>flag(v)===false) &&
        !h.querySelector('.xhs-relation-star,[data-starred="true"]'),'星标状态变化');
    }
    return {btn,following,identified:ids.includes(id) || linked,linked};
  }
  function requireApproval(token,id) {
    check(target(token)===id && location.pathname.replace(/\/$/,'')==='/user/profile/'+id,'主页变化');
    const job=store.run, u=store.users[id], a=job.approved?.[job.index];
    check(job.type==='unfollow' && job.approved.length===store.batch.length && store.batch.length<=MAX_BATCH &&
      job.approved.every((x,i)=>x.id===store.batch[i]) && a?.id===id &&
      store.queue.length===store.batch.length-job.index && store.queue.every((v,i)=>v===store.batch[i+job.index]) &&
      a.name===u.nickname && a.time===u.latest_note_time && a.checked===u.checked_at && !protectedUser(u),
      '授权、顺序或保护名单变化');
    return a;
  }
  function inspectAction(token,id) {
    const a=requireApproval(token,id);
    check(eligible(id),'不再符合取关条件');
    const rel=relationship(id);
    // An explicit identity can fast-skip an absent account without scanning posts.
    if(!rel.following && rel.identified) return rel;
    const live=scanInitialState(id);
    check(!live.starred && !live.incomplete && live.source==='ssr' && live.latest_note_time===a.time,
      '主页日期、星标或笔记证据变化');
    return rel;
  }
  async function doUnfollow(token,id) {
    const job=store.run;
    requireApproval(token,id);
    updatePanel((job.verify?'重新核实取关结果':'即将核对取关')+' · '+id+' · 剩余 '+store.queue.length);
    await sleep(2000);
    if(job.verify) {
      for(let i=0;i<2;i++) {
        if(i) await sleep(1400);
        requireApproval(token,id);
        const rel=relationship(id);
        check(store.pending===id && store.results[id]==='unknown' && !rel.following &&
          rel.identified,'重新打开后关系未确认，禁止重试');
      }
      store.results[id]='verified'; delete store.pending;
    } else {
      const first=inspectAction(token,id);
      await sleep(1100);
      const {btn,following}=inspectAction(token,id);
      check(first.btn===btn && first.following===following,'关注状态不稳定');
      if(!following) store.results[id]='already';
      else {
        // Durable before the only relationship click. Any interruption leaves
        // the item unknown and blocks the next write until manual resolution.
        store.pending=id; store.results[id]='unknown'; save();
        requireApproval(token,id);
        const current=relationship(id);
        check(current.btn===btn && current.following,'按钮状态变化');
        btn.click();
        await sleep(2000);
        requireApproval(token,id);
        check(!relationship(id,false).following,'点击后未确认变化，禁止重试');
        return nextProfile(token,true);
      }
    }
    store.users[id].in_following=false;
    store.queue.shift(); job.index++;
    save();
    if(store.queue.length) await sleep(3000);
    return nextProfile(token);
  }

  // ---------- 导出 ----------
  function exportJson() { exportData('json'); }
  function exportCsv() { exportData('csv'); }
  function exportData(format) {
    const now=Date.now();
    const users=Object.values(store.users);
    check(users.length,'没有可导出的账号 ID。网页清点不能代替采集');
    const label=store.collected ? new Date(store.collected).toISOString() : '导入记录';
    if ((previousList || !store.collected || now-store.collected>=DAY) &&
        !confirm('本次导出的是已保存名单（'+label+'，共 '+users.length+' 条），不是新采集结果。继续？')) return;
    const rows = users.map(u => {
      const copy = Object.assign({}, u);
      delete copy._note_ids;
      if (u._note_ids) {
        copy.notes_last_90d=Object.values(u._note_ids).filter(t=>t>=now-90*DAY).length;
        copy.notes_captured=Object.keys(u._note_ids).length;
      }
      copy.profile_url = location.origin + '/user/profile/' + u.user_id;
      copy.outcome=store.results[u.user_id] || null;
      copy.unfollowed=copy.outcome==='verified';
      copy.unfollow_failed=copy.outcome==='failed';
      copy.protected=protectedUser(u);
      copy.collected_at=store.collected ?? null;
      Object.assign(copy,assess(u,now),{pagination:pagination()});
      return copy;
    });
    let blob, name;
    if (format === 'json') {
      blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
      name = 'xhs-following.json';
    } else {
      // 表格中只使用受控枚举、数字和固定 URL，昵称等自由文本保留在 JSON。
      const cols = ['user_id','profile_url','in_following','starred','latest_note_date','latest_note_time','notes_last_90d','notes_captured','unread_count','source','incomplete','protected','relation_code','relation_label','pagination','review_reason','checked_at','date_tier','tier','tier_reason','outcome','unfollowed','unfollow_failed'];
      const esc = (v,k) => '"' + (k==='user_id'?'id_':'') + String(v ?? '').replace(/"/g, '""') + '"';
      const csv = '﻿' + cols.join(',') + '\n' + rows.map(r => cols.map(c => esc(r[c],c)).join(',')).join('\n');
      blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      name = 'xhs-following.csv';
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    updatePanel('已发起 '+format.toUpperCase()+' 下载，共 '+rows.length+' 条 · '+label);
    setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  }
  function importRows(text) {
    const rows=JSON.parse(text);
    check(Array.isArray(rows) && rows.length>0 && rows.length<=MAX,'需要 1–5000 条 JSON 数组记录');
    const staged=freshStore(store.owner);
    const allowed=new Set(('user_id nickname profile_url in_following starred bio unread_count latest_note_date latest_note_time latest_note_title '+
      'notes_last_90d notes_captured captured_at collected_at unfollowed unfollow_failed fans note_count ip_location verified likes follow_tag source checked_at incomplete relation_code relation_label pagination review_reason date_tier tier tier_reason protected outcome legacy_unfollowed').split(' '));
    for(const r of rows) {
      check(r && idOK(r.user_id) && !staged.users[r.user_id] && r.user_id!==store.owner &&
        Object.keys(r).every(k=>allowed.has(k)) && typeof r.nickname==='string' && r.nickname.trim() &&
        r.nickname.length<=100 && !/[\x00-\x1f\x7f]/.test(r.nickname),'记录格式错误、重复或含未知字段');
      for (const k of ['in_following','starred','unfollowed','unfollow_failed','protected','legacy_unfollowed']) {
        check(r[k]==null || typeof r[k]==='boolean','布尔字段格式不符');
      }
      const id=r.user_id, u=staged.users[id]={user_id:id,nickname:r.nickname,
        starred:r.starred??null,in_following:r.in_following??null,source:'import'};
      if(r.review_reason!=null) {
        check(['status','display_name','display_name_and_status'].includes(r.review_reason),'未知人工核对标记');
        u.review_reason=r.review_reason;
      }
      if(r.latest_note_time!=null) {
        check(timeOK(r.latest_note_time),'日期应为有效毫秒时间');
        u.latest_note_time=r.latest_note_time;
        u.latest_note_date=new Date(r.latest_note_time).toISOString().slice(0,10);
      }
      for(const k of ['bio','latest_note_title']) if(typeof r[k]==='string') u[k]=r[k].slice(0,200);
      for(const k of ['unread_count','notes_captured','notes_last_90d']) {
        if(Number.isSafeInteger(r[k]) && r[k]>=0) u[k]=r[k];
      }
      // 旧版将原已取关也记为成功；导入时保留原标志，不把它升级为核实成功。
      const result=r.outcome ?? (r.unfollowed?'manual':r.unfollow_failed?'failed':null);
      if (r.unfollowed===true && !r.outcome) u.legacy_unfollowed=true;
      if (r.legacy_unfollowed===true) u.legacy_unfollowed=true;
      check([null,'already','verified','unknown','failed','manual'].includes(result),'未知结果');
      if(result) staged.results[id]=result;
      if(r.protected===true) staged.protected.push(id);
    }
    if(!confirm('以 '+rows.length+' 条仅供查阅的记录替换本地名单和结果？保留保护项，不恢复执行权限。')) return;
    staged.protected=[...new Set([...store.protected,...staged.protected])];
    staged.revision=store.revision; store=staged; save();
    updatePanel('已导入历史报告。重新采集后才能核验主页。');
  }
  function resetDates() {
    if (!confirm('清除发文日期、标题及②进度？保留名单、保护项和操作历史。')) return;
    store.done={}; store.queue=[];
    Object.values(store.users).forEach(clearDates); save();
    updatePanel('②进度已重置，点②重跑');
  }
  function clearAll() {
    if (!confirm('删除本站本人名单、保护项和全部操作结果？')) return;
    guard(epoch); GM_deleteValue(key(store.owner));
    check(GM_getValue(key(store.owner),null)===null,'清空失败');
    store=freshStore(store.owner); raw=null; updatePanel('已清空');
  }
  function resolvePending() {
    if (!store.pending || !confirm('已手动核查 '+store.pending+' 的关注状态？确认后按人工处理记录，重新采集后方可执行。')) return;
    store.results[store.pending]='manual'; delete store.pending; delete store.collected;
    store.queue=[]; save(); updatePanel('已转人工核查。请先导出留档。');
  }
  // ---------- 面板 ----------
  let panel, statusEl;
  function buildPanel() {
    if (panel) return;
    panel = document.createElement('div');
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#fff;border:1px solid #ddd;border-radius:12px;padding:12px;box-shadow:0 4px 20px rgba(0,0,0,.15);font-size:13px;max-height:85vh;overflow:auto;width:255px;font-family:sans-serif';
    panel.innerHTML =
      '<div style="font-weight:bold;margin-bottom:6px">关注清理 v3.6.4 · 身份复核与名单确认 · 固定 ID</div>' +
      '<div id="xhs-status" style="color:#666;margin-bottom:8px"></div>' +
      '<button id="xhs-scroll" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer">① 采集本人关注（弹窗内可转管理页）</button>' +
      '<button id="xhs-visit" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer">② 依次打开主页补数据</button>' +
      '<button id="xhs-sample" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer">本页日期抽查（不写入）</button>' +
      '<button id="xhs-recheck" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer">复核候选身份（保留进度）</button>' +
      '<button id="xhs-unfollow" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer">③ 选择取关名单（先预览）</button>' +
      '<button id="xhs-pause" style="width:100%;margin-bottom:6px;padding:6px;cursor:pointer;background:#ffe9e9;border:1px solid #e88;border-radius:6px">⏸ 暂停</button>' +
      '<button id="xhs-csv" style="width:49%;padding:6px;cursor:pointer">导出 CSV</button> ' +
      '<button id="xhs-json" style="width:49%;padding:6px;cursor:pointer">导出 JSON</button>' +
      '<button id="xhs-import" style="width:100%;margin-top:6px;padding:6px;cursor:pointer">导入 JSON（仅查阅）</button>' +
      '<input id="xhs-import-file" type="file" accept=".json" style="display:none">' +
      '<button id="xhs-protect" style="width:100%;margin:6px 0">设置保护 ID 名单</button>' +
      '<button id="xhs-resolve" hidden>人工核查未确认项</button>' +
      '<button id="xhs-reset2" style="width:100%;margin-top:6px;padding:4px;cursor:pointer;color:#999;background:none;border:none">重置②进度（重跑主页）</button>' +
      '<button id="xhs-clear" style="width:100%;margin-top:6px;padding:4px;cursor:pointer;color:#999;background:none;border:none">清空已抓数据</button>';
    document.body.appendChild(panel);
    statusEl = panel.querySelector('#xhs-status');
    const bind=(id,fn)=>{panel.querySelector('#xhs-'+id).onclick=e=>{
      if (e.isTrusted) execute(fn);
    };};
    bind('scroll',autoScrollFollowing); bind('visit',visitProfiles); bind('sample',inspectCurrent);
    bind('csv',exportCsv); bind('json',exportJson);
    bind('recheck',verifyList); bind('protect',exclusions); bind('unfollow',startUnfollow);
    bind('resolve',resolvePending); bind('reset2',resetDates); bind('clear',clearAll);
    panel.querySelector('#xhs-pause').onclick = () => pause();
    const file=panel.querySelector('#xhs-import-file');
    panel.querySelector('#xhs-import').onclick=e=>{if(e.isTrusted && !running) file.click();};
    file.onchange = e => {
      const f=e.target.files[0]; file.value='';
      if (f && e.isTrusted) execute(async token=>{
        check(f.size<=5*1024*1024,'文件超过 5 MB');
        const text=await f.text(); guard(token); importRows(text);
      });
    };
    updatePanel();
  }
  function updatePanel(msg) {
    if (msg!==undefined) notice=msg;
    if (!statusEl) return;
    const all = Object.values(store.users);
    for(const ext of ['json','csv']) panel.querySelector('#xhs-'+ext).disabled=!all.length || !!capture;
    const following = all.filter(u => u.in_following).length;
    const doneCount = Object.keys(store.done || {}).length;
    const counts={keep:0,undecided:0,manual:0,candidate:0,absent:0};
    const now=Date.now();
    if (!capture) for (const u of all) counts[tier(u,now)]++;
    const names=all.filter(u=>u.review_reason?.includes('display_name')).length;
    const states=all.filter(u=>u.review_reason?.includes('status')).length;
    const withDate = all.filter(u => u.in_following && u.latest_note_date).length;
    const outcomes=store.batch.map(id=>store.results[id]);
    const count=result=>outcomes.filter(x=>x===result).length;
    statusEl.style.whiteSpace='pre-wrap';
    statusEl.textContent = [notice,
      '① 关注 '+following+' · 保护 ID '+store.protected.length,
      '② 已查 '+doneCount+' · 有日期 '+withDate+' · SSR '+all.filter(u=>u.source==='ssr').length+' · 卡片 '+all.filter(u=>u.source==='card').length,
      all.length && !capture?'保留 '+counts.keep+' · 待定 '+counts.undecided+' · 候选 '+counts.candidate+
        ' · 人工 '+counts.manual+' · 已不在列表 '+counts.absent:'',
      names||states?'需核对 · 显示名 '+names+' · 关系码 '+states+'（不列为候选）':'',
      store.countConfirmed?'按总数保存 · 接口仍标有更多，已核对人数':'',
      all.length ? (previousList?'上次名单 · ':'')+(store.collected?'采集于 '+new Date(store.collected).toLocaleString():'仅供查阅的导入记录') : '无 ID，导出已禁用',
      store.identity?.changed?'本次列表 '+store.identity.total+' 人，人数或顺序有变。仅按 ID 复核，统计沿用原名单。':'',
      store.identity?'身份复核有效 '+Object.keys(store.identity.rows).filter(id=>currentProof(id)).length+' 人（10 分钟）':'',
      store.batch.length?'最近一批 '+store.batch.length+' · 已验证取关 '+count('verified')+' · 原已取关 '+count('already')+
        ' · 未确认 '+count('unknown')+' · 人工处理 '+count('manual')+' · 未执行 '+count(undefined):'',
      store.run?.type==='unfollow'?'取关任务中 · 可暂停':'③ 仅执行手动选择并确认的名单',
      store.pending?'请人工核查 '+store.pending:''].filter(Boolean).join('\n');
    panel.querySelector('#xhs-resolve').hidden=!store.pending;
  }
  // 面板兜底：SPA 页面 body 可能晚到，轮询直到建好
  const panelTimer = setInterval(() => {
    if (document.body && !panel) buildPanel();
    if (panel) clearInterval(panelTimer);
  }, 500);
  setTimeout(() => clearInterval(panelTimer), 30000);

  async function boot() {
    const bootEpoch = epoch;
    try {
      tab = await getTab();
      const ticket = tab.xhs321readonly;
      if (ticket) await saveTab(null); // 在任何等待或新点击之前消费
      for (let i=0;i<60;i++) {
        try { if (document.body && ownerId()) break; } catch {}
        await sleep(200);
      }
      if (bootEpoch !== epoch) return;
      if (ticket) {
        ready = true;
        await execute(processProfile,ticket);
      } else {
        read(ownerId());
        updatePanel('就绪。仅在本人主页开启①。');
      }
    } catch {
      updatePanel(document.body?.innerText.includes('去APP看更多')?
        '当前是简版主页。请在桌面版点击「我」，或移除本人主页网址中问号及其后内容再打开。':
        '未能识别登录账号或存储，请检查本人主页及扩展权限');
    }
    finally { ready = true; }
  }
  boot();
})();
