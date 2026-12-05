-- One inbox conversation per LINE user keeps webhook upserts race-safe.
alter table public.conversations
  add constraint conversations_line_user_id_key unique (line_user_id);

-- Insert once and update the conversation in the same transaction. LINE retries
-- can safely reuse the incoming LINE message ID without incrementing unread.
create function public.record_message(
  p_conversation_id uuid,
  p_line_message_id text,
  p_direction text,
  p_message_type text,
  p_content jsonb,
  p_status text,
  p_created_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  inserted_rows integer;
begin
  insert into public.messages (
    conversation_id,
    line_message_id,
    direction,
    message_type,
    content,
    status,
    created_at
  ) values (
    p_conversation_id,
    p_line_message_id,
    p_direction,
    p_message_type,
    p_content,
    p_status,
    p_created_at
  )
  on conflict (line_message_id) where line_message_id is not null do nothing;

  get diagnostics inserted_rows = row_count;
  if inserted_rows = 0 then
    return false;
  end if;

  update public.conversations
  set last_message_at = greatest(coalesce(last_message_at, p_created_at), p_created_at),
      unread_count = unread_count + case when p_direction = 'incoming' then 1 else 0 end
  where id = p_conversation_id;

  if not found then
    raise exception 'Conversation not found';
  end if;

  return true;
end;
$$;

revoke execute on function public.record_message(uuid, text, text, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_message(uuid, text, text, text, jsonb, text, timestamptz) to service_role;
