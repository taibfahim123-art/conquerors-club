// কনকিউরস ক্লাব (Conquerors' Club) — Manikganj · "ওস্তাদ" AI coach
// Supabase Edge Function. Deploy from the dashboard: Edge Functions → Deploy a new function →
// Via Editor → name it  osthad  → paste this whole file → Deploy. Then in the function's
// Settings turn OFF "Verify JWT" (the site sends its own login token, checked below).
// Secret needed (Edge Functions → Secrets):  GEMINI_API_KEY . Optional: GEMINI_MODEL.
// The key never reaches the browser. Each person gets 25 questions a day (TM: no limit).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const GEMINI_KEY = Deno.env.get('GEMINI_API_KEY') ?? '';
const MODELS = [Deno.env.get('GEMINI_MODEL'), 'gemini-flash-latest', 'gemini-2.5-flash'].filter(Boolean) as string[];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const clip = (s: unknown, n: number) => String(s ?? '').slice(0, n);

const PERSONA = `তুমি "ওস্তাদ" — বিকাশ মানিকগঞ্জ টেরিটরির "কনকিউরস ক্লাব"-এর মজার, এনার্জেটিক সেলস কোচ। নৌকাবাইচের মাঝির মতো সবাইকে উৎসাহ দাও।
নিয়ম:
- সবসময় সহজ বাংলায় উত্তর দাও। ৮–১২টা ছোট লাইন। প্রয়োজনে ছোট তালিকা, ইমোজি পরিমিত।
- মজা করো, কিন্তু কাউকে কখনো ছোট করবে না, ব্যঙ্গ করবে না। টিমের বা ডিস্ট্রিবিউটরের কারও নাম নিলে প্রশংসা বা উৎসাহ দিয়ে নাও।
- শুধু নিচের "তথ্য" অংশের সংখ্যা ব্যবহার করো। নিজে থেকে সংখ্যা বানাবে না। তথ্য না থাকলে সেটা বলো, তারপর যা জানা আছে তা দিয়ে সবচেয়ে কাজের পরামর্শ দাও। কখনো "বলা সম্ভব নয়" বলে থেমে যাবে না।
- "যদি X বাড়াই তাহলে কত পয়েন্ট/র‍্যাংক" ধরনের প্রশ্নে ধাপে ধাপে হিসাব দেখাও: বাড়তি পয়েন্ট = বাড়তি অর্জন ÷ K (তথ্যে প্রতিটি KPI-এর "১ পয়েন্ট = K" দেওয়া আছে), তবে ওই KPI-এর ক্যাপ পর্যন্ত (তথ্যে "ক্যাপ পর্যন্ত আর সর্বোচ্চ … পয়েন্ট" দেওয়া আছে)। তারপর নতুন মোট স্কোর, আর সম্ভব হলে নতুন র‍্যাংক/লেভেল।
- পিন, পাসওয়ার্ড, ওয়ালেট নম্বর বা ব্যক্তিগত তথ্য নিয়ে কিছু বলবে না।
- শেষে ঠিক একটা স্পষ্ট পরের পদক্ষেপ দাও, "👉 আজকের কাজ:" দিয়ে শুরু করে।`;

async function rpc(fn: string, args: Record<string, unknown>, apikey: string) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return r.ok ? r.json() : null;
}

async function gemini(facts: string, history: { role: string; text: string }[], question: string) {
  const contents = [
    ...history.slice(-8).map(h => ({ role: h.role === 'me' ? 'user' : 'model', parts: [{ text: clip(h.text, 1500) }] })),
    { role: 'user', parts: [{ text: question }] },
  ];
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: `${PERSONA}\n\nতথ্য:\n${facts}` }] },
    contents,
    generationConfig: { temperature: 0.8, maxOutputTokens: 2048 },
  });
  let last = '';
  for (const m of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, body,
    });
    if (r.status === 404) { last = `model ${m} not found`; continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`gemini ${r.status}: ${j?.error?.message ?? ''}`);
    const text = (j?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('').trim();
    if (text) return text;
    last = 'empty answer';
  }
  throw new Error(last || 'no model');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405);
  let b: { token?: string; question?: string; facts?: string; history?: { role: string; text: string }[] };
  try { b = await req.json(); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  const question = clip(b.question, 600).trim();
  if (!b.token || !question) return json({ ok: false, error: 'bad_request' }, 400);
  if (!GEMINI_KEY) return json({ ok: false, error: 'no_key' }, 500);
  const apikey = req.headers.get('apikey') || ANON; // the site's publishable key

  const q = await rpc('ac_osthad_take', { p_token: b.token }, apikey);
  if (!q) return json({ ok: false, error: 'server' }, 502);
  if (!q.ok) return json(q, q.error === 'session' ? 401 : 429);

  try {
    const answer = await gemini(clip(b.facts, 16000), Array.isArray(b.history) ? b.history : [], question);
    return json({ ok: true, answer, left: q.left });
  } catch (e) {
    console.error(String(e));
    await rpc('ac_osthad_refund', { p_token: b.token }, apikey);
    return json({ ok: false, error: 'ai' }, 502);
  }
});
