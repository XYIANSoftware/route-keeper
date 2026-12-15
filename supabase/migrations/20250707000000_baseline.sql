-- RouteKeeper baseline schema
--
-- Consolidates dev-tools/routekeeper-complete-setup.sql and the ad-hoc RLS and
-- trigger patches that used to live at the repo root and in dev-tools/.
--
-- Model: every row belongs to one auth user.
--   profiles  1:1 with auth.users, created by a trigger on signup
--   drives    owned by a user (user_id)
--   stops     owned through their drive (drive_id -> drives.user_id)
-- Row-level security restricts every table to its owner. The anon role has no
-- table access at all.
--
-- This is a baseline for a new database. A project that was set up with the old
-- setup script already has these objects, so `supabase db push` would fail with
-- "already exists"; reset that database (or drop the old objects) first rather
-- than marking this migration as applied, which would skip the tighter grants.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique not null,
  email text unique not null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table public.drives (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  start_time timestamptz not null default now(),
  end_time timestamptz,
  start_latitude numeric(10, 8),
  start_longitude numeric(11, 8),
  end_latitude numeric(10, 8),
  end_longitude numeric(11, 8),
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table public.stops (
  id uuid primary key default gen_random_uuid(),
  drive_id uuid not null references public.drives (id) on delete cascade,
  category text not null check (category in ('gas', 'food', 'rest', 'maintenance', 'other')),
  notes text,
  latitude numeric(10, 8),
  longitude numeric(11, 8),
  created_at timestamptz default now()
);

-- profiles.username and profiles.email are already indexed by their unique constraints.
create index idx_drives_user_id on public.drives (user_id);
create index idx_drives_start_time on public.drives (start_time);
create index idx_stops_drive_id on public.stops (drive_id);

-- ---------------------------------------------------------------------------
-- Functions and triggers
-- ---------------------------------------------------------------------------

-- Creates the profile row when a user signs up. Runs as the function owner, so
-- it is not subject to the caller's RLS. A profile failure must never block
-- signup: the client falls back to the email local part as the username.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_username text;
  username_value text;
  counter integer := 0;
begin
  base_username := coalesce(
    nullif(new.raw_user_meta_data ->> 'username', ''),
    'user_' || substr(new.id::text, 1, 8)
  );
  username_value := base_username;

  while exists (select 1 from public.profiles where username = username_value) loop
    counter := counter + 1;
    username_value := base_username || '_' || counter::text;
  end loop;

  begin
    insert into public.profiles (id, username, email)
    values (new.id, username_value, new.email);
  exception
    when unique_violation then
      -- Lost a race for the username: fall back to an id-based one.
      begin
        insert into public.profiles (id, username, email)
        values (
          new.id,
          'user_' || substr(new.id::text, 1, 8) || '_' || extract(epoch from now())::integer,
          new.email
        );
      exception
        when others then
          raise warning 'Error creating profile for user %: %', new.id, sqlerrm;
      end;
    when others then
      raise warning 'Error creating profile for user %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

create function public.update_updated_at_column()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Trigger functions are not callable through the API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.update_updated_at_column() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger update_profiles_updated_at
  before update on public.profiles
  for each row execute function public.update_updated_at_column();

create trigger update_drives_updated_at
  before update on public.drives
  for each row execute function public.update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.drives enable row level security;
alter table public.stops enable row level security;

-- profiles: owner only. Inserts normally come from the signup trigger; the
-- insert policy lets a signed-in user repair a missing profile for themselves.
create policy "Users can view own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id);

create policy "Users can insert own profile" on public.profiles
  for insert to authenticated
  with check ((select auth.uid()) = id);

create policy "Users can update own profile" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- drives: owner only.
create policy "Users can view own drives" on public.drives
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own drives" on public.drives
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own drives" on public.drives
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own drives" on public.drives
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- stops: owned through the parent drive.
create policy "Users can view stops for own drives" on public.stops
  for select to authenticated
  using (
    exists (
      select 1 from public.drives
      where drives.id = stops.drive_id and drives.user_id = (select auth.uid())
    )
  );

create policy "Users can insert stops for own drives" on public.stops
  for insert to authenticated
  with check (
    exists (
      select 1 from public.drives
      where drives.id = stops.drive_id and drives.user_id = (select auth.uid())
    )
  );

create policy "Users can update stops for own drives" on public.stops
  for update to authenticated
  using (
    exists (
      select 1 from public.drives
      where drives.id = stops.drive_id and drives.user_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.drives
      where drives.id = stops.drive_id and drives.user_id = (select auth.uid())
    )
  );

create policy "Users can delete stops for own drives" on public.stops
  for delete to authenticated
  using (
    exists (
      select 1 from public.drives
      where drives.id = stops.drive_id and drives.user_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- Grants: signed-in users only, and only what the policies allow
-- ---------------------------------------------------------------------------

revoke all on public.profiles, public.drives, public.stops from anon, authenticated;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.drives to authenticated;
grant select, insert, update, delete on public.stops to authenticated;
