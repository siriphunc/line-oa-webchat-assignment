-- A compact inbox projection avoids loading every message just to render the list.
create view public.conversation_inbox
with (security_invoker = true)
as
select
  c.id,
  c.last_message_at,
  c.unread_count,
  c.created_at,
  c.updated_at,
  u.display_name,
  u.picture_url,
  u.status_message,
  latest.id as latest_message_id,
  latest.direction as latest_message_direction,
  latest.message_type as latest_message_type,
  latest.content as latest_message_content,
  latest.status as latest_message_status,
  latest.created_at as latest_message_created_at
from public.conversations c
join public.line_users u on u.id = c.line_user_id
left join lateral (
  select m.id, m.direction, m.message_type, m.content, m.status, m.created_at
  from public.messages m
  where m.conversation_id = c.id
  order by m.created_at desc, m.id desc
  limit 1
) latest on true;

revoke all on public.conversation_inbox from public, anon, authenticated;
grant select on public.conversation_inbox to service_role;
