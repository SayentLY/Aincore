-- Aincore social security policy corrections.
-- Run after 002_social_systems.sql in Supabase SQL Editor.

drop policy if exists "Members read their party" on public.parties;
create policy "Members read their party" on public.parties
for select to authenticated using (
  exists (
    select 1 from public.party_members pm
    where pm.party_id = parties.id and pm.user_id = auth.uid()
  )
);

drop policy if exists "Party members read roster" on public.party_members;
create policy "Party members read roster" on public.party_members
for select to authenticated using (
  exists (
    select 1 from public.party_members mine
    where mine.party_id = party_members.party_id and mine.user_id = auth.uid()
  )
);

drop policy if exists "Authenticated users read general chat" on public.chat_messages;
create policy "Authenticated users read general chat" on public.chat_messages
for select to authenticated using (
  channel = 'general'
  or (
    channel = 'party'
    and exists (
      select 1 from public.party_members pm
      where pm.party_id = chat_messages.party_id and pm.user_id = auth.uid()
    )
  )
);

drop policy if exists "Users send chat as themselves" on public.chat_messages;
create policy "Users send chat as themselves" on public.chat_messages
for insert to authenticated with check (
  sender_id = auth.uid()
  and (
    (channel = 'general' and party_id is null)
    or (
      channel = 'party'
      and exists (
        select 1 from public.party_members pm
        where pm.party_id = chat_messages.party_id and pm.user_id = auth.uid()
      )
    )
  )
);
