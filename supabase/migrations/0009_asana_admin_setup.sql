-- ══════════════════════════════════════════════════════════════════
-- 9-16 IMP · 0009 — Admin-only Asana board integration & secrets
-- ══════════════════════════════════════════════════════════════════

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Restrict asana_connections writes strictly to admin users.
-- Managers and viewers can still read connected boards.
drop policy if exists "asana connections: staff write" on public.asana_connections;
create policy "asana connections: admin write"
  on public.asana_connections for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Extend asana_connections for multi-board & section mapping metadata.
alter table public.asana_connections
  add column if not exists workspace_name text,
  add column if not exists section_map    jsonb not null default '{}'::jsonb;

-- Isolated server-only PAT storage (service_role only — zero browser RLS access).
create table if not exists public.asana_connection_secrets (
  connection_id uuid primary key references public.asana_connections (id) on delete cascade,
  pat_token     text not null,
  updated_by    uuid references public.profiles (id) on delete set null,
  updated_at    timestamptz not null default now()
);

alter table public.asana_connection_secrets enable row level security;
