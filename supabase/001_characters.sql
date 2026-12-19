-- Aincore: account-owned character storage
-- Run this script in Supabase Dashboard -> SQL Editor -> New query.

create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  character_name text not null check (char_length(character_name) between 2 and 20),
  character_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.characters enable row level security;

drop policy if exists "Users can read their own character" on public.characters;
create policy "Users can read their own character"
  on public.characters for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can create their own character" on public.characters;
create policy "Users can create their own character"
  on public.characters for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own character" on public.characters;
create policy "Users can update their own character"
  on public.characters for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own character" on public.characters;
create policy "Users can delete their own character"
  on public.characters for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.set_character_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_character_updated_at on public.characters;
create trigger set_character_updated_at
  before update on public.characters
  for each row execute procedure public.set_character_updated_at();

grant select, insert, update, delete on public.characters to authenticated;
