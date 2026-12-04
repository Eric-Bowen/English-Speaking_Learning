-- Run once in your own Supabase project's SQL Editor.
-- Public/student keys cannot read or write this table.
create table if not exists public.practice_events (
  event_id uuid primary key,
  student_code text not null check (student_code ~ '^[0-9]{1,32}$'),
  session_id text not null,
  event_type text not null,
  page_id text not null default '',
  client_timestamp text not null default '',
  server_timestamp timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
alter table public.practice_events enable row level security;
revoke all on table public.practice_events from public, anon, authenticated;
revoke all on table public.practice_events from service_role;
grant select, insert on table public.practice_events to service_role;
create index if not exists practice_events_student_time
  on public.practice_events (student_code, server_timestamp);
create index if not exists practice_events_time
  on public.practice_events (server_timestamp, event_id);
-- Intentionally no student or public SELECT/INSERT policy.
-- Server routes authenticate students/admins before using the server secret key.
