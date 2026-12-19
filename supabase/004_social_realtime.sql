-- Enable realtime events for all social state tables.
-- Run once in Supabase SQL Editor after 003_social_policy_fixes.sql.

do $$
declare
  t text;
begin
  foreach t in array array['friend_requests','parties','party_members','party_invites','chat_messages']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
