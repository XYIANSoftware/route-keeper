import { test as base, expect, type Page, type Route } from '@playwright/test';

const SUPABASE = 'https://e2e-project.supabase.co';

export const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'bob@example.com', username: 'bob' };
export const CREDENTIALS = { email: USER.email, password: 'not-a-real-password' };

interface Drive {
  id: string;
  user_id: string;
  start_time: string;
  end_time: string | null;
  start_latitude: number | null;
  start_longitude: number | null;
  end_latitude: number | null;
  end_longitude: number | null;
}

/** In-memory stand-in for the Supabase REST and auth APIs. */
export class FakeSupabase {
  drives: Drive[] = [];
  stops: Record<string, unknown>[] = [];
  unhandled: string[] = [];

  async install(page: Page) {
    await page.route(`${SUPABASE}/**`, route => this.handle(route));
  }

  private json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private async handle(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const wantsSingle = (request.headers()['accept'] ?? '').includes('vnd.pgrst.object');

    if (url.pathname === '/auth/v1/token' && method === 'POST') {
      const { email, password } = request.postDataJSON();
      if (email !== CREDENTIALS.email || password !== CREDENTIALS.password) {
        return this.json(route, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      }
      return this.json(route, session());
    }
    if (url.pathname === '/auth/v1/user') return this.json(route, session().user);
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });

    if (url.pathname === '/rest/v1/profiles' && method === 'GET') {
      const profile = { id: USER.id, username: USER.username, email: USER.email };
      return this.json(route, wantsSingle ? profile : [profile]);
    }

    if (url.pathname === '/rest/v1/drives') {
      if (method === 'GET') {
        const activeOnly = url.searchParams.get('end_time') === 'is.null';
        const rows = this.drives.filter(d => (activeOnly ? d.end_time === null : true));
        if (!wantsSingle) return this.json(route, rows);
        return rows.length === 1
          ? this.json(route, rows[0])
          : this.json(route, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
      }
      if (method === 'POST') {
        const drive: Drive = {
          id: `22222222-2222-4222-8222-${String(this.drives.length + 1).padStart(12, '0')}`,
          start_time: new Date().toISOString(),
          end_time: null,
          end_latitude: null,
          end_longitude: null,
          ...request.postDataJSON(),
        };
        this.drives.push(drive);
        return this.json(route, wantsSingle ? drive : [drive], 201);
      }
      if (method === 'PATCH') {
        const id = url.searchParams.get('id')?.replace('eq.', '');
        const drive = this.drives.find(d => d.id === id);
        if (drive) Object.assign(drive, request.postDataJSON());
        return route.fulfill({ status: 204 });
      }
    }

    if (url.pathname === '/rest/v1/stops') {
      if (method === 'POST') {
        this.stops.push(request.postDataJSON());
        return this.json(route, [request.postDataJSON()], 201);
      }
      if (method === 'HEAD') {
        return route.fulfill({ status: 200, headers: { 'content-range': `*/${this.stops.length}` } });
      }
      return this.json(route, this.stops);
    }

    this.unhandled.push(`${method} ${url.pathname}`);
    return this.json(route, { message: 'not mocked' }, 501);
  }
}

function session() {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  // Structurally a JWT so the client can read its expiry; it is not signed and grants nothing.
  const accessToken = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({ sub: USER.id, email: USER.email, role: 'authenticated', aud: 'authenticated', exp: now + 3600, iat: now }),
    'e2e-unsigned',
  ].join('.');
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: now + 3600,
    refresh_token: 'e2e-refresh-token',
    user: {
      id: USER.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: USER.email,
      email_confirmed_at: new Date().toISOString(),
      app_metadata: { provider: 'email' },
      user_metadata: { username: USER.username },
      created_at: new Date().toISOString(),
    },
  };
}

export const test = base.extend<{ supabase: FakeSupabase }>({
  // auto: installed for every test, so no test can reach a real Supabase host.
  supabase: [
    async ({ page }, provide) => {
      const fake = new FakeSupabase();
      await fake.install(page);
      await provide(fake);
      expect(fake.unhandled, 'requests the fake Supabase did not handle').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
