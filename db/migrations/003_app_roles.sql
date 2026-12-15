-- Least-privilege application roles. Created NOLOGIN here; scripts/setup-db.ts generates passwords locally
-- and only a SCRAM verifier is sent to the database (ALTER ROLE ... LOGIN PASSWORD '<verifier>').
--   anchorline_worker: DML on pilot tables, no DDL, no superuser.
--   anchorline_web:    SELECT on the tables the dashboard reads; inbox/outbox status columns only (no mail text,
--                      addresses or provider responses); no model_calls, audit, leases or mail cursor.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anchorline_worker') then create role anchorline_worker nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anchorline_web') then create role anchorline_web nologin; end if;
end $$;

grant usage on schema public to anchorline_worker, anchorline_web;
grant select, insert, update, delete on all tables in schema public to anchorline_worker;
grant usage, select on all sequences in schema public to anchorline_worker;
alter default privileges in schema public grant select, insert, update, delete on tables to anchorline_worker;
alter default privileges in schema public grant usage, select on sequences to anchorline_worker;

grant select on sessions, sources, events, decisions, policies, cycles, reservations, orders, fills, snapshots,
  source_updates, costs, reports, incidents, heartbeats to anchorline_web;
grant select (id, env, status, received_at, policy_id) on inbox to anchorline_web;
grant select (id, env, report_id, status, attempts, accepted_at) on outbox to anchorline_web;

-- RLS is on for every table (002). Policies admit only these roles; anon/authenticated still have none.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations' loop
    execute format('drop policy if exists worker_all on public.%I', t);
    execute format('create policy worker_all on public.%I for all to anchorline_worker using (true) with check (true)', t);
  end loop;
  for t in select unnest(array['sessions','sources','events','decisions','policies','cycles','reservations','orders','fills','snapshots','source_updates','costs','reports','incidents','heartbeats','inbox','outbox']) loop
    execute format('drop policy if exists web_read on public.%I', t);
    execute format('create policy web_read on public.%I for select to anchorline_web using (true)', t);
  end loop;
end $$;
