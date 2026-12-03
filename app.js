import { rpc, store, configured } from './api.js?v=2026120301';
import { openOsthad } from './osthad.js?v=2026120301';
import { LEVELS, score, monthFrac, RANKS, RANK_ICONS, DSS_STEPS, levelByScore, levelByRank, nextByRank, nextByScore } from './engine.js?v=2026120301';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tc = s => String(s ?? '').toLowerCase().replace(/(^|[\s.\-(])([a-z])/g, (m, a, b) => a + b.toUpperCase());
const bn = s => String(s).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[d]);
const nf = n => Math.round(n).toLocaleString('en-IN');
const cr = n => n >= 1e7 ? (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? (n / 1e5).toFixed(1) + ' L' : nf(n);
const pc = x => Math.round(x * 100) + '%';
const tier = s => s >= 100 ? 't1' : s >= 85 ? 't2' : s >= 70 ? 't3' : 't4';
const ini = n => String(n).replace(/^(md\.?|mohammad|muhammad)\s+/i, '').split(/\s+/).filter(Boolean).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const pcCell = x => { const v = Math.round(x * 100); return `<td class="${v >= 100 ? 'hi' : v < 50 ? 'lo' : ''}">${v}%</td>`; };
const MED = ['🥇', '🥈', '🥉'];
const KP = { t: 'TRX', r: 'REG', vo: 'SAV-VOL', c: 'SAV-CNT', u: 'UBP', a: 'A2M' };
const MB = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const TEAM_COLORS = ['#0F6E6F', '#D6135F', '#7A3EB1', '#C25E00', '#1E5BB8', '#2E7D32', '#8A6A00', '#AD1457', '#00796B', '#5D4037', '#3949AB', '#6D7A00'];
const TOKEN = 'acm_token';
const lvB = (i, cls = '') => `<span class="lv l${i} ${cls}">${RANK_ICONS[i]} ${RANKS[i]}</span>`;

/* ───────── boat drawing (nouka baich long-boat) ───────── */
function boat(w = 120, color = '#D6135F', rowers = 7) {
  const h = 26, oars = Array.from({ length: rowers }, (_, i) => {
    const x = 22 + i * ((w - 44) / (rowers - 1));
    return `<line x1="${x}" y1="9" x2="${x - 7}" y2="24" stroke="#F2E6C9" stroke-width="1.6" stroke-linecap="round"/><circle cx="${x}" cy="7.5" r="2.6" fill="#F2E6C9"/>`;
  }).join('');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="M2 12 Q ${w * 0.5} 22 ${w - 2} 8 L ${w - 8} 15 Q ${w * 0.5} 26 10 17 Z" fill="${color}"/><path d="M${w - 2} 8 l6 -6" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>${oars}</svg>`;
}

/* login hero: four lanes, boats glide to their spots once */
(function lanes() {
  const L = [['#D6135F', 78], ['#F2A900', 64], ['#9FD3C7', 70], ['#FFFFFF', 52]];
  $('#lanes').innerHTML = '<div class="finish"></div>' + L.map(([c, x], i) =>
    `<div class="lane"><span class="tag">${bn(i + 1)}</span><div class="boat" style="--x:${x}%">${boat(i === 0 ? 132 : 112, c, i === 0 ? 8 : 7)}</div></div>`).join('');
  requestAnimationFrame(() => requestAnimationFrame(() => $('#lanes').classList.remove('start')));
})();

/* ───────── login ───────── */
const ERR = {
  invalid: 'লগইন আইডি বা পিন মেলেনি। আবার চেষ্টা করুন।',
  locked: s => `অনেকবার ভুল পিন দেওয়া হয়েছে। ${bn(Math.ceil(s / 60))} মিনিট পর আবার চেষ্টা করুন।`,
  network: 'সার্ভারে পৌঁছানো যাচ্ছে না। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।',
};
$('#pin').addEventListener('input', e => { e.target.value = e.target.value.replace(/[০-৯]/g, c => '০১২৩৪৫৬৭৮৯'.indexOf(c)).replace(/\D/g, '').slice(0, 6); });
$('#f').addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('#id').value.trim(), pin = $('#pin').value;
  if (!id) { $('#err').textContent = 'লগইন আইডি লিখুন।'; $('#id').focus(); return; }
  if (!/^\d{6}$/.test(pin)) { $('#err').textContent = '৬ সংখ্যার পিন লিখুন।'; $('#pin').focus(); return; }
  $('#go').disabled = true; $('#err').textContent = '';
  try {
    const r = await rpc('ac_login', { p_login: id, p_pin: pin });
    if (!r.ok) {
      $('#err').textContent = r.error === 'locked' ? ERR.locked(r.retry_after) :
        ERR.invalid + (r.tries_left > 0 && r.tries_left < 3 ? ` আর ${bn(r.tries_left)} বার চেষ্টা করা যাবে।` : '');
      $('#pin').value = ''; $('#pin').focus(); return;
    }
    store.set(TOKEN, r.token);
    $('#pin').value = '';
    await load();
  } catch (err) {
    $('#err').textContent = err.status === 0 ? ERR.network : 'লগ ইন করা যায়নি: ' + err.message;
  } finally { $('#go').disabled = false; }
});

$('#out').addEventListener('click', async () => {
  const t = store.get(TOKEN); store.del(TOKEN);
  if (t) rpc('ac_logout', { p_token: t }).catch(() => {});
  showGate();
});

function showGate(msg) {
  $('#app').hidden = true; $('#state').hidden = true; $('#gate').hidden = false;
  if (msg) $('#err').textContent = msg;
  $('#id').focus();
}
function showState(html) { $('#gate').hidden = true; $('#app').hidden = true; $('#state').hidden = false; $('#state').innerHTML = html; }

/* ───────── data ───────── */
let ME, D, FR, DSO, TEAM, OMS, TERR, DHN;

async function load() {
  const t = store.get(TOKEN);
  if (!t) return showGate();
  let r;
  try { r = await rpc('ac_dashboard', { p_token: t }); }
  catch (err) { return showState(`<h2>ডেটা আনা যায়নি</h2><p class="mut">${err.status === 0 ? ERR.network : esc(err.message)}</p><button class="btn" onclick="location.reload()">আবার চেষ্টা করুন</button>`); }
  if (!r.ok) {
    if (r.error === 'session') { store.del(TOKEN); return showGate('সেশন শেষ হয়েছে। আবার লগ ইন করুন।'); }
    if (r.error === 'no_data') {
      showState(`<h2>এই মাসের ডেটা এখনো আপলোড হয়নি</h2><p class="mut">অ্যাডমিন রিপোর্ট আপলোড করলে এখানে লিডারবোর্ড দেখা যাবে।</p><button class="ghost" id="o2">লগ আউট</button>`);
      $('#o2').onclick = () => $('#out').click();
      return;
    }
  }
  ME = r.me; D = r.data; prepare(); start();
}

function prepare() {
  FR = monthFrac(D.till);
  DSO = D.ra.map(d => ({ ...d, ...(({ s, parts }) => ({ sc: s, parts }))(score(d.v, 'dso', FR)) }));
  DHN = D.dh.map(d => d.name);
  DHN.forEach(dh => DSO.filter(d => d.dh === dh).sort((a, b) => b.sc - a.sc).forEach((d, i) => { d.rk = i + 1; }));
  TERR = [...DSO].sort((a, b) => b.sc - a.sc); TERR.forEach((d, i) => { d.trk = i + 1; d.lv = levelByRank(i + 1, TERR.length); });
  TEAM = D.teams.map((t, i) => { const r = score(t.v, 'dss', FR); return { ...t, s: r.s, u: r.u, lv: levelByScore(r.u), parts: r.parts, col: t.col || TEAM_COLORS[i % TEAM_COLORS.length] }; })
    .sort((a, b) => b.s - a.s);
  TEAM.forEach((t, i) => { t.rk = i + 1; });
  OMS = D.dh.map(d => { const r = score(d.v, 'om', FR); return { ...d, s: r.s, parts: r.parts }; }).sort((a, b) => b.s - a.s);
  OMS.forEach((o, i) => { o.rk = i + 1; o.lv = levelByRank(i + 1, OMS.length); });
}
const meDso = () => ME.role === 'dso' ? DSO.find(d => d.dso_id === ME.dso_id) : null;
const meTeam = () => ME.dss_id ? TEAM.find(t => t.dss_id === ME.dss_id) : null;
const meOm = () => ME.role === 'om' ? OMS.find(o => o.name === ME.dh) : null;

function start() {
  $('#gate').hidden = true; $('#state').hidden = true; $('#app').hidden = false;
  $('#fdh').innerHTML = '<option value="">সব ডিস্ট্রিবিউটর</option>' + DHN.map(d => `<option value="${esc(d)}">${esc(tc(d))}</option>`).join('');
  resetFilters();
  render();
  window.scrollTo(0, 0);
}
function resetFilters() {
  $('#fdh').value = ME.role === 'tm' ? '' : (ME.dh || '');
  fillDss();
  $('#fdss').value = ME.role === 'dss' ? ME.dss_id : '';
}
function fillDss() {
  const dh = $('#fdh').value;
  $('#fdss').innerHTML = '<option value="">সব টিম</option>' + TEAM.filter(t => !dh || t.dh === dh)
    .map(t => `<option value="${esc(t.dss_id)}">${esc(tc(t.team))}</option>`).join('');
}
$('#fdh').addEventListener('change', () => { fillDss(); render(); });
$('#fdss').addEventListener('change', render);
$('#rs').addEventListener('click', () => { resetFilters(); render(); });

function filtered() {
  const dh = $('#fdh').value, dss = $('#fdss').value;
  return DSO.filter(d => (!dh || d.dh === dh) && (!dss || d.dss_id === dss));
}

/* ───────── render ───────── */
function render() { header(); race(); tiles(); champs(); omTable(); teams(); dsoTable(); foot(); }

function header() {
  const sub = { dso: `${tc(meDso()?.dss || '')} টিম, ${tc(ME.dh)}`, dss: `ডিএসএস, ${tc(meTeam()?.team || '')}`, om: `অপারেশন ম্যানেজার, ${tc(ME.dh)}`, tm: `টেরিটরি ম্যানেজার, ${tc(D.territory)}` }[ME.role];
  const name = ME.role === 'om' ? tc(ME.dh) : tc(ME.name);
  $('#who').innerHTML = `<span class="av">${esc(ini(name))}</span><div style="min-width:0"><b>${esc(name)}</b><div class="mut">${esc(sub)}</div></div>`;
  $('#till').textContent = `${MB[+D.month.slice(5) - 1]} ${bn(D.month.slice(0, 4))}, ${bn(+D.till.slice(8, 10))} তারিখ পর্যন্ত`;
}

/* The race panel: your boat on a lane of rivals. Score 100 = finish flag, scale to 140. */
function race() {
  const P = $('#race'); const MAX = 140;
  const pos = s => Math.max(3, Math.min(s, MAX) / MAX * 100);
  let me, rivals, title, rankLine, msg, levelKeys, parts, lv, nx, how;
  const d = meDso(), t = meTeam(), o = meOm();
  if (d) {
    me = d.sc; parts = d.parts; levelKeys = LEVELS.dso;
    rivals = DSO.filter(x => x.dh === d.dh && x !== d).map(x => x.sc);
    const peers = DSO.filter(x => x.dh === d.dh).length, above = DSO.find(x => x.dh === d.dh && x.rk === d.rk - 1);
    title = 'আপনার নৌকা';
    rankLine = `ডিস্ট্রিবিউটরে ${bn(d.rk)}/${bn(peers)}, টেরিটরিতে ${bn(d.trk)}/${bn(DSO.length)}`;
    msg = d.rk === 1 ? 'আপনি ডিস্ট্রিবিউটরে সবার আগে। জায়গাটা ধরে রাখুন।' : `সামনের নৌকা ধরতে আর ${bn((above.sc - d.sc + 0.1).toFixed(1))} পয়েন্ট দরকার।`;
    lv = d.lv; nx = nextByRank(TERR.map(x => ({ score: x.sc })), d.trk - 1);
    how = `টেরিটরির সব ডিএসও-র মধ্যে আপনার র‍্যাংক থেকে লেভেল ঠিক হয়: সেরা ৮ ভাগের ১ ভাগ ${RANKS[7]}, তার পরের ভাগ ${RANKS[6]}, এভাবে নিচে ${RANKS[0]}।`;
  } else if (ME.role === 'dss' && t) {
    me = t.s; parts = t.parts; levelKeys = LEVELS.dss;
    rivals = TEAM.filter(x => x !== t).map(x => x.s);
    title = 'আপনার টিমের নৌকা';
    rankLine = `${bn(TEAM.length)}টি টিমের মধ্যে ${bn(t.rk)} নম্বরে, ${bn(t.n)} জন ডিএসও`;
    const above = TEAM.find(x => x.rk === t.rk - 1);
    msg = t.rk === 1 ? 'আপনার টিম টেরিটরিতে সবার আগে।' : `সামনের টিম ধরতে আর ${bn((above.s - t.s + 0.1).toFixed(1))} পয়েন্ট দরকার।`;
    lv = t.lv; nx = nextByScore(t.u);
    how = `ডিএসএস লেভেল ঠিক হয় টিমের ক্যাপ ছাড়া স্কোর দিয়ে (এখন ${bn(t.u.toFixed(1))}): ${RANKS.map((r, i) => `${r} ${i ? bn(DSS_STEPS[i]) + '+' : bn(DSS_STEPS[1]) + '-এর নিচে'}`).join(', ')}।`;
  } else if (o) {
    me = o.s; parts = o.parts; levelKeys = LEVELS.om;
    rivals = OMS.filter(x => x !== o).map(x => x.s);
    title = 'আপনার ডিস্ট্রিবিউটরের নৌকা';
    rankLine = `${bn(OMS.length)}টি ডিস্ট্রিবিউটরের মধ্যে ${bn(o.rk)} নম্বরে`;
    msg = o.rk === 1 ? 'আপনার ডিস্ট্রিবিউটর টেরিটরিতে সবার আগে।' : 'সামনের ডিস্ট্রিবিউটরকে ধরার সুযোগ এখনো আছে।';
    lv = o.lv; nx = nextByRank(OMS.map(x => ({ score: x.s })), o.rk - 1);
    how = 'ডিস্ট্রিবিউটরদের মধ্যে র‍্যাংক থেকে লেভেল ঠিক হয়।';
  }
  if (me == null) { // TM: whole-territory podium
    const top = TERR.slice(0, 3);
    P.innerHTML = `<div class="head"><div><h2>টেরিটরির সেরা তিন</h2><div class="mut">${bn(DSO.length)} জন ডিএসও, ${bn(TEAM.length)}টি টিম</div></div></div>
      <div class="water">${TERR.map(x => `<span class="rival" style="left:${pos(x.sc)}%"></span>`).join('')}<span class="goal" style="left:${pos(100)}%"><span>১০০</span></span></div>
      <div class="kbars">${top.map((x, i) => `<div class="kb"><div class="r"><b>${MED[i]} ${esc(tc(x.name))}</b><span class="num">${x.sc.toFixed(1)}</span></div><div class="mut" style="font-size:12.5px">${esc(tc(x.dss))}, ${esc(tc(x.dh))}</div></div>`).join('')}</div>`;
    return;
  }
  const bars = levelKeys.map(([k, b, w, cap]) => {
    const x = parts[k]; if (!x) return '';
    return `<div class="kb"><div class="r"><b>${ME.role === 'om' && k === 'a' ? 'BZP' : KP[k]}</b><span class="num">${pc(x.p)}</span></div><div class="meter"><i style="width:${Math.min(x.p, 1) * 100}%"></i></div><div class="r mut" style="margin-top:4px;font-size:12px"><span>${bn(x.pts.toFixed(1))}/${bn(w)} পয়েন্ট</span><span>${b === 'MTD' ? 'আজ পর্যন্ত' : 'পুরো মাস'}</span></div></div>`;
  }).join('');
  const lvLine = `<div class="lvrow">${lvB(lv, 'big')}<span class="mut">লেভেল ${bn(lv + 1)}/৮</span><span class="lvnext">${nx ? `${RANK_ICONS[nx.level]} ${RANKS[nx.level]} হতে আর <b>${bn(nx.need.toFixed(1))}</b> পয়েন্ট` : '👑 সর্বোচ্চ লেভেলে আছেন!'}</span></div>
    <details class="ladder"><summary>লেভেল কীভাবে ঠিক হয়?</summary><p class="mut">${how}</p><div class="steps">${RANKS.map((r, i) => `<span class="${i === lv ? 'on' : i < lv ? 'done' : ''}">${RANK_ICONS[i]} ${r}</span>`).join('')}</div></details>`;
  P.innerHTML = `<div class="head"><div><h2>${title}</h2><div class="mut">${rankLine}</div></div><div class="score num">${me.toFixed(1)}<small>স্কোর</small></div></div>
    ${lvLine}
    <div class="water">${rivals.map(s => `<span class="rival" style="left:${pos(s)}%" title="${s.toFixed(1)}"></span>`).join('')}
      <span class="goal" style="left:${pos(100)}%"><span>লক্ষ্য ১০০</span></span>
      <span class="me" id="meBoat" style="left:3%">${boat(96, '#D6135F', 6)}</span></div>
    <div class="scale"><span>০</span><span>প্রতিটি বিন্দু একজন প্রতিদ্বন্দ্বী</span><span>${bn(MAX)}+</span></div>
    <p class="msg">${msg}</p><p class="mut" style="margin:2px 0 0">নিচের প্রতিটি বিন্দু একজন প্রতিদ্বন্দ্বী।</p>
    <div class="kbars">${bars}</div>`;
  requestAnimationFrame(() => requestAnimationFrame(() => { const b = $('#meBoat'); if (b) b.style.left = pos(me) + '%'; }));
}

function tiles() {
  const dh = $('#fdh').value, dss = $('#fdss').value;
  const v = dss ? TEAM.find(t => t.dss_id === dss)?.v : dh ? D.dh.find(d => d.name === dh).v : D.terr;
  const t = [
    ['লেনদেন (TRX)', cr(v.t.ach), `টার্গেট ${cr(v.t.trg)}, আজ পর্যন্ত ${pc(v.t.ach / (v.t.trg * FR))}`],
    ['রেজিস্ট্রেশন (REG)', nf(v.r.ach), `টার্গেট ${nf(v.r.trg)}, আজ পর্যন্ত ${pc(v.r.ach / (v.r.trg * FR))}`],
    ['বিল পে (UBP)', nf(v.u.ach), `টার্গেট ${nf(v.u.trg)}, আজ পর্যন্ত ${pc(v.u.ach / (v.u.trg * FR))}`, v.u.lm ? v.u.ach / v.u.lm - 1 : null],
    ['সঞ্চয় ভলিউম', nf(v.vo.ach), `মাসের টার্গেট ${nf(v.vo.trg)}, ${pc(v.vo.ach / v.vo.trg)}`],
    ['সঞ্চয় অ্যাকাউন্ট', nf(v.c.ach), `মাসের টার্গেট ${nf(v.c.trg)}, ${pc(v.c.ach / v.c.trg)}`],
  ];
  $('#tiles').innerHTML = t.map(([l, val, s, g]) => `<div class="tile"><div class="l">${l}</div><div class="v num">${val}</div><div class="s num">${s}${g != null ? `<br><span class="${g >= 0 ? 'up' : 'dn'}">${g >= 0 ? '▲' : '▼'} গত মাসের এই সময়ের চেয়ে ${Math.abs(g * 100).toFixed(1)}%</span>` : ''}</div></div>`).join('');
}

function champs() {
  const L = filtered();
  $('#champS').textContent = `${bn(L.length)} জন ডিএসও থেকে`;
  $('#champs').innerHTML = LEVELS.dso.map(([k]) => {
    const b = [...L].sort((a, c) => c.parts[k].p - a.parts[k].p)[0]; if (!b) return '';
    return `<div class="ch"><div><div class="t">${KP[k]}</div><div class="n">${esc(tc(b.name))}</div><div class="mut num">${pc(b.parts[k].p)} অর্জন, ${esc(tc(b.dss))}</div></div></div>`;
  }).join('');
}

function omTable() {
  const keys = LEVELS.om.map(x => x[0]);
  $('#tom').innerHTML = `<thead><tr><th>#</th><th class="l">ডিস্ট্রিবিউটর</th>${keys.map(k => `<th>${k === 'a' ? 'BZP' : KP[k]}</th>`).join('')}<th>স্কোর</th><th class="l">লেভেল</th></tr></thead><tbody>${OMS.map((o, i) =>
    `<tr class="${ME.role === 'om' && o.name === ME.dh ? 'mine' : ''}"><td>${MED[i] || i + 1}</td><td class="l"><b>${esc(tc(o.name))}</b></td>${keys.map(k => pcCell(o.parts[k].p)).join('')}<td><span class="sc ${tier(o.s)}">${o.s.toFixed(1)}</span></td><td class="l">${lvB(o.lv)}</td></tr>`).join('')}</tbody>`;
}

function teams() {
  const dh = $('#fdh').value; const L = TEAM.filter(t => !dh || t.dh === dh);
  $('#teams').innerHTML = L.map(t => {
    const mine = ME.dss_id === t.dss_id;
    return `<div class="team${mine ? ' mine' : ''}" style="--c:${esc(t.col)}"><div class="h"><div style="min-width:0"><b>${esc(tc(t.team))}</b><span class="mut">${t.team !== t.dss ? esc(tc(t.dss)) + ', ' : ''}${bn(t.n)} জন</span></div><span class="rk">${MED[t.rk - 1] || bn(t.rk)}</span></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="mut">টিম স্কোর</span><span class="sc ${tier(t.s)} num">${t.s.toFixed(1)}</span></div>
      <div>${lvB(t.lv)}</div>
      ${['t', 'r', 'u'].map(k => `<div><div style="display:flex;justify-content:space-between;font-size:12.5px"><span>${KP[k]}</span><span class="num">${pc(t.parts[k].p)}</span></div><div class="meter"><i class="${t.parts[k].p >= 1 ? 'full' : ''}" style="width:${Math.min(t.parts[k].p, 1) * 100}%"></i></div></div>`).join('')}</div>`;
  }).join('');
}

function dsoTable() {
  const L = filtered().sort((a, b) => a.dh === b.dh ? a.rk - b.rk : a.dh.localeCompare(b.dh));
  const keys = LEVELS.dso.map(x => x[0]); const me = meDso();
  $('#tdso').innerHTML = `<thead><tr><th>র‍্যাংক</th><th class="l">ডিএসও</th><th class="l">টিম</th>${keys.map(k => `<th>${KP[k]}</th>`).join('')}<th>স্কোর</th><th class="l">লেভেল</th></tr></thead><tbody>${L.map(d =>
    `<tr class="click${d === me ? ' mine' : ''}" tabindex="0" data-id="${esc(d.dso_id)}"><td>${MED[d.rk - 1] || d.rk}</td><td class="l"><div class="nm"><span class="av sm">${esc(ini(d.name))}</span><b>${esc(tc(d.name))}</b></div></td><td class="l mut">${esc(tc(TEAM.find(t => t.dss_id === d.dss_id)?.team || d.dss))}</td>${keys.map(k => pcCell(d.parts[k].p)).join('')}<td><span class="sc ${tier(d.sc)}">${d.sc.toFixed(1)}</span></td><td class="l">${lvB(d.lv)}</td></tr>`).join('')}</tbody>`;
}
function foot() {
  const u = new Date(D.updated);
  $('#foot').textContent = `ডেটা: ${tc(D.territory)} টেরিটরির দৈনিক রিপোর্ট, আপলোড ${bn(u.getDate())}/${bn(u.getMonth() + 1)}। স্কোরিং গাজীপুর সেন্ট্রালের নিয়মে।`;
}

/* ───────── DSO detail sheet ───────── */
function detail(d) {
  const S = $('#sheet');
  const rows = LEVELS.dso.map(([k, b, w]) => { const x = d.parts[k]; const m = k === 't' || k === 'vo'; return `<tr><td><b>${KP[k]}</b><div class="mut">${b === 'MTD' ? 'আজ পর্যন্ত' : 'পুরো মাস'}, ${bn(w)} পয়েন্ট</div></td><td>${m ? cr(x.trg) : nf(x.trg)}</td><td>${m ? cr(x.ach) : nf(x.ach)}</td>${pcCell(x.p)}<td><b>${x.pts.toFixed(1)}</b></td></tr>`; }).join('');
  const need = LEVELS.dso.filter(([k]) => d.parts[k].p < 1).map(([k, b]) => { const x = d.parts[k]; const tg = b === 'MTD' ? x.trg * FR : x.trg; const gap = tg - x.ach; return `<li><b>${KP[k]}</b>: আর <span class="num">${k === 't' || k === 'vo' ? cr(gap) : nf(Math.ceil(gap))}</span> হলে ১০০%</li>`; }).join('');
  S.innerHTML = `<div class="in" role="dialog" aria-modal="true" aria-label="${esc(tc(d.name))}"><div class="bar" style="margin-bottom:14px"><div class="who"><span class="av">${esc(ini(d.name))}</span><div><b>${esc(tc(d.name))}</b><div class="mut">${esc(tc(d.dss))}, ${esc(tc(d.dh))}</div></div></div><button class="ghost" id="cl" type="button">বন্ধ করুন</button></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><span class="sc ${tier(d.sc)}">স্কোর ${d.sc.toFixed(1)}</span><span class="pill">ডিস্ট্রিবিউটর র‍্যাংক ${bn(d.rk)}</span><span class="pill">টেরিটরি র‍্যাংক ${bn(d.trk)}</span>${lvB(d.lv)}</div>
    <div class="scroll"><table><thead><tr><th>KPI</th><th>টার্গেট</th><th>অর্জন</th><th>%</th><th>পয়েন্ট</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${need ? `<h3 style="margin-top:16px;font-size:18px">লক্ষ্য পূরণে বাকি</h3><ul style="margin:8px 0 0;padding-left:20px">${need}</ul>` : '<p>সব KPI-তে ১০০% ছাড়িয়েছে।</p>'}</div>`;
  S.hidden = false; $('#cl').focus();
}
$('#tdso').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) detail(DSO.find(d => d.dso_id === tr.dataset.id)); });
$('#tdso').addEventListener('keydown', e => { if (e.key === 'Enter') { const tr = e.target.closest('tr[data-id]'); if (tr) detail(DSO.find(d => d.dso_id === tr.dataset.id)); } });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.id === 'cl') $('#sheet').hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') $('#sheet').hidden = true; });

/* ───────── ওস্তাদ AI ───────── */
$('#osthadBtn').addEventListener('click', () => openOsthad(() => ({
  ME, D, FR, DSO, TEAM, OMS, TERR, token: store.get(TOKEN), terrParts: score(D.terr, 'om', FR).parts,
})));

/* ───────── change PIN ───────── */
$('#pinBtn').addEventListener('click', () => {
  const S = $('#sheet');
  S.innerHTML = `<div class="in" role="dialog" aria-modal="true" aria-label="পিন বদলান"><form id="pf" novalidate style="display:flex;flex-direction:column;gap:14px;max-width:360px">
    <h2>পিন বদলান</h2>
    <div class="field"><label for="p0">বর্তমান পিন</label><input id="p0" class="inp pin" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password"></div>
    <div class="field"><label for="p1">নতুন ৬ সংখ্যার পিন</label><input id="p1" class="inp pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"><div class="hint">123456 বা 111111-এর মতো সহজ পিন নেওয়া যাবে না।</div></div>
    <div class="field"><label for="p2">নতুন পিন আবার লিখুন</label><input id="p2" class="inp pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password"></div>
    <div class="err" id="perr" role="alert"></div>
    <div style="display:flex;gap:8px"><button class="btn" type="submit">পিন সংরক্ষণ করুন</button><button class="ghost" type="button" id="cl">বাতিল</button></div></form></div>`;
  S.hidden = false; $('#p0').focus();
  $('#pf').addEventListener('submit', async e => {
    e.preventDefault();
    const [a, b, c] = ['#p0', '#p1', '#p2'].map(s => $(s).value.trim());
    if (!/^\d{6}$/.test(b)) { $('#perr').textContent = 'নতুন পিন ৬ সংখ্যার হতে হবে।'; return; }
    if (b !== c) { $('#perr').textContent = 'দুইবার লেখা নতুন পিন মেলেনি।'; return; }
    try {
      const r = await rpc('ac_change_pin', { p_token: store.get(TOKEN), p_old: a, p_new: b });
      if (r.ok) { S.innerHTML = `<div class="in"><h2>পিন বদলানো হয়েছে</h2><p class="mut">অন্য সব ডিভাইস থেকে লগ আউট করা হয়েছে।</p><button class="btn" id="cl">ঠিক আছে</button></div>`; $('#cl').focus(); }
      else $('#perr').textContent = { old_pin: 'বর্তমান পিন মেলেনি।', weak: 'এই পিনটি খুব সহজ। অন্য একটি দিন।', session: 'সেশন শেষ। আবার লগ ইন করুন।' }[r.error] || 'পিন বদলানো যায়নি।';
    } catch (err) { $('#perr').textContent = err.status === 0 ? ERR.network : err.message; }
  });
});

/* ───────── boot ───────── */
if (!configured) showState('<h2>সেটআপ বাকি</h2><p class="mut">config.js-এ Supabase URL ও publishable key দিন।</p>');
else if (store.get(TOKEN)) load(); else showGate();
