# RouteKeeper

[![CI](https://github.com/XYIANSoftware/route-keeper/actions/workflows/ci.yml/badge.svg)](https://github.com/XYIANSoftware/route-keeper/actions/workflows/ci.yml)

A mobile-first web app for truck drivers to log drives and stops with GPS coordinates. Start a drive, add gas / food / rest / maintenance stops along the way, stop the drive, and review the history.

> **Retired (December 2026).** RouteKeeper was a 2025 demo project and is no longer maintained or hosted. The public demo at `route-keeper.netlify.app` has been taken down: its Supabase database project no longer exists, so nobody could sign in. The code is kept here as a reference, with dependencies, tests and CI brought up to date before retirement. It still runs locally against your own Supabase project; see [Getting started](#getting-started).

<p>
  <img src="docs/screenshots/landing.png" alt="Landing page on a phone" width="260" />
  <img src="docs/screenshots/login.png" alt="Sign-in page on a phone" width="260" />
</p>

## Features

- **Drive tracking**: start and stop a drive; start and end positions come from the browser's Geolocation API, with live elapsed time and distance while a drive is active
- **Stops**: record gas, food, rest, maintenance or other stops on the active drive, each with optional notes and position
- **History**: past drives with duration, straight-line distance and stop count
- **Accounts**: email/password signup with email confirmation and a resend flow (Supabase Auth)
- **Per-user data**: row-level security in Postgres; a user can only ever read or write their own profile, drives and stops

## Tech stack

| | |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript 6 |
| UI | PrimeReact 10, PrimeFlex, PrimeIcons |
| Backend | Supabase: Auth and Postgres with row-level security |
| Forms | React Hook Form, Zod 4 |
| Tests | Vitest + React Testing Library, PGlite (RLS tests), Playwright |
| Tooling | ESLint 10 (flat config), GitHub Actions |
| Hosting | Netlify (Next.js runtime) |
| Runtime | Node.js 26 LTS (`.nvmrc`); `engines` allows 24+ |

## Architecture

```
Browser (client components)
  │  AppContextProvider  ── auth state, current drive, drive list
  │  useAuth / useDrive  ── the only API components use
  │  navigator.geolocation ── position on start, stop and each added stop
  ▼
Supabase JS client ──► Supabase Auth (email + password, email confirmation)
                  └──► PostgREST ──► Postgres
                                      profiles ─ 1:1 with auth.users (signup trigger)
                                      drives   ─ user_id → auth.users
                                      stops    ─ drive_id → drives
```

- **App Router**: `/`, `/login`, `/signup`, `/auth/confirm`, `/auth/resend` are static; `/[username]/dashboard` and `/[username]/drives/[driveid]` are dynamic and render client-side from the signed-in user's data. `src/proxy.ts` (Next 16's replacement for `middleware.ts`) sets the security headers, including `Permissions-Policy: geolocation=(self)`.
- **Data access is entirely client-side**, using the public anon key plus the user's session. That is safe only because of row-level security, so the database, not the UI, is the security boundary.
- **RLS model** (`supabase/migrations`): every policy is scoped to the `authenticated` role and to the row's owner. `drives` are owned by `user_id`; `stops` are owned through their parent drive. Updates carry `WITH CHECK`, so a row cannot be handed to another user. The `anon` role has no table access. A `SECURITY DEFINER` trigger on `auth.users` creates the profile at signup and de-duplicates usernames.
- **Geolocation flow**: `startDrive`, `stopDrive` and `addStop` each request a high-accuracy position with a 10 s timeout. If the user denies location or it times out, the action still succeeds and the coordinates are stored as `NULL`. While a drive is active, `DriveCard` polls the position every 10 s and accumulates haversine distance, ignoring jumps over a mile between samples.

## Getting started

Prerequisites: Node.js 26 (`nvm use`), npm, and either the [Supabase CLI](https://supabase.com/docs/guides/cli) with Docker or a hosted Supabase project.

```bash
git clone https://github.com/XYIANSoftware/route-keeper.git
cd route-keeper
nvm use
npm ci
cp .env.example .env.local
```

Create the database. The schema, RLS policies and signup trigger live in `supabase/migrations`:

```bash
supabase start      # local stack; prints the API URL and anon key
supabase db reset   # applies supabase/migrations
```

For a new hosted project, `supabase link` it and run `supabase db push` instead. The migration is a baseline for an empty database.

Put the API URL and anon key in `.env.local`:

| Variable | |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase API URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon (public) key |

Both are public by design. The app refuses to build or start without them.

```bash
npm run dev         # http://localhost:3000
```

## Scripts

| | |
|---|---|
| `npm run dev` | development server |
| `npm run build` / `npm start` | production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | unit tests and database RLS tests (Vitest) |
| `npm run test:coverage` | the same, with coverage |
| `npm run test:e2e` | Playwright smoke tests against a production build |

## Testing

- **Unit** (`tests/unit`): the auth/drive context with a mocked Supabase client and mocked `navigator.geolocation`; form schemas; distance and time helpers.
- **Database** (`tests/db`): applies the real migrations to an in-memory Postgres ([PGlite](https://pglite.dev)) and checks the RLS model as each role: owner access, isolation between users, anonymous denial, the signup trigger. No Docker required.
- **End to end** (`e2e`): mobile Chromium against a production build, with the Supabase API replaced by an in-test fake. Covers sign in → start drive with GPS → add stop → stop drive. First run: `npx playwright install chromium`.

## Project structure

```
src/
├── app/            routes (App Router)
├── components/     UI: DriveCard, DriveList, forms, layout, landing sections
├── providers/      AppContextProvider (auth + drive state), PrimeReact provider
├── hooks/          useAuth, useDrive
├── lib/            Supabase client, env, zod schemas
├── utils/          geo and time helpers
├── constants/      routes, stop categories, validation rules
├── types/          shared TypeScript types
└── proxy.ts        security headers and cache control
supabase/           config and SQL migrations
tests/  e2e/        Vitest and Playwright suites
```

## Deployment

There is no hosted deployment any more. To host your own copy, `netlify.toml` is set up for Netlify's Next.js runtime (`npm run build` on Node 26). Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the site's environment variables, and add the site URL plus `/auth/confirm` to your Supabase project's allowed redirect URLs.

## Known limitations

These are left as they are; the project is retired.

- The dashboard and drive-detail pages use some utility class names that no stylesheet currently defines, so their layout is rough on narrow screens.
- Distance is straight-line between sampled positions, not road distance, and tracking only runs while the page is open.
- The server-side Supabase clients look for the session under a different cookie name than the browser client writes, so only the browser ever sees the signed-in user. Data access is client-side, so the app still works (#26).
- `manifest.json` is present but there is no service worker, so the app does not work offline.

## Contributors

- [XYIAN](https://github.com/XYIAN) (Kyle Dilbeck)
- [Afro104](https://github.com/Afro104)

See [CHANGELOG.md](CHANGELOG.md) for version history.

## License

[MIT](LICENSE)
