import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=2026120301';

export const store = {
  get(k, s = localStorage) { try { return s.getItem(k); } catch (e) { return null; } },
  set(k, v, s = localStorage) { try { s.setItem(k, v); } catch (e) { /* private mode */ } },
  del(k, s = localStorage) { try { s.removeItem(k); } catch (e) { /* ignore */ } },
};

export class ApiError extends Error {
  constructor(msg, status) { super(msg); this.status = status; }
}

/** Call a Postgres function through Supabase's REST API. */
export async function rpc(fn, args = {}, jwt) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      },
      body: JSON.stringify(args),
    });
  } catch (e) {
    throw new ApiError('network', 0);
  }
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (e) { body = text; }
  if (!res.ok) throw new ApiError((body && (body.message || body.msg)) || res.statusText, res.status);
  return body;
}

/** Supabase Auth email + password sign-in (admin only). */
export async function signIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error_description || body.msg || 'Sign-in failed', res.status);
  return body; // { access_token, refresh_token, expires_in, user }
}

export async function refresh(refresh_token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error_description || 'Session expired', res.status);
  return body;
}

export const configured = !SUPABASE_URL.includes('YOUR_') && !SUPABASE_ANON_KEY.includes('YOUR_');
