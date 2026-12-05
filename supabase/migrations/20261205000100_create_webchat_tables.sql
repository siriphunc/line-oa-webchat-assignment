-- LINE OA webchat persistence foundation.
-- All timestamps use timestamptz and are stored in UTC by PostgreSQL.

create table public.line_users (
  id uuid primary key default gen_random_uuid(),
  line_user_id text not null unique,
  display_name text,
  picture_url text,
  status_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  line_user_id uuid not null references public.line_users (id) on delete cascade,
  last_message_at timestamptz,
  unread_count integer not null default 0 check (unread_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  line_message_id text,
  direction text not null check (direction in ('incoming', 'outgoing')),
  message_type text not null default 'text',
  content jsonb not null default '{}'::jsonb,
  status text not null default 'received',
  created_at timestamptz not null default now()
);

create index conversations_line_user_id_idx on public.conversations (line_user_id);
create index conversations_last_message_at_idx on public.conversations (last_message_at desc nulls last);
create index messages_conversation_created_at_idx on public.messages (conversation_id, created_at desc);
create unique index messages_line_message_id_unique_idx on public.messages (line_message_id) where line_message_id is not null;

create function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger line_users_set_updated_at
before update on public.line_users
for each row execute function public.set_updated_at();

create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();

-- Tables are closed to browser-facing roles by default. No anon/authenticated
-- policies are created; the trusted API uses its server-only service role key.
alter table public.line_users enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

revoke all on table public.line_users, public.conversations, public.messages from anon, authenticated;
grant all on table public.line_users, public.conversations, public.messages to service_role;
revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- Publish table changes for future authenticated Realtime consumers. RLS still
-- controls which rows those consumers can receive.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
  ) then
    alter publication supabase_realtime add table public.conversations;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
