-- Adds the "Unusual activity" incidents table for an already-deployed project (see schema.sql,
-- which already has this folded in for a fresh install). Run once in the SQL Editor.
create table if not exists public.incidents (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('explosion', 'unexploded_ordnance', 'chemical_release', 'hazmat', 'pipeline_rupture', 'train_derailment', 'industrial_fire', 'water_system_failure', 'radiological', 'military_operation', 'other')),
  title         text not null check (char_length(title) between 1 and 140),
  description   text not null default '' check (char_length(description) <= 2000),
  source_url    text,
  severity      text not null default 'warning' check (severity in ('info', 'watch', 'warning')),
  lng           double precision not null check (lng between -107.0 and -93.3),
  lat           double precision not null check (lat between 25.5 and 36.8),
  started_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now()
);
create index if not exists incidents_active_idx on public.incidents (expires_at);

alter table public.incidents enable row level security;
drop policy if exists "read active incidents" on public.incidents;
create policy "read active incidents" on public.incidents for select to anon, authenticated using (expires_at > now());
grant select on public.incidents to anon, authenticated;

create or replace function public.incidents_cleanup() returns void
language sql security definer set search_path = public as $$
  delete from public.incidents where expires_at < now() - interval '7 days';
$$;
