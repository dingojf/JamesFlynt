-- RELAY CHAT DATABASE
-- Run this entire file once in Supabase > SQL Editor.
-- The app uses Supabase Auth with a private synthetic login email for each username.
-- In Supabase Auth settings, disable email confirmation for the Email provider.

create extension if not exists pgcrypto;

-- User relay_profiles are visible only to signed-in users. Passwords are never stored here.
create table if not exists public.relay_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  theme text not null default 'dark' check (theme in ('dark', 'light', 'ocean', 'violet')),
  created_at timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[a-z0-9_]{3,20}$')
);

create unique index if not exists profiles_username_lower_unique
  on public.relay_profiles (lower(username));

-- Friend requests and accepted relay_friendships.
create table if not exists public.relay_friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.relay_profiles(id) on delete cascade,
  addressee_id uuid not null references public.relay_profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint friendships_not_self check (requester_id <> addressee_id)
);

create unique index if not exists friendships_one_pair
  on public.relay_friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

-- Conversations and participants.
create table if not exists public.relay_conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct', 'group')),
  name text,
  created_by uuid not null references public.relay_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint conversations_name_check check (
    (kind = 'direct' and name is null) or
    (kind = 'group' and name is not null and char_length(name) between 2 and 40)
  )
);

create table if not exists public.relay_conversation_members (
  conversation_id uuid not null references public.relay_conversations(id) on delete cascade,
  user_id uuid not null references public.relay_profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists conversation_members_user_idx
  on public.relay_conversation_members (user_id, conversation_id);

-- Message bodies are plain text. The app escapes HTML before rendering.
create table if not exists public.relay_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.relay_conversations(id) on delete cascade,
  sender_id uuid not null references public.relay_profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists messages_conversation_created_idx
  on public.relay_messages (conversation_id, created_at);

-- Create a profile automatically when Supabase Auth creates an account.
create or replace function public.handle_new_relay_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  chosen_username text;
begin
  chosen_username := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  insert into public.relay_profiles (id, username)
  values (new.id, chosen_username);
  return new;
end;
$$;

drop trigger if exists on_relay_user_created_for_relay on auth.users;
create trigger on_relay_user_created_for_relay
  after insert on auth.users
  for each row execute procedure public.handle_new_relay_user();

-- Helper used by RLS policies. SECURITY DEFINER avoids recursive member-table policies.
create or replace function public.relay_is_conversation_member(target_conversation uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.relay_conversation_members cm
    where cm.conversation_id = target_conversation
      and cm.user_id = auth.uid()
  );
$$;

-- Start or re-open the one-to-one chat between two accepted friends.
create or replace function public.relay_create_direct_conversation(other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := auth.uid();
  existing_id uuid;
  new_id uuid;
begin
  if actor is null then
    raise exception 'You must be signed in.';
  end if;
  if other_user_id is null or other_user_id = actor then
    raise exception 'Choose another user.';
  end if;
  if not exists (
    select 1 from public.relay_friendships f
    where f.status = 'accepted'
      and ((f.requester_id = actor and f.addressee_id = other_user_id)
        or (f.requester_id = other_user_id and f.addressee_id = actor))
  ) then
    raise exception 'You can only chat with accepted friends.';
  end if;

  select c.id into existing_id
  from public.relay_conversations c
  join public.relay_conversation_members a on a.conversation_id = c.id and a.user_id = actor
  join public.relay_conversation_members b on b.conversation_id = c.id and b.user_id = other_user_id
  where c.kind = 'direct'
    and (select count(*) from public.relay_conversation_members x where x.conversation_id = c.id) = 2
  limit 1;

  if existing_id is not null then
    return existing_id;
  end if;

  insert into public.relay_conversations (kind, created_by)
  values ('direct', actor)
  returning id into new_id;

  insert into public.relay_conversation_members (conversation_id, user_id)
  values (new_id, actor), (new_id, other_user_id);

  return new_id;
end;
$$;

-- Create a group chat with the current user and up to 29 accepted friends.
create or replace function public.relay_create_group_conversation(group_name text, member_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := auth.uid();
  new_id uuid;
  clean_name text := trim(coalesce(group_name, ''));
begin
  if actor is null then
    raise exception 'You must be signed in.';
  end if;
  if char_length(clean_name) < 2 or char_length(clean_name) > 40 then
    raise exception 'Group names must be 2 to 40 characters.';
  end if;
  if coalesce(cardinality(member_ids), 0) < 1 or cardinality(member_ids) > 29 then
    raise exception 'Choose between 1 and 29 friends.';
  end if;
  if exists (
    select 1
    from (select distinct unnest(member_ids) as user_id) selected
    where selected.user_id is null
      or selected.user_id = actor
      or not exists (
        select 1 from public.relay_friendships f
        where f.status = 'accepted'
          and ((f.requester_id = actor and f.addressee_id = selected.user_id)
            or (f.requester_id = selected.user_id and f.addressee_id = actor))
      )
  ) then
    raise exception 'Group chats can only include your accepted friends.';
  end if;

  insert into public.relay_conversations (kind, name, created_by)
  values ('group', clean_name, actor)
  returning id into new_id;

  insert into public.relay_conversation_members (conversation_id, user_id)
  values (new_id, actor);

  insert into public.relay_conversation_members (conversation_id, user_id)
  select new_id, selected.user_id
  from (select distinct unnest(member_ids) as user_id) selected;

  return new_id;
end;
$$;

-- Update both the visible username and the internal login identifier atomically.
-- The .invalid email domain is intentionally non-deliverable; users sign in by username.
create or replace function public.relay_change_my_username(new_username text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  actor uuid := auth.uid();
  clean_username text := lower(trim(coalesce(new_username, '')));
begin
  if actor is null then
    raise exception 'You must be signed in.';
  end if;
  if clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'Use 3 to 20 letters, numbers, or underscores.';
  end if;

  update public.relay_profiles
    set username = clean_username
    where id = actor;

  if not found then
    raise exception 'Profile not found.';
  end if;

  update auth.users
    set email = clean_username || '@login.relay.invalid',
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        updated_at = now()
    where id = actor;
end;
$$;

-- Enable RLS on every exposed table.
alter table public.relay_profiles enable row level security;
alter table public.relay_friendships enable row level security;
alter table public.relay_conversations enable row level security;
alter table public.relay_conversation_members enable row level security;
alter table public.relay_messages enable row level security;

-- Profiles: only authenticated users can search usernames; users can update their own theme.
drop policy if exists "Signed-in users can view relay_profiles" on public.relay_profiles;
create policy "Signed-in users can view relay_profiles"
  on public.relay_profiles for select to authenticated
  using (auth.uid() is not null);

drop policy if exists "Users update their own profile" on public.relay_profiles;
create policy "Users update their own profile"
  on public.relay_profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Friend requests are visible only to the two people involved.
drop policy if exists "Users view their relay_friendships" on public.relay_friendships;
create policy "Users view their relay_friendships"
  on public.relay_friendships for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "Users send friend requests" on public.relay_friendships;
create policy "Users send friend requests"
  on public.relay_friendships for insert to authenticated
  with check (requester_id = auth.uid() and status = 'pending');

drop policy if exists "Recipients respond to requests" on public.relay_friendships;
create policy "Recipients respond to requests"
  on public.relay_friendships for update to authenticated
  using (addressee_id = auth.uid() and status = 'pending')
  with check (addressee_id = auth.uid() and status in ('accepted', 'declined'));

drop policy if exists "Either friend can remove a friendship" on public.relay_friendships;
create policy "Either friend can remove a friendship"
  on public.relay_friendships for delete to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

-- Conversation contents and members are visible only to participants.
drop policy if exists "Members view relay_conversations" on public.relay_conversations;
create policy "Members view relay_conversations"
  on public.relay_conversations for select to authenticated
  using (public.relay_is_conversation_member(id));

drop policy if exists "Members view conversation members" on public.relay_conversation_members;
create policy "Members view conversation members"
  on public.relay_conversation_members for select to authenticated
  using (public.relay_is_conversation_member(conversation_id));

drop policy if exists "Members view relay_messages" on public.relay_messages;
create policy "Members view relay_messages"
  on public.relay_messages for select to authenticated
  using (public.relay_is_conversation_member(conversation_id));

drop policy if exists "Members send relay_messages as themselves" on public.relay_messages;
create policy "Members send relay_messages as themselves"
  on public.relay_messages for insert to authenticated
  with check (sender_id = auth.uid() and public.relay_is_conversation_member(conversation_id));

-- Grant only the table operations the browser app actually needs.
grant select on public.relay_profiles to authenticated;
grant update (theme) on public.relay_profiles to authenticated;
grant select, insert, update, delete on public.relay_friendships to authenticated;
grant select on public.relay_conversations to authenticated;
grant select on public.relay_conversation_members to authenticated;
grant select, insert on public.relay_messages to authenticated;

revoke all on function public.relay_is_conversation_member(uuid) from public;
grant execute on function public.relay_is_conversation_member(uuid) to authenticated;

revoke all on function public.relay_create_direct_conversation(uuid) from public;
grant execute on function public.relay_create_direct_conversation(uuid) to authenticated;

revoke all on function public.relay_create_group_conversation(text, uuid[]) from public;
grant execute on function public.relay_create_group_conversation(text, uuid[]) to authenticated;

revoke all on function public.relay_change_my_username(text) from public;
grant execute on function public.relay_change_my_username(text) to authenticated;

-- Allow Supabase Realtime to stream new message rows to conversation members.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'relay_messages'
  ) then
    alter publication supabase_realtime add table public.relay_messages;
  end if;
end $$;
