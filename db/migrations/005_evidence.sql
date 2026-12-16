-- Verified original documents (append-only). Discovery content stays on events; this is what was actually retrieved
-- from the original publisher, split into addressable passages. One row per verification attempt.
create table if not exists evidence_documents (
  id bigserial primary key,
  env text not null default 'pilot',
  event_id bigint not null references events(id),
  status text not null check (status in ('verified_original','verified_sec','verified_release','generic_link','content_mismatch','unavailable','unverified')),
  reason text not null,
  discovery_url text not null,
  final_url text,
  canonical_url text,
  publisher text,
  title text,
  retrieved_at timestamptz not null default now(),
  content_hash text,
  passages jsonb not null default '[]',
  version text not null,
  corr text not null default ''
);
create index if not exists evidence_documents_event on evidence_documents(env, event_id);
alter table evidence_documents enable row level security;
grant select, insert on evidence_documents to anchorline_worker;
grant usage, select on sequence evidence_documents_id_seq to anchorline_worker;
grant select on evidence_documents to anchorline_web;
drop policy if exists worker_all on evidence_documents;
create policy worker_all on evidence_documents for all to anchorline_worker using (true) with check (true);
drop policy if exists web_read on evidence_documents;
create policy web_read on evidence_documents for select to anchorline_web using (true);
