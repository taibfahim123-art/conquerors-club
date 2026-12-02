/* Conquerors' Club (কনকিউরস ক্লাব) — Manikganj
 * Report engine: turns the daily bKash Excel reports into one month snapshot.
 * Runs in the browser (admin.html) and in Node (tests). No network, no DOM.
 *
 * Input for each workbook: { sheetName: rows[][] }  (SheetJS sheet_to_json with header:1)
 */

export const KPI_KEYS = ['t', 'r', 'vo', 'c', 'u', 'a'];

/* ---------- small helpers ---------- */
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const up = s => clean(s).toUpperCase();
export function num(x) {
  if (x == null || x === '') return 0;
  if (typeof x === 'number') return isFinite(x) ? x : 0;
  const n = Number(String(x).replace(/[, ]/g, ''));
  return isFinite(n) ? n : 0;
}
export function wallet(w) {
  let d = String(w ?? '').replace(/[০-৯]/g, c => '০১২৩৪৫৬৭৮৯'.indexOf(c)).replace(/\D/g, '');
  if (d.startsWith('880') && d.length === 13) d = d.slice(2);
  if (d.length === 10) d = '0' + d;
  return d;
}
function isoDate(x) {
  if (x instanceof Date) { // SheetJS dates can land a few seconds before midnight; nudge before reading the day
    const t = new Date(x.getTime() + 30 * 60e3);
    return new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())).toISOString().slice(0, 10);
  }
  if (typeof x === 'number') { // Excel serial date
    return new Date(Math.round((x - 25569) * 864e5)).toISOString().slice(0, 10);
  }
  const s = clean(x);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(s);
  return isNaN(d) ? null : isoDate(d);
}

/* Find a header row (within first 5 rows) that contains every required column name. */
function table(rows, required) {
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const hdr = (rows[i] || []).map(h => up(h));
    if (required.every(r => hdr.includes(up(r)))) {
      const idx = {};
      hdr.forEach((h, j) => { if (h && !(h in idx)) idx[h] = j; });
      const get = (row, name) => row[idx[up(name)]];
      return { rows: rows.slice(i + 1).filter(r => r && r.some(c => c != null && c !== '')), get, idx };
    }
  }
  return null;
}
function findSheet(wb, required) {
  for (const [name, rows] of Object.entries(wb)) {
    const t = table(rows, required);
    if (t) return { name, ...t };
  }
  return null;
}

/* ---------- report detection ---------- */
const SIGNATURES = {
  target: ['DSO ID', 'RA', 'Transaction', 'Registration'],
  trx: ['TRX DATE', 'RA Wallet', 'Agent Wallet', 'MTD CI AMT', 'MTD CO AMT'],
  acq: ['RA Wallet', 'Agent Wallet', 'MTD Registration'],
  ubp: ['Agent Wallet', 'Total Target', 'MTD', 'LMTD'],
  a2m: ['AG_WLT', 'BILLER_WALLET', 'TRX_AMT'],
  d2c: ['MA', 'D2C_TRX_AMOUNT'],
  sav: ['ASSIST_AG_WLT', 'NEW_CUSTOMER_STATUS'],
  live: ['Check In (Y/N)', 'Agent Wallet'],
};
export const REPORT_LABELS = {
  target: 'RA/DSO/DSS Target (uploader)',
  trx: 'Daily Transaction Report (Agent wise)',
  acq: 'Daily Acquisition Report (Agent wise)',
  ubp: 'Assisted Bill Pay (Agent wise)',
  a2m: 'A2M Report',
  d2c: 'D2C Report',
  sav: 'Savings Referral Report',
  live: 'Live Agent Service Report (not used in scoring)',
};
export const REQUIRED = ['target', 'trx', 'acq', 'ubp', 'a2m', 'd2c', 'sav'];

export function detect(wb) {
  // Order matters: target before acq/trx, trx before acq (trx also has RA/Agent wallet)
  for (const type of ['target', 'trx', 'sav', 'a2m', 'd2c', 'ubp', 'live', 'acq']) {
    if (findSheet(wb, SIGNATURES[type])) return type;
  }
  return null;
}

/* ---------- build ---------- */
const z = () => ({ trg: 0, ach: 0, lm: 0 });
const zv = () => Object.fromEntries(KPI_KEYS.map(k => [k, z()]));
function addV(into, v) {
  KPI_KEYS.forEach(k => { into[k].trg += v[k].trg; into[k].ach += v[k].ach; into[k].lm += v[k].lm || 0; });
  return into;
}
const r2 = n => Math.round(n * 100) / 100;
function roundV(v) {
  const o = {};
  KPI_KEYS.forEach(k => { o[k] = { trg: r2(v[k].trg), ach: r2(v[k].ach) }; if (v[k].lm) o[k].lm = r2(v[k].lm); });
  return o;
}

/**
 * @param {Object<string, Object>} reports  map type -> workbook ({sheet: rows[][]})
 * @param {Object} [opt] { territory, tmLogin }
 * @returns {{snapshot, people, warnings, stats}}
 */
export function build(reports, opt = {}) {
  const warnings = [];
  const missing = REQUIRED.filter(t => !reports[t]);
  if (missing.length) throw new Error('Missing reports: ' + missing.map(t => REPORT_LABELS[t]).join(', '));

  /* 1. Targets: DSO list (RA sheet) + DSS team targets */
  const tw = reports.target;
  const raT = findSheet(tw, ['DSO ID', 'RA', 'Transaction']);
  const dssT = findSheet(tw, ['DSS ID', 'Transaction']) && Object.entries(tw)
    .map(([name, rows]) => ({ name, t: table(rows, ['DSS ID', 'Transaction']) }))
    .find(x => x.t && !(up('DSO ID') in x.t.idx))?.t;
  if (!raT) throw new Error('Target file: could not find the RA sheet (needs DSO ID, RA, Transaction columns).');

  const dsos = [], byRA = new Map();
  for (const row of raT.rows) {
    const g = n => raT.get(row, n);
    const ra = wallet(g('RA'));
    if (ra.length !== 11) { warnings.push(`Target file: skipped a row with invalid RA wallet "${g('RA')}" (${clean(g('DSO Name'))}).`); continue; }
    if (byRA.has(ra)) { warnings.push(`Target file: duplicate RA ${ra}; kept the first row.`); continue; }
    const dssName = clean(g('DSS Name')), dssId = up(g('DSS ID'));
    const d = {
      ma: wallet(g('MA')), dh: clean(g('Distributor')), dss: dssName, dss_id: dssId,
      vacant: /^VACANT/i.test(dssName),
      name: clean(g('DSO Name')), dso_id: up(g('DSO ID')), wallet: ra,
      v: zv(),
    };
    d.v.t.trg = num(g('Transaction'));
    d.v.r.trg = num(g('Registration'));
    d.v.vo.trg = num(g('Savings New Customer'));
    d.v.u.trg = num(g('Bill Pay'));
    d.v.a.trg = num(g('A2M'));
    dsos.push(d); byRA.set(ra, d);
  }
  if (!dsos.length) throw new Error('Target file has no DSO rows.');

  /* 2. Transaction report: agent→RA map, TRX = MTD Cash-In + Cash-Out amount */
  const trx = findSheet(reports.trx, SIGNATURES.trx);
  const ag2ra = new Map();
  let till = null, tm = '', territory = opt.territory || '';
  const untargeted = new Set();
  for (const row of trx.rows) {
    const g = n => trx.get(row, n);
    const ag = wallet(g('Agent Wallet')), ra = wallet(g('RA Wallet'));
    if (!ag) continue;
    ag2ra.set(ag, ra);
    const dt = isoDate(g('TRX DATE'));
    if (dt && (!till || dt > till)) till = dt;
    if (!tm && g('TM')) tm = clean(g('TM'));
    if (!territory && g('Territory')) territory = clean(g('Territory'));
    const d = byRA.get(ra);
    if (!d) { untargeted.add(ra); continue; }
    d.v.t.ach += num(g('MTD CI AMT')) + num(g('MTD CO AMT'));
  }
  if (!till) throw new Error('Transaction report: no TRX DATE found.');
  if (untargeted.size) warnings.push(`Transaction report: ${untargeted.size} RA wallet(s) have no target row and were left out (${[...untargeted].join(', ')}).`);
  const agentRA = (ag, fallbackRA) => byRA.get(ag2ra.get(wallet(ag))) || (fallbackRA ? byRA.get(wallet(fallbackRA)) : null);

  /* 3. Registration */
  const acq = findSheet(reports.acq, SIGNATURES.acq);
  let miss = 0;
  for (const row of acq.rows) {
    const d = byRA.get(wallet(acq.get(row, 'RA Wallet'))) || agentRA(acq.get(row, 'Agent Wallet'));
    if (!d) { miss++; continue; }
    d.v.r.ach += num(acq.get(row, 'MTD Registration'));
  }
  if (miss) warnings.push(`Acquisition report: ${miss} row(s) could not be matched to a targeted RA.`);

  /* 4. Assisted bill pay (UBP) — MTD count, with LMTD */
  const ubp = findSheet(reports.ubp, SIGNATURES.ubp);
  miss = 0;
  for (const row of ubp.rows) {
    const d = agentRA(ubp.get(row, 'Agent Wallet'));
    if (!d) { miss++; continue; }
    d.v.u.ach += num(ubp.get(row, 'MTD'));
    d.v.u.lm += num(ubp.get(row, 'LMTD'));
  }
  if (miss) warnings.push(`Bill pay report: ${miss} agent(s) not found in the transaction report.`);

  /* 5. A2M amount (agent → RA) */
  const a2m = findSheet(reports.a2m, SIGNATURES.a2m);
  miss = 0;
  for (const row of a2m.rows) {
    const d = agentRA(a2m.get(row, 'AG_WLT'));
    if (!d) { miss++; continue; }
    d.v.a.ach += num(a2m.get(row, 'TRX_AMT'));
  }
  if (miss) warnings.push(`A2M report: ${miss} row(s) not matched to an agent.`);

  /* 6. D2C (distributor level → OM BZP) */
  const d2c = findSheet(reports.d2c, SIGNATURES.d2c);
  const d2cByMA = new Map();
  for (const row of d2c.rows) {
    const ma = wallet(d2c.get(row, 'MA'));
    d2cByMA.set(ma, (d2cByMA.get(ma) || 0) + num(d2c.get(row, 'D2C_TRX_AMOUNT')));
  }

  /* 7. Savings — new-customer accounts (count + instalment volume) */
  const savD = findSheet(reports.sav, SIGNATURES.sav);
  const savMA = findSheet(reports.sav, ['MA Wallet', 'Total New Customer Count Target']);
  miss = 0;
  for (const row of savD.rows) {
    if (up(savD.get(row, 'NEW_CUSTOMER_STATUS')) !== 'Y') continue;
    const d = agentRA(savD.get(row, 'ASSIST_AG_WLT'));
    if (!d) { miss++; continue; }
    d.v.c.ach += 1;
    d.v.vo.ach += num(savD.get(row, 'Instalment Volume')) || num(savD.get(row, 'PRODUCT_AMOUNT'));
  }
  if (miss) warnings.push(`Savings report: ${miss} new-customer account(s) not matched to an agent.`);
  // SAV-CNT target: MA count target split across its DSOs by their savings-volume target
  const cntTargetMA = new Map();
  if (savMA) for (const row of savMA.rows) cntTargetMA.set(wallet(savMA.get(row, 'MA Wallet') || savMA.get(row, 'MA')), num(savMA.get(row, 'Total New Customer Count Target')));
  else warnings.push('Savings report: MA-wise sheet missing, so SAV-CNT targets are 0.');
  const mas = [...new Set(dsos.map(d => d.ma))];
  for (const ma of mas) {
    const L = dsos.filter(d => d.ma === ma);
    const volSum = L.reduce((s, d) => s + d.v.vo.trg, 0);
    const tgt = cntTargetMA.get(ma) || 0;
    L.forEach(d => { d.v.c.trg = volSum ? tgt * d.v.vo.trg / volSum : tgt / L.length; });
  }

  /* 8. Teams (DSS) — targets from DSS sheet when present */
  const dssTarget = new Map();
  if (dssT) for (const row of dssT.rows) {
    const g = n => dssT.get(row, n);
    dssTarget.set(up(g('DSS ID')) + '|' + wallet(g('MA')), {
      t: num(g('Transaction')), r: num(g('Registration')), vo: num(g('Savings New Customer')), u: num(g('Bill Pay')), a: num(g('A2M')),
    });
  }
  const teamMap = new Map();
  for (const d of dsos) {
    const key = d.dss_id + '|' + d.ma;
    if (!teamMap.has(key)) teamMap.set(key, { dh: d.dh, ma: d.ma, dss: d.dss, dss_id: d.dss_id, vacant: d.vacant, n: 0, v: zv() });
    const t = teamMap.get(key); t.n++; addV(t.v, d.v);
  }
  const teams = [...teamMap.values()];
  for (const t of teams) {
    const T = dssTarget.get(t.dss_id + '|' + t.ma);
    if (T) for (const k of ['t', 'r', 'vo', 'u', 'a']) t.v[k].trg = T[k];
  }

  /* 9. Distributors (OM) — OM A2M is BZP = A2M + D2C */
  const dh = mas.map(ma => {
    const L = dsos.filter(d => d.ma === ma);
    const v = L.reduce((acc, d) => addV(acc, d.v), zv());
    v.c.trg = cntTargetMA.get(ma) || v.c.trg;
    v.a.ach += d2cByMA.get(ma) || 0;
    return { name: L[0].dh, ma, d2c: r2(d2cByMA.get(ma) || 0), v };
  });
  const terr = dh.reduce((acc, d) => addV(acc, d.v), zv());

  const snapshot = {
    v: 1,
    territory: territory || 'Manikganj',
    tm,
    month: till.slice(0, 7),
    till,
    updated: new Date().toISOString(),
    ra: dsos.map(d => ({ dh: d.dh, ma: d.ma, dss: d.dss, dss_id: d.dss_id, name: d.name, dso_id: d.dso_id, wallet: d.wallet, v: roundV(d.v) })),
    teams: teams.map(t => ({ dh: t.dh, ma: t.ma, dss: t.dss, dss_id: t.dss_id, vacant: t.vacant, n: t.n, v: roundV(t.v) })),
    dh: dh.map(d => ({ name: d.name, ma: d.ma, d2c: d.d2c, v: roundV(d.v) })),
    terr: roundV(terr),
  };

  /* People who can log in. The server keeps PINs; this list only says who exists. */
  const people = [
    ...dsos.map(d => ({ login_id: d.wallet, role: 'dso', name: d.name, ma: d.ma, dss_id: d.dss_id, dso_id: d.dso_id })),
    ...teams.filter(t => !t.vacant).map(t => ({ login_id: t.dss_id, role: 'dss', name: t.dss, ma: t.ma, dss_id: t.dss_id })),
    ...dh.map(d => ({ login_id: d.ma, role: 'om', name: 'OM · ' + d.name, ma: d.ma })),
    { login_id: opt.tmLogin || 'MANIKGANJ-TM', role: 'tm', name: tm || 'Territory Manager' },
  ];

  const stats = {
    dsos: dsos.length, teams: teams.length, distributors: dh.length, agents: ag2ra.size, till,
    totals: Object.fromEntries(KPI_KEYS.map(k => [k, r2(terr[k].ach)])),
  };
  return { snapshot, people, warnings, stats };
}

/* ---------- scoring (same rules as Gazipur Central) ---------- */
/* [key, basis, weight, cap]  MTD = target prorated to the report date, TTL = full-month target */
const INF = Infinity;
export const LEVELS = {
  dso: [['t', 'MTD', 30, 1.3], ['r', 'MTD', 30, 1.5], ['vo', 'TTL', 10, 2], ['c', 'TTL', 10, 2], ['u', 'MTD', 20, 2]],
  dss: [['t', 'MTD', 30, INF], ['r', 'MTD', 20, INF], ['vo', 'TTL', 10, 1.3], ['c', 'TTL', 10, 2.2], ['u', 'MTD', 25, INF], ['a', 'MTD', 5, 1.1]],
  om: [['t', 'MTD', 30, INF], ['r', 'MTD', 20, INF], ['vo', 'TTL', 5, 1.1], ['c', 'TTL', 5, 1.5], ['u', 'MTD', 20, INF], ['a', 'MTD', 20, INF]],
};
export function monthFrac(till) {
  const y = +till.slice(0, 4), m = +till.slice(5, 7), d = +till.slice(8, 10);
  return d / new Date(y, m, 0).getDate();
}
export function score(v, level, frac) {
  let s = 0, u = 0; const parts = {};
  LEVELS[level].forEach(([k, b, w, cap]) => {
    const x = v[k]; if (!x) return;
    const tg = b === 'MTD' ? x.trg * frac : x.trg;
    const p = tg ? x.ach / tg : 0;
    const pts = w * Math.min(p, cap);
    s += pts; u += w * p; parts[k] = { p, pts, w, cap, b, trg: x.trg, ach: x.ach };
  });
  return { s, parts, u }; // u = uncapped score (used for DSS levels)
}

/* ---------- club levels (same ladder as Gazipur Central) ----------
 * DSS: by uncapped team score. Below 90 = রুকি, then 90/100/110/120/130/135/140.
 * DSO and OM: by rank within their role across the territory, in 8 equal bands
 * (top 1/8 = অ্যাচিভার … bottom 1/8 = রুকি). */
export const RANKS = ['রুকি', 'ফাইটার', 'প্লেমেকার', 'প্রো', 'অল-স্টার', 'চ্যাম্পিয়ন', 'হিরো', 'অ্যাচিভার'];
export const RANK_ICONS = ['🌱', '🥊', '🎯', '⭐', '🌟', '🏆', '🦸', '👑'];
export const DSS_STEPS = [80, 90, 100, 110, 120, 130, 135, 140];
export function levelByScore(u) {
  const met = DSS_STEPS.filter(x => u >= x).length;
  return Math.max(0, met - 1);
}
export function levelByRank(rank, n) {
  if (!n || !rank) return 0;
  return Math.min(7, Math.max(0, Math.ceil(8 * (n - rank + 1) / n) - 1));
}
/** Points needed to reach the next level. list = peers sorted best-first with .score; me = index in list. */
export function nextByRank(list, i) {
  const n = list.length, cur = levelByRank(i + 1, n);
  if (cur >= 7) return null;
  for (let r = i; r >= 1; r--) { // r = rank to reach (1-based); person currently there is list[r-1]
    if (levelByRank(r, n) > cur) return { level: levelByRank(r, n), need: Math.max(0.1, list[r - 1].score - list[i].score + 0.1) };
  }
  return null;
}
export function nextByScore(u) {
  const cur = levelByScore(u);
  if (cur >= 7) return null;
  return { level: cur + 1, need: Math.max(0.1, DSS_STEPS[cur + 1] - u) };
}
