import { rpc, signIn, refresh, store, ApiError } from './api.js';
import { detect, build, REPORT_LABELS, REQUIRED, score, monthFrac } from './engine.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Math.round(n).toLocaleString('en-IN');
const S = sessionStorage;
const ROLE = { dso: 'ডিএসও', dss: 'ডিএসএস', om: 'ওএম', tm: 'টিএম' };

/* ───────── auth ───────── */
let session = JSON.parse(store.get('acm_admin', S) || 'null');
function saveSession(s) { session = s ? { access_token: s.access_token, refresh_token: s.refresh_token, exp: Date.now() + (s.expires_in || 3600) * 1000, email: s.user?.email } : null; s ? store.set('acm_admin', JSON.stringify(session), S) : store.del('acm_admin', S); }
async function jwt() {
  if (!session) throw new ApiError('signed out', 401);
  if (Date.now() > session.exp - 60e3) {
    try { const s = await refresh(session.refresh_token); s.user = s.user || { email: session.email }; saveSession(s); }
    catch (e) { saveSession(null); showSignin('সেশন শেষ হয়েছে। আবার সাইন ইন করুন।'); throw e; }
  }
  return session.access_token;
}
const arpc = async (fn, args) => rpc(fn, args, await jwt());

function showSignin(msg) { $('#signin').hidden = false; $('#main').hidden = true; $('#out').hidden = true; $('#serr').textContent = msg || ''; }
async function enter() {
  try {
    const w = await arpc('ac_admin_whoami');
    if (!w.admin) { saveSession(null); return showSignin('এই অ্যাকাউন্টটি অ্যাডমিন তালিকায় নেই। README-র ধাপ ৪ দেখুন।'); }
  } catch (e) { return showSignin(e.status === 0 ? 'Supabase-এ পৌঁছানো যাচ্ছে না।' : e.message); }
  $('#signin').hidden = true; $('#main').hidden = false; $('#out').hidden = false;
}
$('#sf').addEventListener('submit', async e => {
  e.preventDefault(); $('#sbtn').disabled = true; $('#serr').textContent = '';
  try { const s = await signIn($('#em').value.trim(), $('#pw').value); saveSession(s); $('#pw').value = ''; await enter(); }
  catch (err) { $('#serr').textContent = err.status === 0 ? 'Supabase-এ পৌঁছানো যাচ্ছে না।' : 'ইমেইল বা পাসওয়ার্ড মেলেনি।'; }
  finally { $('#sbtn').disabled = false; }
});
$('#out').addEventListener('click', () => { saveSession(null); showSignin(); });

/* ───────── tabs ───────── */
document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
  ['up', 'people', 'teams', 'months'].forEach(t => { $('#t-' + t).hidden = t !== b.dataset.tab; });
  ({ people: loadPeople, teams: loadTeams, months: loadMonths })[b.dataset.tab]?.();
}));

/* ───────── upload ───────── */
const reports = {}; const names = {};
let built = null;
function renderChecks() {
  const all = [...REQUIRED, 'live'];
  $('#checks').innerHTML = all.map(t => `<li><span class="${reports[t] ? 'ok' : 'no'}">${reports[t] ? '✓' : '○'}</span><span>${esc(REPORT_LABELS[t])}${names[t] ? `<br><span class="mut">${esc(names[t])}</span>` : t === 'live' ? ' <span class="mut">(ঐচ্ছিক)</span>' : ''}</span></li>`).join('');
  $('#check').disabled = !REQUIRED.every(t => reports[t]);
}
async function addFiles(list) {
  const unknown = [];
  for (const f of list) {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
      const o = {}; wb.SheetNames.forEach(n => { o[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }); });
      const t = detect(o);
      if (t) { reports[t] = o; names[t] = f.name; } else unknown.push(f.name);
    } catch (e) { unknown.push(f.name + ' (খোলা যায়নি)'); }
  }
  renderChecks();
  $('#preview').hidden = !unknown.length; $('#result').hidden = true;
  if (unknown.length) $('#preview').innerHTML = `<div class="warn">এই ফাইলগুলো চেনা যায়নি, তাই বাদ দেওয়া হয়েছে: ${unknown.map(esc).join(', ')}</div>`;
}
$('#files').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));
$('#clear').addEventListener('click', () => { Object.keys(reports).forEach(k => { delete reports[k]; delete names[k]; }); built = null; renderChecks(); $('#preview').hidden = true; $('#result').hidden = true; });

$('#check').addEventListener('click', () => {
  const P = $('#preview'); P.hidden = false; $('#result').hidden = true;
  try { built = build(reports); }
  catch (e) { built = null; P.innerHTML = `<div class="warn"><b>যাচাই ব্যর্থ:</b> ${esc(e.message)}</div>`; return; }
  const { snapshot: s, stats: st, warnings, people } = built;
  const fr = monthFrac(s.till);
  const top = s.ra.map(d => ({ d, sc: score(d.v, 'dso', fr).s })).sort((a, b) => b.sc - a.sc).slice(0, 5);
  const T = st.totals;
  P.innerHTML = `<h2>যাচাই হয়েছে: ${esc(s.month)}, ${esc(s.till)} পর্যন্ত</h2>
    <p class="mut">${st.dsos} জন ডিএসও, ${st.teams}টি টিম, ${st.distributors}টি ডিস্ট্রিবিউটর, ${nf(st.agents)} এজেন্ট। ${people.length} জনের লগইন থাকবে।</p>
    <div class="tiles" style="margin:12px 0">
      ${[['TRX', (T.t / 1e7).toFixed(2) + ' Cr'], ['REG', nf(T.r)], ['UBP', nf(T.u)], ['সঞ্চয় ভলিউম', nf(T.vo)], ['সঞ্চয় অ্যাকাউন্ট', nf(T.c)], ['BZP (A2M+D2C)', (T.a / 1e5).toFixed(1) + ' L']]
        .map(([l, v]) => `<div class="tile"><div class="l">${l}</div><div class="v num">${v}</div></div>`).join('')}
    </div>
    ${warnings.length ? `<div class="warn" style="margin-bottom:12px">${warnings.map(esc).join('<br>')}</div>` : ''}
    <h3 style="font-size:17px;margin:8px 0">সেরা ৫ ডিএসও (মিলিয়ে দেখুন)</h3>
    <div class="scroll"><table><thead><tr><th>#</th><th class="l">ডিএসও</th><th class="l">ডিএসএস</th><th>স্কোর</th></tr></thead><tbody>${top.map((x, i) => `<tr><td>${i + 1}</td><td class="l">${esc(x.d.name)}</td><td class="l mut">${esc(x.d.dss)}</td><td>${x.sc.toFixed(1)}</td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="margin-top:16px"><button class="btn" id="publish">লিডারবোর্ডে প্রকাশ করুন</button><span class="mut">${esc(s.month)} মাসের আগের আপলোড থাকলে সেটি বদলে যাবে।</span></div>`;
  $('#publish').addEventListener('click', publish);
});

async function publish() {
  const b = $('#publish'); b.disabled = true; b.textContent = 'প্রকাশ হচ্ছে…';
  const R = $('#result');
  try {
    const r = await arpc('ac_admin_publish', { p_snapshot: built.snapshot, p_people: built.people });
    R.hidden = false;
    R.innerHTML = `<div class="good"><b>প্রকাশিত হয়েছে।</b> ${esc(r.month)}, ${esc(r.till)} পর্যন্ত। ${r.deactivated ? `${r.deactivated} জনের লগইন বন্ধ করা হয়েছে (এই মাসের তালিকায় নেই)।` : ''}</div>` +
      (r.new_people.length ? pinTable(r.new_people, 'নতুন লগইন ও পিন') : '<p class="mut">নতুন কোনো লগইন তৈরি হয়নি; সবার আগের পিনই চলবে।</p>');
    wirePinCsv(r.new_people);
    b.textContent = 'প্রকাশিত';
  } catch (e) {
    b.disabled = false; b.textContent = 'লিডারবোর্ডে প্রকাশ করুন';
    R.hidden = false; R.innerHTML = `<div class="warn">প্রকাশ করা যায়নি: ${esc(e.message)}</div>`;
  }
}
function pinTable(list, title) {
  return `<h3 style="font-size:17px;margin:14px 0 6px">${title}</h3>
    <div class="warn" style="margin-bottom:10px">পিনগুলো শুধু এখনই দেখা যাবে। CSV নামিয়ে নিন এবং প্রত্যেককে আলাদাভাবে নিজের পিন দিন। ফাইলটি কোনো গ্রুপে শেয়ার করবেন না।</div>
    <button class="btn" id="csv">পিনের CSV নামান</button>
    <div class="scroll" style="margin-top:10px;max-height:420px"><table><thead><tr><th class="l">লগইন আইডি</th><th class="l">নাম</th><th class="l">ভূমিকা</th><th class="l">পিন</th></tr></thead><tbody>${list.map(p => `<tr><td class="l">${esc(p.login_id)}</td><td class="l">${esc(p.name)}</td><td class="l">${ROLE[p.role]}</td><td class="l pinv">${esc(p.pin)}</td></tr>`).join('')}</tbody></table></div>`;
}
function wirePinCsv(list) {
  const b = $('#csv'); if (!b) return;
  b.addEventListener('click', () => {
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const csv = '﻿' + ['Login ID,Name,Role,PIN', ...list.map(p => [q(p.login_id), q(p.name), q(p.role.toUpperCase()), q(p.pin)].join(','))].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `achievers-club-manikganj-pins-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
}

/* ───────── people ───────── */
let PEOPLE = [];
async function loadPeople() {
  $('#ptab').innerHTML = '<tbody><tr><td class="l mut">লোড হচ্ছে…</td></tr></tbody>';
  try { PEOPLE = await arpc('ac_admin_people'); paintPeople(); }
  catch (e) { $('#ptab').innerHTML = `<tbody><tr><td class="l">${esc(e.message)}</td></tr></tbody>`; }
}
function paintPeople() {
  const q = $('#q').value.trim().toLowerCase();
  const L = PEOPLE.filter(p => !q || p.name.toLowerCase().includes(q) || p.login_id.toLowerCase().includes(q));
  $('#ptab').innerHTML = `<thead><tr><th class="l">নাম</th><th class="l">লগইন আইডি</th><th class="l">ভূমিকা</th><th class="l">অবস্থা</th><th class="l">শেষ লগইন</th><th></th></tr></thead><tbody>${L.map(p =>
    `<tr><td class="l">${esc(p.name)}</td><td class="l">${esc(p.login_id)}</td><td class="l">${ROLE[p.role]}</td><td class="l">${!p.active ? '<span class="lo">বন্ধ</span>' : p.locked ? '<span class="lo">সাময়িক লক</span>' : 'সক্রিয়'}</td><td class="l mut">${p.last_login ? new Date(p.last_login).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' }) : 'কখনো না'}</td><td><button class="ghost" data-reset="${esc(p.login_id)}">নতুন পিন দিন</button></td></tr>`).join('') || '<tr><td class="l mut" colspan="6">কেউ মেলেনি।</td></tr>'}</tbody>`;
}
$('#q').addEventListener('input', paintPeople);
$('#ptab').addEventListener('click', async e => {
  const id = e.target.closest('[data-reset]')?.dataset.reset; if (!id) return;
  const p = PEOPLE.find(x => x.login_id === id);
  try {
    const r = await arpc('ac_admin_reset_pin', { p_login: id });
    $('#pmsg').innerHTML = r.ok ? `<div class="good" style="margin-bottom:12px"><b>${esc(p.name)}</b> (${esc(id)})-এর নতুন পিন: <span class="pinv">${esc(r.pin)}</span>. পুরোনো পিন ও সব সেশন বাতিল হয়েছে।</div>` : `<div class="warn">পিন বদলানো যায়নি।</div>`;
    loadPeople();
  } catch (err) { $('#pmsg').innerHTML = `<div class="warn">${esc(err.message)}</div>`; }
});

/* ───────── teams ───────── */
let TEAMS = [];
async function loadTeams() {
  try { TEAMS = await arpc('ac_admin_teams'); }
  catch (e) { $('#ttab').innerHTML = `<tbody><tr><td class="l">${esc(e.message)}</td></tr></tbody>`; return; }
  $('#ttab').innerHTML = `<thead><tr><th class="l">ডিস্ট্রিবিউটর</th><th class="l">ডিএসএস</th><th class="l">টিমের নাম</th><th class="l">রং</th></tr></thead><tbody>${TEAMS.map((t, i) =>
    `<tr><td class="l mut">${esc(t.dh)}</td><td class="l">${esc(t.dss)}</td><td class="l"><input type="text" maxlength="40" data-i="${i}" data-f="team_name" value="${esc(t.team_name || '')}" placeholder="${esc(t.dss)}" aria-label="${esc(t.dss)} টিমের নাম"></td><td class="l"><input type="color" data-i="${i}" data-f="color" value="${esc(t.color || '#0F6E6F')}" aria-label="${esc(t.dss)} টিমের রং"></td></tr>`).join('') || '<tr><td class="l mut" colspan="4">আগে একটি মাসের রিপোর্ট প্রকাশ করুন।</td></tr>'}</tbody>`;
}
$('#saveTeams').addEventListener('click', async () => {
  document.querySelectorAll('#ttab input').forEach(inp => { TEAMS[+inp.dataset.i][inp.dataset.f] = inp.value; });
  try { const r = await arpc('ac_admin_set_teams', { p_teams: TEAMS.map(t => ({ dss_id: t.dss_id, team_name: t.team_name || '', color: t.color || '' })) }); $('#tmsg').innerHTML = `<div class="good" style="margin-bottom:12px">${r.saved}টি টিম সংরক্ষিত হয়েছে।</div>`; }
  catch (e) { $('#tmsg').innerHTML = `<div class="warn">${esc(e.message)}</div>`; }
});

/* ───────── months ───────── */
async function loadMonths() {
  let L; try { L = await arpc('ac_admin_snapshots'); } catch (e) { $('#mtab').innerHTML = `<tbody><tr><td class="l">${esc(e.message)}</td></tr></tbody>`; return; }
  $('#mtab').innerHTML = `<thead><tr><th class="l">মাস</th><th class="l">যে তারিখ পর্যন্ত</th><th>ডিএসও</th><th class="l">আপলোড</th><th></th></tr></thead><tbody>${L.map(m =>
    `<tr><td class="l"><b>${esc(m.month)}</b></td><td class="l">${esc(m.till)}</td><td>${m.dsos}</td><td class="l mut">${new Date(m.uploaded_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}</td><td><button class="ghost" data-del="${esc(m.month)}">মুছে ফেলুন</button></td></tr>`).join('') || '<tr><td class="l mut" colspan="5">এখনো কিছু আপলোড হয়নি।</td></tr>'}</tbody>`;
}
$('#mtab').addEventListener('click', async e => {
  const m = e.target.closest('[data-del]')?.dataset.del; if (!m) return;
  const b = e.target.closest('button');
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = `${m} মুছতে আবার চাপুন`; return; }
  try { await arpc('ac_admin_delete_snapshot', { p_month: m }); loadMonths(); } catch (err) { b.textContent = err.message; }
});

renderChecks();
if (session) enter(); else showSignin();
