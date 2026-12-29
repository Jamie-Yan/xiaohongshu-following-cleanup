'use strict';
// Offline analysis of a local JSON export. No browser, GM writes or network.
const fs = require('node:fs');
const { classify } = require('../xhs-following-cleanup.user.js');

function review(input, now = Date.now()) {
  if (!Array.isArray(input) || !input.length || input.length > 5000) throw Error('Invalid row count');
  const seen = new Set();
  return input.map((row, index) => {
    if (!row || typeof row.user_id !== 'string' || !/^[a-f0-9]{24}$/.test(row.user_id) ||
        seen.has(row.user_id) || ['in_following','starred','protected','incomplete','unfollowed','unfollow_failed']
        .some(k => row[k] != null && typeof row[k] !== 'boolean')) throw Error('Invalid row ' + (index+1));
    seen.add(row.user_id);
    const captured = typeof row.captured_at === 'string' ? Date.parse(row.captured_at) : NaN;
    const result = classify(row, now, {
      protected: row.protected === true,
      pending: !!(row.outcome || row.unfollowed || row.unfollow_failed || row.legacy_unfollowed),
      checked: row.protected === false && row.incomplete === false,
      // Only legacy exports lack the list checkpoint. An explicit null invalidates it.
      collected: Object.hasOwn(row,'collected_at') ? row.collected_at : captured
    });
    const utc = result.date_tier === 'unknown' ? '' : new Date(row.latest_note_time).toISOString();
    return {row:index+1, user_id:'id_'+row.user_id, last_utc:utc, ...result};
  });
}
function main([input, output, ...rest]) {
  if (!input || rest.length || (output && !output.endsWith('.csv'))) throw Error('usage');
  const st=fs.statSync(input);
  if (!st.isFile() || st.size > 10*1024*1024) throw Error('size');
  const data=JSON.parse(fs.readFileSync(input,'utf8').replace(/^\uFEFF/,''));
  const now=Date.now();
  const rows=review(data,now);
  if (output) {
    // Only generated numbers, fixed enums, validated hex IDs and UTC dates.
    const head=Object.keys(rows[0]);
    const csv=[head.join(','), ...rows.map(r=>head.map(k=>r[k]).join(','))].join('\n')+'\n';
    fs.writeFileSync(output,'\uFEFF'+csv,{flag:'wx',mode:0o600});
  }
  const counts = key => rows.reduce((a,r)=>{a[r[key]]=(a[r[key]]||0)+1;return a},{});
  const checked=data.filter(r=>Number.isSafeInteger(r.checked_at) &&
    r.checked_at>=Date.UTC(2010,0) && r.checked_at<=now).length;
  const verified=rows.filter(r=>r.date_tier!=='unknown').length;
  const coverage={checked,verified,unknown:rows.length-verified,
    protected:rows.filter(r=>r.tier_reason==='protected').length};
  console.log(JSON.stringify({rows:rows.length,coverage,date_tier:counts('date_tier'),tier:counts('tier'),reason:counts('tier_reason')},null,2));
}
if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch(e) {
    console.error(e.code==='EEXIST'?'Output already exists. Choose a new CSV path.':
      'Use node scripts/review.cjs input.json [new.csv] with a valid local export and a writable destination.');
    process.exitCode=1;
  }
}
module.exports={review};
