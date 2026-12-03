/* কনকিউরস ক্লাব — "ওস্তাদ" AI coach (browser side).
 * Builds a plain-text "facts" sheet from the leaderboard the person can already see, and sends it with the
 * question to the Supabase Edge Function "osthad", which holds the Gemini key. No wallet numbers are in here. */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=2026120301';
import { LEVELS, RANKS, DSS_STEPS, nextByRank, nextByScore } from './engine.js?v=2026120301';

const KP = { t: 'TRX (লেনদেন, টাকা)', r: 'REG (রেজিস্ট্রেশন, সংখ্যা)', vo: 'SAV-VOL (সঞ্চয় ভলিউম, টাকা)', c: 'SAV-CNT (সঞ্চয় অ্যাকাউন্ট, সংখ্যা)', u: 'UBP (বিল পে, সংখ্যা)', a: 'A2M (টাকা)' };
const ROLE = { dso: 'ডিএসও', dss: 'ডিএসএস (টিম)', om: 'ওএম (ডিস্ট্রিবিউটর)' };
const MAXF = 15500;
const r1 = n => (Math.round(n * 10) / 10).toString();
const nf = n => Math.round(n).toLocaleString('en-IN');
const pc = p => Math.round(p * 100) + '%';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tc = s => String(s ?? '').toLowerCase().replace(/(^|[\s.\-(])([a-z])/g, (m, a, b) => a + b.toUpperCase());

/* ── facts ── */
function rulesFacts(X) {
  const capTxt = c => (c === Infinity ? 'ক্যাপ নেই' : `ক্যাপ ${c * 100}%`);
  const roleLines = ['dso', 'dss', 'om'].map(role => `${ROLE[role]}: ` + LEVELS[role].map(([k, b, w, cap]) =>
    `${k === 'a' && role === 'om' ? 'BZP (A2M+D2C, টাকা)' : KP[k]} ওজন ${w}, ${capTxt(cap)}, ${b === 'MTD' ? 'আজ পর্যন্ত টার্গেট (MTD)' : 'পুরো মাসের টার্গেট (TTL)'}`).join('; '));
  return [
    '## নিয়ম',
    'স্কোর = প্রতিটি KPI-র যোগফল; KPI পয়েন্ট = ওজন × min(অর্জন ÷ টার্গেট, ক্যাপ)।',
    `MTD টার্গেট = মাসের টার্গেট × (রিপোর্টের দিন ÷ মাসের মোট দিন) = মাসের টার্গেট × ${r1(X.FR * 100)}%। মাস যত এগোয়, MTD টার্গেট তত বাড়ে; মাস শেষে পুরো টার্গেট।`,
    'TTL টার্গেট = পুরো মাসের টার্গেট।',
    '"১ পয়েন্ট = K" মানে ক্যাপে পৌঁছানোর আগে ওই KPI-তে K পরিমাণ বাড়তি অর্জন করলে ১ পয়েন্ট বাড়ে।',
    ...roleLines,
    `লেভেল (নিচ থেকে): ${RANKS.join(' → ')}।`,
    `ডিএসএস লেভেল: টিমের ক্যাপ ছাড়া স্কোর দিয়ে — ${RANKS.map((r, i) => `${r} ${i ? DSS_STEPS[i] + '+' : DSS_STEPS[1] + '-এর নিচে'}`).join(', ')}।`,
    'ডিএসও ও ওএম লেভেল: টেরিটরিতে নিজের ভূমিকার সবার মধ্যে র‍্যাংক দিয়ে, ৮ ভাগে (সেরা ১/৮ অ্যাচিভার … নিচের ১/৮ রুকি)।',
  ].join('\n');
}

function recLines(X, label, rec, role) {
  const L = [`## ${label}`];
  LEVELS[role].forEach(([k, b, w, cap]) => {
    const x = rec.parts[k]; if (!x) return;
    const tg = b === 'MTD' ? x.trg * X.FR : x.trg;
    const money = k === 't' || k === 'vo' || k === 'a';
    const f = money ? nf : n => nf(Math.ceil(n));
    const K = tg / w;
    let line = `${role === 'om' && k === 'a' ? 'BZP (A2M+D2C, টাকা)' : KP[k]}: মাসের টার্গেট ${nf(x.trg)}, আজ পর্যন্ত টার্গেট ${nf(tg)}, অর্জন ${nf(x.ach)} (${pc(x.p)}), পয়েন্ট ${r1(x.pts)}/${w}, ১ পয়েন্ট = ${money ? nf(K) : r1(K)}`;
    if (x.p < 1) line += `, ১০০% করতে আর ${f(tg - x.ach)}`;
    if (cap !== Infinity) {
      const room = w * cap - x.pts;
      line += room > 0.05 ? `, ক্যাপ ${cap * 100}% পর্যন্ত আর সর্বোচ্চ ${r1(room)} পয়েন্ট (আর ${f(cap * tg - x.ach)} অর্জনে)` : ', ক্যাপে পৌঁছে গেছে (এই KPI-তে আর পয়েন্ট বাড়বে না)';
    } else line += ', ক্যাপ নেই';
    L.push(line);
  });
  return L.join('\n');
}
const SHORT = { t: 'TRX', r: 'REG', vo: 'SAV-VOL', c: 'SAV-CNT', u: 'UBP', a: 'A2M' };
const weakest = rec => Object.entries(rec.parts).sort((a, b) => a[1].p - b[1].p)[0];
const dsoLine = (d, X) => { const w = weakest(d); return `${tc(d.name)} (${tc(d.dss)}): স্কোর ${r1(d.sc)}, ডিস্ট্রিবিউটরে ${d.rk}, টেরিটরিতে ${d.trk}, লেভেল ${RANKS[d.lv]}, দুর্বল KPI ${w ? SHORT[w[0]] + ' ' + pc(w[1].p) : '-'}`; };
const lvLine = (lv, nx) => `লেভেল: ${RANKS[lv]} (${lv + 1}/৮)। ` + (nx ? `পরের লেভেল ${RANKS[nx.level]} পেতে আর ${r1(nx.need)} পয়েন্ট।` : 'সর্বোচ্চ লেভেলে আছে।');

export function buildFacts(X) {
  const { ME, D, FR, DSO, TEAM, OMS, TERR } = X;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
  const dim = new Date(+D.till.slice(0, 4), +D.till.slice(5, 7), 0).getDate();
  const head = [
    '## তারিখ',
    `আজ ${today}। রিপোর্ট ${D.till} পর্যন্ত (মাসের ${+D.till.slice(8, 10)} দিন গেছে, মাসে ${dim} দিন, বাকি ${dim - +D.till.slice(8, 10)} দিন)।`,
    `প্রশ্নকর্তা: ${tc(ME.role === 'om' ? 'OM · ' + ME.dh : ME.name)}, ভূমিকা ${{ dso: 'ডিএসও', dss: 'ডিএসএস', om: 'ওএম', tm: 'টেরিটরি ম্যানেজার' }[ME.role]}${ME.dh ? ', ডিস্ট্রিবিউটর ' + tc(ME.dh) : ''}।`,
  ].join('\n');
  const parts = [head, rulesFacts(X)];
  if (ME.role === 'dso') {
    const d = DSO.find(x => x.dso_id === ME.dso_id);
    if (d) {
      const peers = DSO.filter(x => x.dh === d.dh).sort((a, b) => a.rk - b.rk);
      const above = peers.find(x => x.rk === d.rk - 1);
      parts.push(`## আমার অবস্থা\nস্কোর ${r1(d.sc)}। ডিস্ট্রিবিউটরে ${d.rk}/${peers.length}, টেরিটরিতে ${d.trk}/${TERR.length}। ${above ? `ঠিক সামনে ${tc(above.name)} (${r1(above.sc)}), ধরতে আর ${r1(above.sc - d.sc + 0.1)} পয়েন্ট।` : 'ডিস্ট্রিবিউটরে সবার আগে।'}\n${lvLine(d.lv, nextByRank(TERR.map(x => ({ score: x.sc })), d.trk - 1))}`);
      parts.push(recLines(X, 'আমার KPI', d, 'dso'));
      const t = TEAM.find(x => x.dss_id === d.dss_id);
      if (t) parts.push(`## আমার টিম\n${tc(t.team)}: টিম স্কোর ${r1(t.s)}, ${TEAM.length}টি টিমের মধ্যে ${t.rk}।\nটিমের ডিএসও:\n` + DSO.filter(x => x.dss_id === d.dss_id).sort((a, b) => b.sc - a.sc).map(x => dsoLine(x, X)).join('\n'));
      parts.push('## ডিস্ট্রিবিউটরের সেরা ৩\n' + peers.slice(0, 3).map(x => dsoLine(x, X)).join('\n'));
    }
  } else if (ME.role === 'dss') {
    const t = TEAM.find(x => x.dss_id === ME.dss_id);
    if (t) {
      const above = TEAM.find(x => x.rk === t.rk - 1);
      parts.push(`## আমার টিম\n${tc(t.team)}: টিম স্কোর ${r1(t.s)} (ক্যাপ ছাড়া ${r1(t.u)}), ${TEAM.length}টি টিমের মধ্যে ${t.rk}। ${above ? `সামনের টিম ${tc(above.team)} (${r1(above.s)}), ধরতে আর ${r1(above.s - t.s + 0.1)} পয়েন্ট।` : 'টেরিটরিতে সবার আগে।'}\n${lvLine(t.lv, nextByScore(t.u))}`);
      parts.push(recLines(X, 'টিমের KPI (ডিএসএস নিয়মে)', t, 'dss'));
      parts.push('## আমার টিমের ডিএসও (স্কোর অনুযায়ী)\n' + DSO.filter(x => x.dss_id === t.dss_id).sort((a, b) => b.sc - a.sc).map(x => dsoLine(x, X)).join('\n'));
      parts.push('## সব টিম\n' + TEAM.map(x => `${x.rk}. ${tc(x.team)} (${tc(x.dh)}): ${r1(x.s)}, ${RANKS[x.lv]}`).join('\n'));
    }
  } else if (ME.role === 'om') {
    const o = OMS.find(x => x.name === ME.dh);
    if (o) {
      parts.push(`## আমার ডিস্ট্রিবিউটর\n${tc(o.name)}: স্কোর ${r1(o.s)}, ${OMS.length}টির মধ্যে ${o.rk}। ${lvLine(o.lv, nextByRank(OMS.map(x => ({ score: x.s })), o.rk - 1))}\nসব ডিস্ট্রিবিউটর: ${OMS.map(x => `${x.rk}. ${tc(x.name)} ${r1(x.s)}`).join('; ')}`);
      parts.push(recLines(X, 'ডিস্ট্রিবিউটরের KPI (ওএম নিয়মে)', o, 'om'));
      parts.push('## আমার টিমগুলো\n' + TEAM.filter(x => x.dh === o.name).map(x => `${tc(x.team)}: ${r1(x.s)}, টেরিটরিতে ${x.rk}, ${RANKS[x.lv]}`).join('\n'));
      const L = DSO.filter(x => x.dh === o.name).sort((a, b) => a.rk - b.rk);
      parts.push('## ডিএসও (সেরা ৮)\n' + L.slice(0, 8).map(x => dsoLine(x, X)).join('\n'));
      parts.push('## ডিএসও (পিছিয়ে থাকা ৮)\n' + L.slice(-8).map(x => dsoLine(x, X)).join('\n'));
    }
  } else {
    parts.push(recLines(X, 'পুরো টেরিটরির KPI (ওএম নিয়মে হিসাব)', { parts: X.terrParts }, 'om'));
    parts.push('## ডিস্ট্রিবিউটর\n' + OMS.map(x => `${x.rk}. ${tc(x.name)}: ${r1(x.s)}, ${RANKS[x.lv]}`).join('\n'));
    parts.push('## টিম\n' + TEAM.map(x => `${x.rk}. ${tc(x.team)} (${tc(x.dh)}): ${r1(x.s)}, ${RANKS[x.lv]}`).join('\n'));
    parts.push('## ডিএসও (সেরা ১০)\n' + TERR.slice(0, 10).map(x => dsoLine(x, X)).join('\n'));
    parts.push('## ডিএসও (পিছিয়ে থাকা ১০)\n' + TERR.slice(-10).map(x => dsoLine(x, X)).join('\n'));
  }
  let out = parts.join('\n\n');
  if (out.length > MAXF) out = out.slice(0, MAXF) + '\n…(বাকি তথ্য বাদ)';
  return out;
}

/* ── chat UI ── */
const HIST = [];
const CHIPS = ['আমার স্কোর বাড়াতে আজ কী করব?', 'পরের লেভেলে যেতে কী লাগবে?', 'REG আর ২০টা বাড়ালে স্কোর কত হবে?', 'সামনের জনকে ধরতে কোন KPI সবচেয়ে সহজ?'];
let LEFT = null;

function bubble(role, text) {
  return `<div class="ob ${role}">${esc(text).replace(/\n/g, '<br>')}</div>`;
}
function paint() {
  const box = document.querySelector('#olog'); if (!box) return;
  box.innerHTML = (HIST.length ? HIST.map(h => bubble(h.role, h.text)).join('') :
    bubble('ai', 'আসসালামু আলাইকুম! আমি ওস্তাদ 🧑‍🏫 — আপনার নৌকা কীভাবে আরও জোরে চালানো যায়, জিজ্ঞেস করুন। "REG ২০টা বাড়ালে কত পয়েন্ট?" এরকম হিসাবও করে দেব।'));
  box.scrollTop = box.scrollHeight;
  const l = document.querySelector('#oleft');
  if (l) l.textContent = LEFT == null ? '' : `আজ আর ${String(LEFT).replace(/\d/g, d => '০১২৩৪৫৬৭৮৯'[d])}টা প্রশ্ন করা যাবে`;
}

const ERR = {
  limit: 'আজকের প্রশ্নের কোটা শেষ 😅 কাল আবার ওস্তাদ হাজির!',
  session: 'সেশন শেষ হয়েছে। আবার লগ ইন করুন।',
  no_key: 'ওস্তাদ এখনো চালু হয়নি। টেরিটরি ম্যানেজারকে জানান।',
  missing: 'ওস্তাদ এখনো চালু হয়নি। টেরিটরি ম্যানেজারকে জানান।',
  ai: 'ওস্তাদ এই মুহূর্তে একটু ব্যস্ত। এক মিনিট পর আবার চেষ্টা করুন।',
  network: 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না।',
};

async function ask(question, getCtx) {
  const ctx = getCtx();
  HIST.push({ role: 'me', text: question });
  HIST.push({ role: 'ai', text: '…ভাবছি 🤔' }); paint();
  const btn = document.querySelector('#osend'); if (btn) btn.disabled = true;
  let msg;
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/osthad`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: ctx.token, question, facts: buildFacts(ctx), history: HIST.slice(0, -2).slice(-8) }),
    });
    const j = await r.json().catch(() => ({}));
    if (j.ok) { msg = j.answer; LEFT = j.left ?? null; }
    else msg = ERR[j.error] || (r.status === 404 ? ERR.missing : ERR.ai);
  } catch (e) { msg = ERR.network; }
  HIST[HIST.length - 1] = { role: 'ai', text: msg };
  if (btn) btn.disabled = false;
  paint();
}

export function openOsthad(getCtx) {
  const S = document.querySelector('#sheet');
  S.innerHTML = `<div class="in osthad" role="dialog" aria-modal="true" aria-label="ওস্তাদ">
    <div class="bar" style="margin-bottom:10px"><div class="who"><span class="av">🧑‍🏫</span><div><b>ওস্তাদ</b><div class="mut">আপনার ডেটা জানা মজার কোচ</div></div></div><button class="ghost" id="cl" type="button">বন্ধ করুন</button></div>
    <div id="olog" class="olog" aria-live="polite"></div>
    <div class="chips">${CHIPS.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('')}</div>
    <form id="of" class="oform" novalidate><input id="oq" class="inp" maxlength="600" placeholder="প্রশ্ন লিখুন…" autocomplete="off"><button class="btn" id="osend" type="submit">পাঠান</button></form>
    <div class="mut" id="oleft" style="font-size:12.5px;margin-top:6px"></div></div>`;
  S.hidden = false;
  paint();
  S.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => ask(c.textContent, getCtx)));
  S.querySelector('#of').addEventListener('submit', e => {
    e.preventDefault();
    const q = S.querySelector('#oq').value.trim(); if (!q) return;
    S.querySelector('#oq').value = ''; ask(q, getCtx);
  });
  S.querySelector('#oq').focus();
}
