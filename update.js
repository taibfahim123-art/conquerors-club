/* Conquerors' Club (কনকিউরস ক্লাব) — Manikganj: auto update.
 * Every page carries <meta name="ac-build">. We regularly ask for version.json (and a fresh copy
 * of this page). If either changed, show a banner and reload into the new version.
 *  - field pages: reload by themselves, but never while someone is typing; max 3 reloads per session
 *  - admin page (data-update="ask"): only show a banner with a button, never reload on its own
 */
const BUILD = document.querySelector('meta[name="ac-build"]')?.content || '';
const MODE = document.querySelector('script[data-update]')?.dataset.update || 'auto';
const KEY = 'ac_reloads';
const MAX_RELOADS = 3;
let baseHash = null, busy = false, pending = false;

function ss(k, v) {
  try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; }
}
async function sha(text) {
  if (!crypto.subtle) return String(text.length);
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(b)].slice(0, 10).map(x => x.toString(16).padStart(2, '0')).join('');
}
function typing() {
  const a = document.activeElement;
  if (!a) return false;
  if (a.isContentEditable) return true;
  return (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.type !== 'button' && !!a.value;
}
function banner(text, btn) {
  let b = document.getElementById('acUpd');
  if (!b) { b = document.createElement('div'); b.id = 'acUpd'; b.className = 'upd'; b.setAttribute('role', 'status'); document.body.appendChild(b); }
  b.innerHTML = '';
  b.append(document.createTextNode(text));
  if (btn) { const x = document.createElement('button'); x.type = 'button'; x.textContent = btn.label; x.onclick = btn.onClick; b.append(x); }
}
function freshUrl(build) {
  const u = new URL(location.href);
  u.searchParams.delete('chk');
  u.searchParams.set('v', String(build));
  return u.href;
}
function apply(build) {
  if (pending) return;
  pending = true;
  if (MODE === 'ask') {
    banner('✨ সাইটের নতুন ভার্সন এসেছে।', { label: 'রিফ্রেশ করুন', onClick: () => location.replace(freshUrl(build)) });
    return;
  }
  const n = +(ss(KEY) || 0);
  if (n >= MAX_RELOADS) return; // something is half-uploaded; stop instead of looping
  banner('✨ নতুন আপডেট এসেছে — আপডেট হচ্ছে…');
  const go = () => {
    if (typing() || document.querySelector('.sheet:not([hidden]) form')) { setTimeout(go, 1500); return; }
    ss(KEY, String(n + 1));
    location.replace(freshUrl(build));
  };
  setTimeout(go, 1200);
}
async function check() {
  if (busy || pending || !navigator.onLine) return;
  busy = true;
  try {
    let next = null;
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const v = r.ok ? await r.json().catch(() => null) : null;
    if (v && v.build && BUILD && String(v.build) !== BUILD) next = v.build;
    else if (v && String(v.build) === BUILD) ss(KEY, '0'); // up to date: allow future updates again
    if (!next) { // safety net: the page itself changed even if version.json was forgotten
      const h = await fetch(location.pathname + '?chk=' + Date.now(), { cache: 'no-store' });
      if (h.ok) {
        const x = await sha(await h.text());
        if (baseHash === null) baseHash = x;
        else if (x !== baseHash) next = (v && v.build) || Date.now();
      }
    }
    if (next) apply(next);
  } catch (e) { /* offline or blocked: try again later */ } finally { busy = false; }
}

setTimeout(check, 4000);
setInterval(check, 120000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
addEventListener('online', check);
addEventListener('focus', check);
export { check, BUILD };
