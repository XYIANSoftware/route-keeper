// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * Runs supabase/migrations against an in-memory Postgres and checks the
 * row-level security model as each role. Supabase's `auth` schema and API
 * roles are stubbed the same way Supabase defines them: `auth.uid()` reads
 * the JWT subject from a request setting.
 */
const ALICE = '00000000-0000-0000-0000-00000000000a';
const BOB = '00000000-0000-0000-0000-00000000000b';
const CAROL = '00000000-0000-0000-0000-00000000000c';

let db: PGlite;
let aliceDrive: string;

async function as<T = Record<string, unknown>>(role: 'anon' | 'authenticated', userId: string | null, sql: string) {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${userId ?? ''}', false);`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec('reset role');
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users (
      id uuid primary key default gen_random_uuid(),
      email text,
      raw_user_meta_data jsonb
    );
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    -- Supabase's default privileges: without the migration's own revokes and
    -- grants, both API roles would get everything on new tables and functions.
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `);

  const dir = join(process.cwd(), 'supabase', 'migrations');
  for (const file of readdirSync(dir).sort()) {
    await db.exec(readFileSync(join(dir, file), 'utf8'));
  }

  await db.exec(`
    insert into auth.users (id, email, raw_user_meta_data) values
      ('${ALICE}', 'alice@example.com', '{"username": "trucker"}'),
      ('${BOB}', 'bob@example.com', '{"username": "trucker"}'),
      ('${CAROL}', 'carol@example.com', '{}');
  `);
  const [drive] = await as<{ id: string }>(
    'authenticated',
    ALICE,
    `insert into public.drives (user_id, start_latitude, start_longitude)
     values ('${ALICE}', 34.0522, -118.2437) returning id`
  );
  aliceDrive = drive.id;
  await as('authenticated', ALICE, `insert into public.stops (drive_id, category) values ('${aliceDrive}', 'gas')`);
});

describe('signup trigger', () => {
  it('creates a profile per user, de-duplicating usernames and defaulting missing ones', async () => {
    const { rows } = await db.query<{ email: string; username: string }>(
      'select email, username from public.profiles order by email'
    );
    expect(rows).toEqual([
      { email: 'alice@example.com', username: 'trucker' },
      { email: 'bob@example.com', username: 'trucker_1' },
      { email: 'carol@example.com', username: 'user_00000000' },
    ]);
  });

  it('cannot be called through the API', async () => {
    await expect(as('authenticated', ALICE, 'select public.handle_new_user()')).rejects.toThrow(/permission denied/);
  });
});

describe('owner access', () => {
  it('lets a user read their own profile, drives and stops', async () => {
    expect(await as('authenticated', ALICE, 'select * from public.profiles')).toHaveLength(1);
    expect(await as('authenticated', ALICE, 'select * from public.drives')).toHaveLength(1);
    expect(await as('authenticated', ALICE, 'select * from public.stops')).toHaveLength(1);
  });

  it('lets a user end their own drive, and the trigger owns updated_at', async () => {
    // The client tries to backdate updated_at; the trigger must overwrite it.
    const rows = await as<{ bumped: boolean }>(
      'authenticated',
      ALICE,
      `update public.drives
       set end_time = now() + interval '1 hour', updated_at = '2000-01-01'
       where id = '${aliceDrive}'
       returning updated_at > '2001-01-01' as bumped`
    );
    expect(rows).toEqual([{ bumped: true }]);
  });

  it('stores coordinates with GPS precision', async () => {
    const [row] = await as<{ start_latitude: string; start_longitude: string }>(
      'authenticated',
      ALICE,
      'select start_latitude, start_longitude from public.drives'
    );
    expect(Number(row.start_latitude)).toBe(34.0522);
    expect(Number(row.start_longitude)).toBe(-118.2437);
  });
});

describe('isolation between users', () => {
  it("hides another user's profile, drives and stops", async () => {
    expect(await as('authenticated', BOB, `select * from public.profiles where id = '${ALICE}'`)).toHaveLength(0);
    expect(await as('authenticated', BOB, 'select * from public.drives')).toHaveLength(0);
    expect(await as('authenticated', BOB, 'select * from public.stops')).toHaveLength(0);
  });

  it("rejects a stop on another user's drive", async () => {
    await expect(
      as('authenticated', BOB, `insert into public.stops (drive_id, category) values ('${aliceDrive}', 'food')`)
    ).rejects.toThrow(/row-level security/);
  });

  it('rejects a drive inserted on behalf of another user', async () => {
    await expect(
      as('authenticated', BOB, `insert into public.drives (user_id) values ('${ALICE}')`)
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot update or delete another user's rows", async () => {
    expect(
      await as('authenticated', BOB, `update public.drives set notes = 'x' where id = '${aliceDrive}' returning id`)
    ).toHaveLength(0);
    expect(await as('authenticated', BOB, `delete from public.stops returning id`)).toHaveLength(0);
    expect(await as('authenticated', BOB, `delete from public.drives returning id`)).toHaveLength(0);
  });

  it('cannot hand a drive to another user', async () => {
    await expect(
      as('authenticated', ALICE, `update public.drives set user_id = '${BOB}' where id = '${aliceDrive}'`)
    ).rejects.toThrow(/row-level security/);
  });

  it("cannot rewrite another user's profile or delete any profile", async () => {
    expect(
      await as('authenticated', BOB, `update public.profiles set username = 'hacked' where id = '${ALICE}' returning id`)
    ).toHaveLength(0);
    await expect(as('authenticated', ALICE, 'delete from public.profiles')).rejects.toThrow(/permission denied/);
  });
});

describe('anonymous access', () => {
  it.each(['profiles', 'drives', 'stops'])('is denied on %s', async table => {
    await expect(as('anon', null, `select * from public.${table}`)).rejects.toThrow(/permission denied/);
  });
});

describe('constraints', () => {
  it('rejects an unknown stop category', async () => {
    await expect(
      as('authenticated', ALICE, `insert into public.stops (drive_id, category) values ('${aliceDrive}', 'nap')`)
    ).rejects.toThrow(/check constraint/);
  });

  it('removes drives, stops and the profile when the auth user is deleted', async () => {
    // Uses its own user so the other tests do not depend on running before this one.
    const DAVE = '00000000-0000-0000-0000-00000000000d';
    await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${DAVE}', 'dave@example.com', '{}')`);
    const [drive] = await as<{ id: string }>(
      'authenticated',
      DAVE,
      `insert into public.drives (user_id) values ('${DAVE}') returning id`
    );
    await as('authenticated', DAVE, `insert into public.stops (drive_id, category) values ('${drive.id}', 'rest')`);

    await db.exec(`delete from auth.users where id = '${DAVE}'`);

    const { rows } = await db.query<{ drives: number; stops: number; profiles: number }>(`
      select (select count(*)::int from public.drives where user_id = '${DAVE}') as drives,
             (select count(*)::int from public.stops where drive_id = '${drive.id}') as stops,
             (select count(*)::int from public.profiles where id = '${DAVE}') as profiles
    `);
    expect(rows).toEqual([{ drives: 0, stops: 0, profiles: 0 }]);
  });
});
