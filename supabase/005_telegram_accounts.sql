-- Aincore: Telegram account linking
-- Run in Supabase Dashboard -> SQL Editor.

create table if not exists public.telegram_accounts (
  telegram_id text primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  telegram_username text,
  created_at timestamptz not null default now()
);

alter table public.telegram_accounts enable row level security;

-- No client-side access. Only the Edge Function using the service role may read/write this table.
revoke all on table public.telegram_accounts from anon, authenticated;
grant all on table public.telegram_accounts to service_role;
