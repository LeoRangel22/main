-- A published annual snapshot is separate from the editable base settings.
-- Seed actual prices only in the destination tenant. No changes to proposals.
create table public.event_rate_cards (
  event_year integer primary key check (event_year between 2027 and 9999),
  catalog jsonb not null check (jsonb_typeof(catalog)='array' and jsonb_array_length(catalog)>0),
  privatization jsonb not null check (jsonb_typeof(privatization)='array' and jsonb_array_length(privatization)=7),
  catalog_version integer not null check (catalog_version>0),
  privatization_version integer not null check (privatization_version>0),
  published_at timestamptz not null default now()
);
alter table public.event_rate_cards enable row level security;
revoke all on public.event_rate_cards from public, anon, authenticated, service_role;
grant select on public.event_rate_cards to authenticated;
create policy team_reads_published_event_rates on public.event_rate_cards
  for select to authenticated using ((select public.is_team_member()));
