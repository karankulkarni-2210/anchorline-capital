-- The worker must see which migrations ran (RLS hid schema_migrations from it, so it reported 0). Read-only.
grant select on schema_migrations to anchorline_worker;
drop policy if exists worker_read on schema_migrations;
create policy worker_read on schema_migrations for select to anchorline_worker using (true);
