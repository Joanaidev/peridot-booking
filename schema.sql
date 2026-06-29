-- Peridot Images booking · Supabase schema
-- Run this once in your Supabase project: SQL Editor > New query > paste > Run.

create table if not exists slots (
  id            uuid primary key default gen_random_uuid(),
  label         text not null,
  starts_at     timestamptz not null,
  status        text not null default 'open'
                check (status in ('open','held','booked','blocked')),
  visibility    text not null default 'public'
                check (visibility in ('public','private')),
  share_key     text,
  client_name   text,
  client_email  text,
  client_phone  text,
  held_until    timestamptz,
  reminder_sent boolean not null default false,
  created_at    timestamptz not null default now()
);

create index if not exists idx_slots_status on slots (status);
create index if not exists idx_slots_starts on slots (starts_at);
create index if not exists idx_slots_sharekey on slots (share_key);

-- Lock the table down. Only your server (service key) touches it.
-- RLS on with no policies means the public anon key cannot read or write,
-- which is what we want since the browser never talks to Supabase directly.
alter table slots enable row level security;
