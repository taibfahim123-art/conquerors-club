-- Achievers' Club — Manikganj
-- Run once in Supabase → SQL Editor. Safe to re-run (idempotent).
--
-- Security model
--   * Every table has RLS ON and NO policies, and anon/authenticated have no table grants,
--     so the browser key can never read a table directly.
--   * The public site only calls these SECURITY DEFINER functions:
--       ac_login(login_id, pin)  → session token (PIN checked with bcrypt; 5 wrong tries = 15-min lock)
--       ac_dashboard(token)      → latest month's leaderboard with every wallet number removed
--       ac_change_pin / ac_logout
--   * Admin functions (ac_admin_*) need a Supabase Auth login whose user id is in ac_admins.
--   * PINs are checked against bcrypt hashes; session tokens are stored only as SHA-256 hashes.
--   * PIN vault (added 2026-12-01): a copy of each PIN is kept ENCRYPTED in ac_pin_vault so the admin
--     can see it again. The key lives in Supabase Vault (secret "ac_pin_vault_key"), created
--     automatically; only ac_admin_pin_list() decrypts, and only for a signed-in admin.

create extension if not exists pgcrypto with schema extensions;

-- ───────────────────────── tables ─────────────────────────
create table if not exists public.ac_people (
  login_id     text primary key,            -- DSO: RA wallet · DSS: DSS ID · OM: MA wallet · TM: MANIKGANJ-TM
  role         text not null check (role in ('dso','dss','om','tm')),
  name         text not null,
  ma           text,                         -- distributor (MA wallet) scope
  dss_id       text,
  dso_id       text,
  pin_hash     text not null,
  active       boolean not null default true,
  last_login   timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists public.ac_sessions (
  token_hash  text primary key,
  login_id    text not null references public.ac_people(login_id) on delete cascade,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists ac_sessions_login_idx on public.ac_sessions(login_id);

create table if not exists public.ac_login_guard (    -- throttling, also for IDs that don't exist
  login_id     text primary key,
  failed       int not null default 0,
  locked_until timestamptz
);

create table if not exists public.ac_snapshots (
  month        text primary key check (month ~ '^\d{4}-\d{2}$'),
  till         date not null,
  data         jsonb not null,
  uploaded_at  timestamptz not null default now(),
  uploaded_by  uuid
);

create table if not exists public.ac_teams (            -- optional display names for DSS teams
  dss_id     text primary key,
  team_name  text not null,
  color      text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$')
);

create table if not exists public.ac_admins (
  user_id  uuid primary key,
  email    text
);

create table if not exists public.ac_pin_vault (       -- encrypted copy of each PIN (admin can view)
  login_id    text primary key references public.ac_people(login_id) on delete cascade,
  enc         bytea not null,
  source      text not null,                            -- new | reset | self | restored
  updated_at  timestamptz not null default now()
);

create table if not exists public.ac_vault_keyring (   -- fallback key store, used only if Supabase Vault is unavailable
  id  int primary key check (id = 1),
  k   text not null
);

create table if not exists public.ac_ai_usage (        -- Osthad AI: questions per person per day
  login_id  text not null references public.ac_people(login_id) on delete cascade,
  day       date not null,
  n         int  not null default 0,
  primary key (login_id, day)
);

alter table public.ac_ai_usage      enable row level security;
alter table public.ac_pin_vault     enable row level security;
alter table public.ac_vault_keyring enable row level security;
alter table public.ac_people      enable row level security;
alter table public.ac_sessions    enable row level security;
alter table public.ac_login_guard enable row level security;
alter table public.ac_snapshots   enable row level security;
alter table public.ac_teams       enable row level security;
alter table public.ac_admins      enable row level security;

revoke all on public.ac_people, public.ac_sessions, public.ac_login_guard,
              public.ac_snapshots, public.ac_teams, public.ac_admins,
              public.ac_pin_vault, public.ac_vault_keyring, public.ac_ai_usage
  from anon, authenticated, public;

-- ───────────────────────── helpers ─────────────────────────
create or replace function public.ac_norm_login(p text) returns text
language sql immutable set search_path = public as $$
  select case
    when regexp_replace(coalesce(p,''), '[\s\-+]', '', 'g') ~ '^\d{10,13}$' then
      (select case when length(d) = 13 and d like '880%' then substr(d, 3)
                   when length(d) = 10 then '0' || d
                   else d end
         from (select regexp_replace(p, '\D', '', 'g') as d) x)
    else upper(btrim(coalesce(p,'')))
  end
$$;

create or replace function public.ac_new_pin() returns text
language sql volatile set search_path = public, extensions as $$
  select lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0')
$$;

create or replace function public.ac_hash_token(p text) returns text
language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(coalesce(p,''), 'sha256'), 'hex')
$$;

create or replace function public.ac_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.ac_admins where user_id = auth.uid())
$$;

create or replace function public.ac_require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.ac_is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;
end $$;

-- Resolve a session token to the person (or null).
create or replace function public.ac_session_person(p_token text) returns public.ac_people
language sql stable security definer set search_path = public as $$
  select p.* from public.ac_sessions s
  join public.ac_people p on p.login_id = s.login_id
  where s.token_hash = public.ac_hash_token(p_token) and s.expires_at > now() and p.active
$$;

-- ───────────────────────── PIN vault helpers (internal, never granted) ─────────────────────────
create or replace function public.ac_vault_key() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_k text;
begin
  select k into v_k from public.ac_vault_keyring where id = 1;   -- fallback key, if one was ever made
  if v_k is not null then return v_k; end if;
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_k using 'ac_pin_vault_key';
    if v_k is null then
      execute 'select vault.create_secret($1, $2, $3)'
        using encode(extensions.gen_random_bytes(32), 'hex'), 'ac_pin_vault_key', 'Achievers Club PIN vault key';
      execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_k using 'ac_pin_vault_key';
    end if;
  exception when others then
    v_k := null;                                                -- Supabase Vault not available here
  end;
  if v_k is null then
    insert into public.ac_vault_keyring(id, k) values (1, encode(extensions.gen_random_bytes(32), 'hex'))
    on conflict (id) do nothing;
    select k into v_k from public.ac_vault_keyring where id = 1;
  end if;
  return v_k;
end $$;

create or replace function public.ac_vault_put(p_login text, p_pin text, p_source text) returns void
language plpgsql volatile security definer set search_path = public, extensions as $$
begin
  insert into public.ac_pin_vault(login_id, enc, source, updated_at)
  values (p_login, extensions.pgp_sym_encrypt(p_pin, public.ac_vault_key()), p_source, now())
  on conflict (login_id) do update set enc = excluded.enc, source = excluded.source, updated_at = now();
end $$;

-- ───────────────────────── public RPCs ─────────────────────────
create or replace function public.ac_login(p_login text, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_id    text := public.ac_norm_login(p_login);
  v_g     public.ac_login_guard;
  v_p     public.ac_people;
  v_tok   text;
begin
  if length(v_id) = 0 or length(v_id) > 40 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  insert into public.ac_login_guard(login_id) values (v_id) on conflict do nothing;
  select * into v_g from public.ac_login_guard where login_id = v_id for update;
  if v_g.locked_until is not null and v_g.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked',
      'retry_after', ceil(extract(epoch from v_g.locked_until - now())));
  end if;

  select * into v_p from public.ac_people where login_id = v_id and active;
  if v_p.login_id is null or p_pin is null or p_pin !~ '^\d{4,8}$'
     or extensions.crypt(p_pin, v_p.pin_hash) <> v_p.pin_hash then
    update public.ac_login_guard
       set failed = case when failed + 1 >= 5 then 0 else failed + 1 end,
           locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' else null end
     where login_id = v_id;
    return jsonb_build_object('ok', false, 'error', 'invalid',
      'tries_left', greatest(0, 4 - v_g.failed));
  end if;

  update public.ac_login_guard set failed = 0, locked_until = null where login_id = v_id;
  delete from public.ac_sessions where expires_at < now();
  v_tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.ac_sessions(token_hash, login_id, expires_at)
       values (public.ac_hash_token(v_tok), v_id, now() + interval '30 days');
  update public.ac_people set last_login = now() where login_id = v_id;

  return jsonb_build_object('ok', true, 'token', v_tok, 'role', v_p.role, 'name', v_p.name,
                            'expires_at', now() + interval '30 days');
end $$;

create or replace function public.ac_logout(p_token text) returns void
language sql volatile security definer set search_path = public as $$
  delete from public.ac_sessions where token_hash = public.ac_hash_token(p_token)
$$;

create or replace function public.ac_change_pin(p_token text, p_old text, p_new text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_p public.ac_people := public.ac_session_person(p_token);
begin
  if v_p.login_id is null then return jsonb_build_object('ok', false, 'error', 'session'); end if;
  if extensions.crypt(coalesce(p_old,''), v_p.pin_hash) <> v_p.pin_hash then
    return jsonb_build_object('ok', false, 'error', 'old_pin');
  end if;
  if p_new !~ '^\d{6}$' or p_new in ('000000','111111','123456','654321','222222','999999','121212') then
    return jsonb_build_object('ok', false, 'error', 'weak');
  end if;
  update public.ac_people set pin_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 8)), updated_at = now()
   where login_id = v_p.login_id;
  perform public.ac_vault_put(v_p.login_id, p_new, 'self');
  -- sign out other devices
  delete from public.ac_sessions where login_id = v_p.login_id and token_hash <> public.ac_hash_token(p_token);
  return jsonb_build_object('ok', true);
end $$;

-- Latest snapshot for a signed-in person. All wallet numbers (RA and MA) are removed;
-- people are keyed by DSO ID / DSS ID / distributor name instead.
create or replace function public.ac_dashboard(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_p    public.ac_people := public.ac_session_person(p_token);
  v_s    public.ac_snapshots;
  v_dh   text;
begin
  if v_p.login_id is null then return jsonb_build_object('ok', false, 'error', 'session'); end if;
  select * into v_s from public.ac_snapshots order by till desc, uploaded_at desc limit 1;
  if v_s.month is null then return jsonb_build_object('ok', false, 'error', 'no_data'); end if;

  select e->>'name' into v_dh from jsonb_array_elements(v_s.data->'dh') e where e->>'ma' = v_p.ma limit 1;

  return jsonb_build_object(
    'ok', true,
    'me', jsonb_build_object('role', v_p.role, 'name', v_p.name, 'dh', v_dh,
                             'dss_id', v_p.dss_id, 'dso_id', v_p.dso_id),
    'data', jsonb_build_object(
      'territory', v_s.data->'territory',
      'tm',        v_s.data->'tm',
      'month',     v_s.month,
      'till',      v_s.till,
      'updated',   v_s.uploaded_at,
      'terr',      v_s.data->'terr',
      'ra',    coalesce((select jsonb_agg(e - 'wallet' - 'ma') from jsonb_array_elements(v_s.data->'ra') e), '[]'),
      'teams', coalesce((select jsonb_agg((e - 'ma') || jsonb_build_object(
                                 'team', coalesce(t.team_name, e->>'dss'), 'col', t.color))
                           from jsonb_array_elements(v_s.data->'teams') e
                           left join public.ac_teams t on t.dss_id = e->>'dss_id'), '[]'),
      'dh',    coalesce((select jsonb_agg(e - 'ma') from jsonb_array_elements(v_s.data->'dh') e), '[]')
    ));
end $$;

-- Osthad AI quota. Called by the "osthad" Edge Function before asking the AI (and refund if the AI failed).
-- 25 questions per person per day (Asia/Dhaka); the TM has no limit.
create or replace function public.ac_osthad_take(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_p public.ac_people := public.ac_session_person(p_token);
        v_day date := (now() at time zone 'Asia/Dhaka')::date;
        v_lim int := 25; v_n int;
begin
  if v_p.login_id is null then return jsonb_build_object('ok', false, 'error', 'session'); end if;
  insert into public.ac_ai_usage(login_id, day, n) values (v_p.login_id, v_day, 0) on conflict do nothing;
  select n into v_n from public.ac_ai_usage where login_id = v_p.login_id and day = v_day for update;
  if v_p.role <> 'tm' and v_n >= v_lim then
    return jsonb_build_object('ok', false, 'error', 'limit', 'limit', v_lim);
  end if;
  update public.ac_ai_usage set n = n + 1 where login_id = v_p.login_id and day = v_day;
  delete from public.ac_ai_usage where day < v_day - 40;
  return jsonb_build_object('ok', true, 'role', v_p.role, 'name', v_p.name,
    'left', case when v_p.role = 'tm' then null else v_lim - v_n - 1 end);
end $$;

create or replace function public.ac_osthad_refund(p_token text) returns void
language sql volatile security definer set search_path = public as $$
  update public.ac_ai_usage set n = greatest(0, n - 1)
   where login_id = (public.ac_session_person(p_token)).login_id
     and day = (now() at time zone 'Asia/Dhaka')::date
$$;

-- ───────────────────────── admin RPCs ─────────────────────────
create or replace function public.ac_admin_whoami() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('admin', public.ac_is_admin(), 'user_id', auth.uid())
$$;

-- Store a month snapshot and sync the people list. New people get a PIN, returned ONCE.
create or replace function public.ac_admin_publish(p_snapshot jsonb, p_people jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_month text := p_snapshot->>'month';
  v_till  date := (p_snapshot->>'till')::date;
  v_new   jsonb := '[]';
  v_pin   text;
  v_row   jsonb;
  v_id    text;
  v_deact int := 0;
  v_latest boolean;
begin
  perform public.ac_require_admin();
  if v_month !~ '^\d{4}-\d{2}$' or v_till is null or jsonb_typeof(p_snapshot->'ra') <> 'array'
     or jsonb_array_length(p_snapshot->'ra') = 0 or jsonb_typeof(p_people) <> 'array' then
    raise exception 'snapshot is not in the expected format';
  end if;
  if octet_length(p_snapshot::text) > 2000000 then raise exception 'snapshot too large'; end if;

  insert into public.ac_snapshots(month, till, data, uploaded_at, uploaded_by)
  values (v_month, v_till, p_snapshot, now(), auth.uid())
  on conflict (month) do update set till = excluded.till, data = excluded.data,
                                    uploaded_at = excluded.uploaded_at, uploaded_by = excluded.uploaded_by;

  for v_row in select * from jsonb_array_elements(p_people) loop
    v_id := public.ac_norm_login(v_row->>'login_id');
    if v_id = '' or (v_row->>'role') not in ('dso','dss','om','tm') then continue; end if;
    if exists (select 1 from public.ac_people where login_id = v_id) then
      update public.ac_people set role = v_row->>'role', name = v_row->>'name', ma = v_row->>'ma',
             dss_id = v_row->>'dss_id', dso_id = v_row->>'dso_id', active = true, updated_at = now()
       where login_id = v_id;
    else
      v_pin := public.ac_new_pin();
      insert into public.ac_people(login_id, role, name, ma, dss_id, dso_id, pin_hash)
      values (v_id, v_row->>'role', v_row->>'name', v_row->>'ma', v_row->>'dss_id', v_row->>'dso_id',
              extensions.crypt(v_pin, extensions.gen_salt('bf', 8)));
      perform public.ac_vault_put(v_id, v_pin, 'new');
      v_new := v_new || jsonb_build_object('login_id', v_id, 'role', v_row->>'role', 'name', v_row->>'name', 'pin', v_pin);
    end if;
  end loop;

  -- People who left (not in the newest month's list) lose access. TM is never auto-removed.
  select not exists (select 1 from public.ac_snapshots where till > v_till) into v_latest;
  if v_latest then
    with gone as (
      update public.ac_people p set active = false, updated_at = now()
       where p.active and p.role <> 'tm'
         and not exists (select 1 from jsonb_array_elements(p_people) e
                          where public.ac_norm_login(e->>'login_id') = p.login_id)
      returning login_id)
    select count(*) into v_deact from gone;
    delete from public.ac_sessions s using public.ac_people p
     where s.login_id = p.login_id and not p.active;
  end if;

  return jsonb_build_object('ok', true, 'month', v_month, 'till', v_till,
                            'new_people', v_new, 'deactivated', v_deact);
end $$;

create or replace function public.ac_admin_reset_pin(p_login text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_id text := public.ac_norm_login(p_login); v_pin text := public.ac_new_pin();
begin
  perform public.ac_require_admin();
  update public.ac_people set pin_hash = extensions.crypt(v_pin, extensions.gen_salt('bf', 8)), updated_at = now()
   where login_id = v_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.ac_vault_put(v_id, v_pin, 'reset');
  delete from public.ac_sessions where login_id = v_id;
  delete from public.ac_login_guard where login_id = v_id;
  return jsonb_build_object('ok', true, 'login_id', v_id, 'pin', v_pin);
end $$;

create or replace function public.ac_admin_people() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ac_require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'login_id', p.login_id, 'role', p.role, 'name', p.name, 'active', p.active,
      'last_login', p.last_login,
      'locked', coalesce(g.locked_until > now(), false))
      order by p.role, p.name)
    from public.ac_people p left join public.ac_login_guard g on g.login_id = p.login_id), '[]');
end $$;

create or replace function public.ac_admin_snapshots() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.ac_require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('month', month, 'till', till, 'uploaded_at', uploaded_at,
           'dsos', jsonb_array_length(data->'ra')) order by till desc) from public.ac_snapshots), '[]');
end $$;

create or replace function public.ac_admin_delete_snapshot(p_month text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  perform public.ac_require_admin();
  delete from public.ac_snapshots where month = p_month;
  return jsonb_build_object('ok', found);
end $$;

create or replace function public.ac_admin_teams() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_s public.ac_snapshots;
begin
  perform public.ac_require_admin();
  select * into v_s from public.ac_snapshots order by till desc limit 1;
  return coalesce((select jsonb_agg(jsonb_build_object('dss_id', e->>'dss_id', 'dss', e->>'dss', 'dh', e->>'dh',
           'team_name', t.team_name, 'color', t.color) order by e->>'dh', e->>'dss')
     from jsonb_array_elements(coalesce(v_s.data->'teams', '[]')) e
     left join public.ac_teams t on t.dss_id = e->>'dss_id'), '[]');
end $$;

create or replace function public.ac_admin_set_teams(p_teams jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_row jsonb; n int := 0;
begin
  perform public.ac_require_admin();
  for v_row in select * from jsonb_array_elements(p_teams) loop
    if coalesce(btrim(v_row->>'team_name'), '') = '' then
      delete from public.ac_teams where dss_id = v_row->>'dss_id';
    else
      insert into public.ac_teams(dss_id, team_name, color)
      values (v_row->>'dss_id', left(btrim(v_row->>'team_name'), 40), nullif(v_row->>'color', ''))
      on conflict (dss_id) do update set team_name = excluded.team_name, color = excluded.color;
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'saved', n);
end $$;

-- Everyone with their PIN (decrypted from the vault). Admin only.
create or replace function public.ac_admin_pin_list() returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_k text;
begin
  perform public.ac_require_admin();
  v_k := public.ac_vault_key();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'login_id', p.login_id, 'role', p.role, 'name', p.name, 'active', p.active,
      'last_login', p.last_login,
      'locked', coalesce(g.locked_until > now(), false),
      'pin', case when v.enc is null then null else extensions.pgp_sym_decrypt(v.enc, v_k) end,
      'pin_source', v.source, 'pin_at', v.updated_at)
      order by case p.role when 'tm' then 1 when 'om' then 2 when 'dss' then 3 else 4 end, p.name)
    from public.ac_people p
    left join public.ac_login_guard g on g.login_id = p.login_id
    left join public.ac_pin_vault v on v.login_id = p.login_id), '[]');
end $$;

-- Fill the vault from an old PIN list (CSV/Excel). A PIN is stored only if it matches the
-- person's current PIN, so a wrong or outdated file cannot change anyone's login.
create or replace function public.ac_admin_vault_restore(p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions as $$
declare v_row jsonb; v_id text; v_pin text; v_hash text;
        n_ok int := 0; n_bad int := 0; n_unknown int := 0;
begin
  perform public.ac_require_admin();
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'bad list'; end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_id := public.ac_norm_login(v_row->>'login_id');
    v_pin := btrim(coalesce(v_row->>'pin', ''));
    if v_pin ~ '^\d{1,6}$' then v_pin := lpad(v_pin, 6, '0'); end if;  -- Excel drops leading zeros
    select pin_hash into v_hash from public.ac_people where login_id = v_id;
    if v_hash is null then n_unknown := n_unknown + 1;
    elsif v_pin ~ '^\d{6}$' and extensions.crypt(v_pin, v_hash) = v_hash then
      perform public.ac_vault_put(v_id, v_pin, 'restored'); n_ok := n_ok + 1;
    else n_bad := n_bad + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'restored', n_ok, 'mismatch', n_bad, 'unknown', n_unknown);
end $$;

-- ───────────────────────── function permissions ─────────────────────────
-- Lock every ac_* function first (Supabase grants new functions to anon by default),
-- then open only the ones the site needs. Other functions in this project are untouched.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'ac\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant execute on function public.ac_login(text, text)              to anon, authenticated;
grant execute on function public.ac_logout(text)                   to anon, authenticated;
grant execute on function public.ac_change_pin(text, text, text)   to anon, authenticated;
grant execute on function public.ac_dashboard(text)                to anon, authenticated;
grant execute on function public.ac_osthad_take(text)              to anon, authenticated;
grant execute on function public.ac_osthad_refund(text)            to anon, authenticated;

grant execute on function public.ac_admin_whoami()                 to authenticated;
grant execute on function public.ac_admin_publish(jsonb, jsonb)    to authenticated;
grant execute on function public.ac_admin_reset_pin(text)          to authenticated;
grant execute on function public.ac_admin_people()                 to authenticated;
grant execute on function public.ac_admin_snapshots()              to authenticated;
grant execute on function public.ac_admin_delete_snapshot(text)    to authenticated;
grant execute on function public.ac_admin_teams()                  to authenticated;
grant execute on function public.ac_admin_set_teams(jsonb)         to authenticated;
grant execute on function public.ac_admin_pin_list()               to authenticated;
grant execute on function public.ac_admin_vault_restore(jsonb)     to authenticated;
