-- Aincore: cross-account social systems
-- Run once in Supabase Dashboard -> SQL Editor -> New query.
-- Uses the existing public.characters table and authenticated user IDs.

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (sender_id <> receiver_id)
);
create unique index if not exists friend_requests_one_pending_pair
  on public.friend_requests (least(sender_id, receiver_id), greatest(sender_id, receiver_id))
  where status = 'pending';
create index if not exists friend_requests_receiver_status
  on public.friend_requests(receiver_id, status, created_at desc);
create index if not exists friend_requests_sender_status
  on public.friend_requests(sender_id, status, created_at desc);

create table if not exists public.parties (
  id uuid primary key default gen_random_uuid(),
  leader_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.party_members (
  party_id uuid not null references public.parties(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (party_id, user_id)
);
create index if not exists party_members_user on public.party_members(user_id);
create table if not exists public.party_invites (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  receiver_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  created_at timestamptz not null default now(),
  check (sender_id <> receiver_id)
);
create unique index if not exists party_invites_one_pending
  on public.party_invites(party_id, receiver_id) where status = 'pending';
create index if not exists party_invites_receiver on public.party_invites(receiver_id, status, created_at desc);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('general','party')),
  party_id uuid references public.parties(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now(),
  check ((channel = 'general' and party_id is null) or (channel = 'party' and party_id is not null))
);
create index if not exists chat_messages_general_time on public.chat_messages(created_at desc) where channel = 'general';
create index if not exists chat_messages_party_time on public.chat_messages(party_id, created_at desc) where channel = 'party';

alter table public.friend_requests enable row level security;
alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_invites enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists "Users read their friend requests" on public.friend_requests;
create policy "Users read their friend requests" on public.friend_requests
for select to authenticated using (auth.uid() = sender_id or auth.uid() = receiver_id);

drop policy if exists "Members read their party" on public.parties;
create policy "Members read their party" on public.parties
for select to authenticated using (
  exists (select 1 from public.party_members pm where pm.party_id = id and pm.user_id = auth.uid())
);

drop policy if exists "Party members read roster" on public.party_members;
create policy "Party members read roster" on public.party_members
for select to authenticated using (
  exists (select 1 from public.party_members mine where mine.party_id = party_id and mine.user_id = auth.uid())
);

drop policy if exists "Users read their party invitations" on public.party_invites;
create policy "Users read their party invitations" on public.party_invites
for select to authenticated using (auth.uid() = sender_id or auth.uid() = receiver_id);

drop policy if exists "Authenticated users read general chat" on public.chat_messages;
create policy "Authenticated users read general chat" on public.chat_messages
for select to authenticated using (
  channel = 'general' or exists (
    select 1 from public.party_members pm where pm.party_id = party_id and pm.user_id = auth.uid()
  )
);
drop policy if exists "Users send chat as themselves" on public.chat_messages;
create policy "Users send chat as themselves" on public.chat_messages
for insert to authenticated with check (
  sender_id = auth.uid()
  and (
    (channel = 'general' and party_id is null)
    or (channel = 'party' and exists (
      select 1 from public.party_members pm where pm.party_id = party_id and pm.user_id = auth.uid()
    ))
  )
);

grant select on public.friend_requests, public.parties, public.party_members, public.party_invites, public.chat_messages to authenticated;
grant insert on public.chat_messages to authenticated;

-- Player search exposes only character name and level, never email or auth metadata.
create or replace function public.search_players(p_name text)
returns table(user_id uuid, character_name text, level integer)
language sql stable security definer set search_path = public, auth
as $$
  select c.user_id, c.character_name,
    greatest(1, least(50, coalesce((c.character_data->>'level')::integer, 1))) as level
  from public.characters c
  where auth.uid() is not null
    and c.user_id <> auth.uid()
    and length(trim(coalesce(p_name, ''))) >= 2
    and lower(c.character_name) like lower(trim(p_name)) || '%'
  order by lower(c.character_name)
  limit 10;
$$;

create or replace function public.send_friend_request(p_target uuid)
returns uuid language plpgsql security definer set search_path = public, auth
as $$
declare v_id uuid;
begin
  if auth.uid() is null or p_target = auth.uid() then raise exception 'Недопустимый игрок'; end if;
  if not exists (select 1 from public.characters where user_id = p_target) then raise exception 'Игрок не найден'; end if;
  if exists (select 1 from public.friend_requests f where f.status = 'accepted'
    and ((f.sender_id = auth.uid() and f.receiver_id = p_target) or (f.sender_id = p_target and f.receiver_id = auth.uid()))) then
    raise exception 'Этот игрок уже в друзьях';
  end if;
  if exists (select 1 from public.friend_requests f where f.status = 'pending' and f.sender_id = p_target and f.receiver_id = auth.uid()) then
    raise exception 'У тебя уже есть входящий запрос от этого игрока';
  end if;
  insert into public.friend_requests(sender_id, receiver_id)
  values (auth.uid(), p_target) returning id into v_id;
  return v_id;
exception when unique_violation then raise exception 'Запрос этому игроку уже отправлен';
end;
$$;

create or replace function public.respond_friend_request(p_request_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public, auth
as $$
begin
  update public.friend_requests
  set status = case when p_accept then 'accepted' else 'declined' end, updated_at = now()
  where id = p_request_id and receiver_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Запрос не найден или уже обработан'; end if;
end;
$$;

create or replace function public.cancel_friend_request(p_request_id uuid)
returns void language plpgsql security definer set search_path = public, auth
as $$
begin
  update public.friend_requests set status = 'cancelled', updated_at = now()
  where id = p_request_id and sender_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Исходящий запрос не найден'; end if;
end;
$$;

create or replace function public.remove_friend(p_friend_id uuid)
returns void language plpgsql security definer set search_path = public, auth
as $$
begin
  update public.friend_requests set status = 'removed', updated_at = now()
  where status = 'accepted' and
    ((sender_id = auth.uid() and receiver_id = p_friend_id) or (sender_id = p_friend_id and receiver_id = auth.uid()));
  if not found then raise exception 'Друг не найден'; end if;
end;
$$;

create or replace function public.create_party()
returns uuid language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid;
begin
  if auth.uid() is null then raise exception 'Требуется вход'; end if;
  if exists (select 1 from public.party_members where user_id = auth.uid()) then raise exception 'Ты уже состоишь в отряде'; end if;
  insert into public.parties(leader_id) values (auth.uid()) returning id into v_party;
  insert into public.party_members(party_id, user_id) values (v_party, auth.uid());
  return v_party;
end;
$$;

create or replace function public.invite_to_party(p_party_id uuid, p_target uuid)
returns uuid language plpgsql security definer set search_path = public, auth
as $$
declare v_invite uuid;
begin
  if not exists (select 1 from public.parties where id = p_party_id and leader_id = auth.uid()) then raise exception 'Только лидер может приглашать'; end if;
  if not exists (select 1 from public.friend_requests f where f.status = 'accepted'
    and ((f.sender_id = auth.uid() and f.receiver_id = p_target) or (f.sender_id = p_target and f.receiver_id = auth.uid()))) then raise exception 'Приглашать можно только друзей'; end if;
  if exists (select 1 from public.party_members where user_id = p_target) then raise exception 'Игрок уже состоит в отряде'; end if;
  insert into public.party_invites(party_id, sender_id, receiver_id) values (p_party_id, auth.uid(), p_target) returning id into v_invite;
  return v_invite;
exception when unique_violation then raise exception 'Приглашение уже отправлено';
end;
$$;

create or replace function public.respond_party_invite(p_invite_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid;
begin
  select party_id into v_party from public.party_invites
  where id = p_invite_id and receiver_id = auth.uid() and status = 'pending' for update;
  if v_party is null then raise exception 'Приглашение не найдено'; end if;
  if p_accept then
    if exists (select 1 from public.party_members where user_id = auth.uid()) then raise exception 'Ты уже состоишь в отряде'; end if;
    insert into public.party_members(party_id, user_id) values (v_party, auth.uid());
  end if;
  update public.party_invites set status = case when p_accept then 'accepted' else 'declined' end where id = p_invite_id;
end;
$$;

create or replace function public.leave_party()
returns void language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid; v_leader uuid; v_next uuid;
begin
  select p.id, p.leader_id into v_party, v_leader
  from public.parties p join public.party_members pm on pm.party_id = p.id
  where pm.user_id = auth.uid() for update of p;
  if v_party is null then raise exception 'Ты не состоишь в отряде'; end if;
  if v_leader = auth.uid() then
    select user_id into v_next from public.party_members where party_id = v_party and user_id <> auth.uid() order by joined_at limit 1;
    if v_next is null then delete from public.parties where id = v_party;
    else update public.parties set leader_id = v_next where id = v_party; delete from public.party_members where party_id = v_party and user_id = auth.uid(); end if;
  else delete from public.party_members where party_id = v_party and user_id = auth.uid();
  end if;
end;
$$;

create or replace function public.remove_party_member(p_member_id uuid)
returns void language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid;
begin
  select id into v_party from public.parties where leader_id = auth.uid()
    and id in (select party_id from public.party_members where user_id = auth.uid());
  if v_party is null then raise exception 'Ты не лидер отряда'; end if;
  delete from public.party_members where party_id = v_party and user_id = p_member_id and user_id <> auth.uid();
  if not found then raise exception 'Участник не найден'; end if;
end;
$$;

create or replace function public.transfer_party_leadership(p_member_id uuid)
returns void language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid;
begin
  select id into v_party from public.parties where leader_id = auth.uid()
    and id in (select party_id from public.party_members where user_id = auth.uid());
  if v_party is null or not exists (select 1 from public.party_members where party_id = v_party and user_id = p_member_id) then
    raise exception 'Нельзя передать лидерство этому игроку';
  end if;
  update public.parties set leader_id = p_member_id where id = v_party;
end;
$$;

create or replace function public.disband_party()
returns void language plpgsql security definer set search_path = public, auth
as $$
declare v_party uuid;
begin
  select id into v_party from public.parties where leader_id = auth.uid()
    and id in (select party_id from public.party_members where user_id = auth.uid());
  if v_party is null then raise exception 'Ты не лидер отряда'; end if;
  delete from public.parties where id = v_party;
end;
$$;

grant execute on function public.search_players(text) to authenticated;
grant execute on function public.send_friend_request(uuid) to authenticated;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.cancel_friend_request(uuid) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.create_party() to authenticated;
grant execute on function public.invite_to_party(uuid, uuid) to authenticated;
grant execute on function public.respond_party_invite(uuid, boolean) to authenticated;
grant execute on function public.leave_party() to authenticated;
grant execute on function public.remove_party_member(uuid) to authenticated;
grant execute on function public.transfer_party_leadership(uuid) to authenticated;
grant execute on function public.disband_party() to authenticated;


-- Resolve public player cards for accepted friends, requests and party rosters.
-- Only character name and level are exposed.
create or replace function public.get_player_cards(p_user_ids uuid[])
returns table(user_id uuid, character_name text, level integer)
language sql stable security definer set search_path = public, auth
as $$
  select c.user_id, c.character_name,
    greatest(1, least(50, coalesce((c.character_data->>'level')::integer, 1))) as level
  from public.characters c
  where auth.uid() is not null
    and c.user_id = any(coalesce(p_user_ids, array[]::uuid[]))
  limit 100;
$$;
grant execute on function public.get_player_cards(uuid[]) to authenticated;

-- Enable realtime updates for messages if the table is not already published.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
  ) then
    alter publication supabase_realtime add table public.chat_messages;
  end if;
end $$;
