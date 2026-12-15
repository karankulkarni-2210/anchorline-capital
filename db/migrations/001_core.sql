-- Anchorline Capital core schema. Append-only history; unique keys enforce replay safety.
-- Every row carries env ('pilot' | 'fixture' | 'replay'), created_at (UTC) and a correlation id.

create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now());

create table if not exists sessions (
  session_date date primary key,            -- exchange-local (America/New_York) session key
  open_utc timestamptz not null,
  close_utc timestamptz not null,
  early_close boolean not null default false,
  source jsonb not null,
  fetched_at timestamptz not null default now(),
  env text not null default 'pilot'
);

create table if not exists job_leases (
  name text primary key,
  owner text not null,
  expires_at timestamptz not null,
  heartbeat_at timestamptz not null default now()
);

create table if not exists job_runs (
  id bigserial primary key,
  job_key text not null unique,              -- one logical job => one row => one effect
  kind text not null,
  session_date date,
  status text not null check (status in ('running','done','failed','skipped')),
  attempts int not null default 1,
  owner text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  result jsonb,
  error text,
  env text not null default 'pilot',
  corr text not null
);

create table if not exists heartbeats (
  component text primary key,
  last_ok_at timestamptz,
  last_attempt_at timestamptz not null default now(),
  detail jsonb
);

create table if not exists sources (
  id text primary key,                       -- origin, e.g. 'sec:8-K', 'alpaca:benzinga'
  label text not null,
  kind text not null check (kind in ('primary','reporting')),
  weight numeric(8,6) not null default 1,
  wins int not null default 0,
  losses int not null default 0,
  ties int not null default 0,
  version int not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists events (
  id bigserial primary key,
  env text not null default 'pilot',
  kind text not null check (kind in ('news','sec')),
  external_id text not null,
  source_id text not null references sources(id),
  distributor text,
  url text not null,
  canonical_url text not null,
  title text not null,
  symbols text[] not null default '{}',
  excerpt text,
  content_hash text not null,
  fingerprint text not null,
  published_at timestamptz not null,
  first_seen_at timestamptz not null default now(),
  link_status text not null default 'unchecked' check (link_status in ('unchecked','ok','failed','rot')),
  link_checked_at timestamptz,
  alt_url text,
  raw jsonb,
  corr text not null,
  unique (env, kind, external_id),
  unique (env, canonical_url)
);
create index if not exists events_fp on events(env, fingerprint);

create table if not exists policies (
  id bigserial primary key,
  env text not null default 'pilot',
  version int not null,
  parent_id bigint references policies(id),
  params jsonb not null,
  diff jsonb not null default '[]',
  source_inbox_id bigint,
  received_at timestamptz,
  effective_from timestamptz not null,
  expires_at timestamptz,
  status text not null check (status in ('active','scheduled','superseded','expired')),
  created_at timestamptz not null default now(),
  corr text not null,
  unique (env, version)
);

create table if not exists mail_cursor (
  env text primary key,
  uidvalidity bigint,
  last_uid bigint not null default 0,
  last_poll_at timestamptz,
  last_ok_at timestamptz
);

create table if not exists inbox (
  id bigserial primary key,
  env text not null default 'pilot',
  uidvalidity bigint not null,
  uid bigint not null,
  message_id text not null,
  content_hash text not null,
  from_addr text,
  received_at timestamptz not null,
  auth jsonb not null,
  status text not null check (status in ('new','unrelated','rejected','quarantined','review','scheduled','applied','forbidden')),
  reason text,
  redacted_text text,                         -- newest authored text only, signature/quotes stripped; never public
  parse jsonb,
  policy_id bigint references policies(id),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  corr text not null,
  unique (env, uidvalidity, uid),
  unique (env, message_id)
);

create table if not exists model_calls (
  id bigserial primary key,
  env text not null default 'pilot',
  purpose text not null check (purpose in ('news','policy','probe')),
  cache_key text not null,                    -- hash(content + context + model + prompt version)
  model text not null,
  prompt_version text not null,
  input_hash text not null,
  output jsonb,
  valid boolean not null,
  validation_error text,
  usage jsonb,
  cost_usd numeric(14,8),
  price_version text,
  error text,
  created_at timestamptz not null default now(),
  unique (env, cache_key)
);

create table if not exists decisions (
  id bigserial primary key,
  env text not null default 'pilot',
  event_id bigint references events(id),
  symbol text,
  verdict text not null check (verdict in ('enter','skip','veto')),
  reason_code text not null,
  base_score numeric(8,3),
  source_weight numeric(8,6),
  adjusted_score numeric(8,3),
  shadow_score numeric(8,3),                  -- same input under frozen weight 1
  shadow_verdict text,
  policy_id bigint references policies(id),
  model_call_id bigint references model_calls(id),
  operands jsonb not null default '{}',
  alternatives jsonb not null default '[]',
  decided_at timestamptz not null default now(),
  corr text not null,
  unique (env, event_id, symbol)              -- one decision per catalyst+symbol
);

create table if not exists cycles (
  id bigserial primary key,
  env text not null default 'pilot',
  symbol text not null,
  decision_id bigint references decisions(id),
  source_id text references sources(id),
  status text not null check (status in ('pending','open','reducing','closed','abandoned')),
  opened_at timestamptz,
  closed_at timestamptz,
  first_fill_session date,
  deadline_session date,
  entry_qty numeric(18,6) not null default 0,
  entry_cost numeric(18,6) not null default 0,
  exit_qty numeric(18,6) not null default 0,
  exit_proceeds numeric(18,6) not null default 0,
  fees numeric(18,6) not null default 0,
  realized_pnl numeric(18,6),
  exit_reason text,
  forced_exit boolean not null default false,
  settlement text not null default 'unknown' check (settlement in ('unknown','settled')),
  learned_at timestamptz,
  corr text not null
);
create unique index if not exists one_live_cycle_per_symbol on cycles(env, symbol) where status in ('pending','open','reducing');

create table if not exists reservations (
  id bigserial primary key,
  env text not null default 'pilot',
  decision_id bigint not null references decisions(id),
  symbol text not null,
  qty int not null check (qty >= 1),
  limit_price numeric(18,4) not null,
  amount numeric(18,4) not null,
  status text not null check (status in ('held','released','consumed')),
  operands jsonb not null,
  created_at timestamptz not null default now(),
  corr text not null,
  unique (env, decision_id)
);

create table if not exists orders (
  id bigserial primary key,
  env text not null default 'pilot',
  client_order_id text not null,
  broker_order_id text,
  cycle_id bigint references cycles(id),
  reservation_id bigint references reservations(id),
  symbol text not null,
  side text not null check (side in ('buy','sell')),
  type text not null,
  qty numeric(18,6) not null,
  limit_price numeric(18,4),
  status text not null check (status in ('reserved','submitting','accepted','partial','filled','canceled','expired','rejected','unknown')),
  reason text not null,
  filled_qty numeric(18,6) not null default 0,
  filled_avg_price numeric(18,6),
  ours boolean not null default true,
  submitted_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  raw jsonb,
  corr text not null,
  unique (env, client_order_id)
);
create unique index if not exists orders_broker on orders(env, broker_order_id) where broker_order_id is not null;

create table if not exists fills (
  id bigserial primary key,
  env text not null default 'pilot',
  execution_id text not null,                 -- broker activity id; dedupe key
  broker_order_id text not null,
  symbol text not null,
  side text not null,
  qty numeric(18,6) not null,
  price numeric(18,6) not null,
  filled_at timestamptz not null,
  cycle_id bigint references cycles(id),
  orphan boolean not null default false,
  raw jsonb not null,
  created_at timestamptz not null default now(),
  unique (env, execution_id)
);

create table if not exists snapshots (
  id bigserial primary key,
  env text not null default 'pilot',
  taken_at timestamptz not null default now(),
  session_date date,
  equity numeric(18,4),
  cash numeric(18,4),
  last_equity numeric(18,4),
  positions jsonb not null,
  open_orders jsonb not null,
  account jsonb not null,
  status text not null check (status in ('ok','degraded'))
);

create table if not exists source_updates (
  id bigserial primary key,
  env text not null default 'pilot',
  source_id text not null references sources(id),
  cycle_id bigint not null references cycles(id),
  outcome text not null check (outcome in ('win','loss','tie')),
  prior_weight numeric(8,6) not null,
  new_weight numeric(8,6) not null,
  wins int not null,
  losses int not null,
  sample_size int not null,
  formula_version text not null,
  confounded boolean not null default false,
  effective_at timestamptz not null default now(),
  unique (env, cycle_id)                      -- a duplicate close changes weight once only
);

create table if not exists costs (
  id bigserial primary key,
  env text not null default 'pilot',
  et_date date not null,
  category text not null check (category in ('model','data','email','database','compute','hosting','fixed')),
  item text not null,
  units numeric(20,6),
  unit text,
  unit_price numeric(20,10),
  amount_usd numeric(20,8),                   -- null when unknown; never silently zero
  status text not null check (status in ('actual','estimated','unknown')),
  rate_source text,
  effective_date date,
  evidence text,
  created_at timestamptz not null default now(),
  unique (env, et_date, category, item)
);

create table if not exists reports (
  id bigserial primary key,
  env text not null default 'pilot',
  session_date date not null,
  status_label text not null,
  subject text not null,
  html text not null,
  text_body text not null,
  payload jsonb not null,
  frozen_at timestamptz not null default now(),
  unique (env, session_date)
);

create table if not exists outbox (
  id bigserial primary key,
  env text not null default 'pilot',
  kind text not null check (kind in ('report','alert')),
  dedupe_key text not null,
  report_id bigint references reports(id),
  to_addr text not null,
  subject text not null,
  message_id text not null,
  status text not null check (status in ('pending','sending','accepted','delivered','bounced','failed','unknown','late')),
  attempts int not null default 0,
  provider_response text,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (env, dedupe_key)
);

create table if not exists incidents (
  id bigserial primary key,
  env text not null default 'pilot',
  key text not null,
  severity text not null check (severity in ('info','warn','critical')),
  dependency text,
  message text not null,
  effect text not null,
  freezes_entries boolean not null default false,
  last_good_at timestamptz,
  next_retry_at timestamptz,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  recovery text
);
create unique index if not exists one_open_incident on incidents(env, key) where resolved_at is null;

create table if not exists audit (
  id bigserial primary key,
  env text not null default 'pilot',
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  entity text,
  entity_id text,
  corr text,
  data jsonb
);

-- Immutable history: no updates or deletes on evidence tables.
create or replace function forbid_mutation() returns trigger language plpgsql as $$
begin raise exception 'append-only table %', tg_table_name; end $$;

do $$ declare t text; begin
  foreach t in array array['audit','fills','source_updates','reports','model_calls'] loop
    execute format('drop trigger if exists %I_immutable on %I', t, t);
    execute format('create trigger %I_immutable before update or delete on %I for each row execute function forbid_mutation()', t, t);
  end loop;
end $$;

-- Policies: only status may move forward (active -> superseded/expired, scheduled -> active).
create or replace function policy_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'policies are append-only'; end if;
  if new.params <> old.params or new.version <> old.version or new.effective_from <> old.effective_from then
    raise exception 'policy content is immutable';
  end if;
  return new;
end $$;
drop trigger if exists policies_guard on policies;
create trigger policies_guard before update or delete on policies for each row execute function policy_guard();

insert into sources (id, label, kind) values
  ('sec:edgar', 'SEC EDGAR filing', 'primary'),
  ('alpaca:benzinga', 'Benzinga via Alpaca News', 'reporting')
on conflict do nothing;
