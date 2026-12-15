import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseMock, mockGeolocation, type RecordedQuery } from './supabase-mock';

const supabase = vi.hoisted(() => ({ current: undefined as unknown }));

vi.mock('@/lib', () => ({
  get supabaseClient() {
    return supabase.current;
  },
  TABLES: { profiles: 'profiles', drives: 'drives', stops: 'stops' },
}));

import { AppContextProvider } from '@/providers/app-context';
import { useAuth, useDrive } from '@/hooks';

const USER = { id: 'user-1', email: 'bob@example.com' };
// Deliberately different from the email local part, which is the fallback username.
const PROFILE_USERNAME = 'big_rig_bob';
const ACTIVE_DRIVE = { id: 'drive-1', user_id: USER.id, start_time: '2025-07-07T08:00:00.000Z' };

const wrapper = ({ children }: { children: ReactNode }) => <AppContextProvider>{children}</AppContextProvider>;
const useApp = () => ({ auth: useAuth(), drive: useDrive() });
const isActiveDriveLookup = (q: RecordedQuery) =>
  q.table === 'drives' && q.calls.some(([method, column]) => method === 'is' && column === 'end_time');

let mock: ReturnType<typeof createSupabaseMock>;

/** Renders the provider with a signed-in user and waits for auth + drive loading. */
async function renderSignedIn(options: { activeDrive?: typeof ACTIVE_DRIVE | null } = {}) {
  mock.auth.getSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
  mock.onQuery(q => {
    if (q.table === 'profiles') return { data: { id: USER.id, username: PROFILE_USERNAME }, error: null };
    if (isActiveDriveLookup(q)) return { data: options.activeDrive ?? null, error: null };
    if (q.table === 'drives' && q.calls[0][0] === 'select') return { data: [], error: null };
    return { data: null, error: null };
  });
  const view = renderHook(useApp, { wrapper });
  await waitFor(() => expect(view.result.current.auth.user?.username).toBe(PROFILE_USERNAME));
  await waitFor(() => expect(view.result.current.drive.currentDrive).toEqual(options.activeDrive ?? null));
  return view;
}

beforeEach(() => {
  mock = createSupabaseMock();
  supabase.current = mock.client;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('auth state', () => {
  it('is signed out when there is no session', async () => {
    const { result } = renderHook(useApp, { wrapper });
    await waitFor(() => expect(result.current.auth.loading).toBe(false));
    expect(result.current.auth.user).toBeNull();
    expect(result.current.drive.drives).toEqual([]);
  });

  it('loads the profile username for the session user', async () => {
    const { result } = await renderSignedIn();
    expect(result.current.auth.user).toEqual({ id: USER.id, email: USER.email, username: PROFILE_USERNAME });
  });

  it('falls back to the email local part when the profile cannot be read', async () => {
    mock.auth.getSession.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    mock.onQuery(q => (q.table === 'profiles' ? { data: null, error: { message: 'not found' } } : { data: [], error: null }));
    const { result } = renderHook(useApp, { wrapper });
    await waitFor(() => expect(result.current.auth.user?.username).toBe('bob'));
  });

  it('clears the user and drives on sign-out', async () => {
    const { result } = await renderSignedIn({ activeDrive: ACTIVE_DRIVE });
    act(() => mock.emitAuth('SIGNED_OUT', null));
    await waitFor(() => expect(result.current.auth.user).toBeNull());
    expect(result.current.drive.currentDrive).toBeNull();
  });

  it('surfaces sign-in errors', async () => {
    mock.auth.signInWithPassword.mockResolvedValue({ error: new Error('Invalid login credentials') });
    const { result } = renderHook(useApp, { wrapper });
    await waitFor(() => expect(result.current.auth.loading).toBe(false));
    await expect(result.current.auth.signIn('bob@example.com', 'wrong')).rejects.toThrow('Invalid login credentials');
  });
});

describe('startDrive', () => {
  it('inserts a drive for the user with the current GPS position', async () => {
    mockGeolocation({ latitude: 34.0522, longitude: -118.2437 });
    const { result } = await renderSignedIn();
    mock.onQuery(q =>
      q.calls[0][0] === 'insert' ? { data: ACTIVE_DRIVE, error: null } : { data: [ACTIVE_DRIVE], error: null }
    );

    await act(() => result.current.drive.startDrive());

    const [insert] = mock.find('drives', 'insert');
    expect(insert.calls[0][1]).toEqual({
      user_id: USER.id,
      start_latitude: 34.0522,
      start_longitude: -118.2437,
    });
    expect(result.current.drive.currentDrive).toEqual(ACTIVE_DRIVE);
    expect(result.current.drive.drives).toEqual([ACTIVE_DRIVE]);
  });

  it('still starts the drive, without coordinates, when location is denied', async () => {
    mockGeolocation('denied');
    const { result } = await renderSignedIn();
    mock.onQuery(q => (q.calls[0][0] === 'insert' ? { data: ACTIVE_DRIVE, error: null } : { data: [], error: null }));

    await act(() => result.current.drive.startDrive());

    expect(mock.find('drives', 'insert')[0].calls[0][1]).toEqual({
      user_id: USER.id,
      start_latitude: null,
      start_longitude: null,
    });
    expect(result.current.drive.currentDrive).toEqual(ACTIVE_DRIVE);
  });

  it('throws and leaves no active drive when the insert fails', async () => {
    mockGeolocation({ latitude: 1, longitude: 2 });
    const { result } = await renderSignedIn();
    mock.onQuery(() => ({ data: null, error: new Error('row-level security') }));

    await expect(act(() => result.current.drive.startDrive())).rejects.toThrow('row-level security');
    expect(result.current.drive.currentDrive).toBeNull();
  });

  it('does nothing when signed out', async () => {
    const { result } = renderHook(useApp, { wrapper });
    await waitFor(() => expect(result.current.auth.loading).toBe(false));
    await act(() => result.current.drive.startDrive());
    expect(mock.find('drives', 'insert')).toHaveLength(0);
  });
});

describe('stopDrive', () => {
  it('stamps the end time and end position on the active drive', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2025-07-07T10:30:00.000Z') });
    mockGeolocation({ latitude: 36.1699, longitude: -115.1398 });
    const { result } = await renderSignedIn({ activeDrive: ACTIVE_DRIVE });

    await act(() => result.current.drive.stopDrive());

    const [update] = mock.find('drives', 'update');
    expect(update.calls[0][1]).toEqual({
      end_time: '2025-07-07T10:30:00.000Z',
      end_latitude: 36.1699,
      end_longitude: -115.1398,
    });
    expect(update.calls).toContainEqual(['eq', 'id', ACTIVE_DRIVE.id]);
    expect(result.current.drive.currentDrive).toBeNull();
  });

  it('keeps the drive active when the update fails', async () => {
    mockGeolocation('denied');
    const { result } = await renderSignedIn({ activeDrive: ACTIVE_DRIVE });
    mock.onQuery(q => (q.calls[0][0] === 'update' ? { error: new Error('offline') } : { data: [], error: null }));

    await expect(act(() => result.current.drive.stopDrive())).rejects.toThrow('offline');
    expect(result.current.drive.currentDrive).toEqual(ACTIVE_DRIVE);
  });

  it('does nothing without an active drive', async () => {
    const { result } = await renderSignedIn();
    await act(() => result.current.drive.stopDrive());
    expect(mock.find('drives', 'update')).toHaveLength(0);
  });
});

describe('addStop', () => {
  it('inserts a stop on the active drive with category, notes and position', async () => {
    mockGeolocation({ latitude: 35.1, longitude: -116.2 });
    const { result } = await renderSignedIn({ activeDrive: ACTIVE_DRIVE });

    await act(() => result.current.drive.addStop('gas', 'Pilot #42'));

    expect(mock.find('stops', 'insert')[0].calls[0][1]).toEqual({
      drive_id: ACTIVE_DRIVE.id,
      category: 'gas',
      notes: 'Pilot #42',
      latitude: 35.1,
      longitude: -116.2,
    });
  });

  it('rejects when there is no active drive', async () => {
    const { result } = await renderSignedIn();
    await expect(result.current.drive.addStop('food')).rejects.toThrow('No active drive found');
    expect(mock.find('stops', 'insert')).toHaveLength(0);
  });

  it('propagates insert errors such as an RLS rejection', async () => {
    mockGeolocation('denied');
    const { result } = await renderSignedIn({ activeDrive: ACTIVE_DRIVE });
    mock.onQuery(q => (q.calls[0][0] === 'insert' ? { error: new Error('violates row-level security') } : { data: [], error: null }));

    await expect(act(() => result.current.drive.addStop('rest'))).rejects.toThrow('violates row-level security');
  });
});

describe('hooks outside the provider', () => {
  it('throw a clear error', () => {
    expect(() => renderHook(() => useDrive())).toThrow('useDrive must be used within an AppContextProvider');
    expect(() => renderHook(() => useAuth())).toThrow('useAuth must be used within an AppContextProvider');
  });
});
