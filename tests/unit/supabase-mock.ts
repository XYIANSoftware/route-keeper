import { vi } from 'vitest';

type Result = { data?: unknown; error?: unknown; count?: number };
export interface RecordedQuery {
  table: string;
  calls: [method: string, ...args: unknown[]][];
}

/**
 * Minimal stand-in for the Supabase query builder: every method chains, the
 * builder is awaitable, and each query is recorded so tests can assert on it.
 * `respond` decides what a finished query resolves to.
 */
export function createSupabaseMock() {
  const queries: RecordedQuery[] = [];
  let respond: (query: RecordedQuery) => Result = () => ({ data: null, error: null });
  let authListener: ((event: string, session: unknown) => void) | undefined;

  const from = (table: string) => {
    const query: RecordedQuery = { table, calls: [] };
    queries.push(query);
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'insert', 'update', 'delete', 'eq', 'is', 'order', 'limit', 'single']) {
      builder[method] = (...args: unknown[]) => {
        query.calls.push([method, ...args]);
        return builder;
      };
    }
    builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(respond(query)).then(resolve, reject);
    return builder;
  };

  const auth = {
    getSession: vi.fn(async (): Promise<{ data: { session: unknown }; error: unknown }> => ({
      data: { session: null },
      error: null,
    })),
    onAuthStateChange: vi.fn((listener: (event: string, session: unknown) => void) => {
      authListener = listener;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
    signInWithPassword: vi.fn(async (): Promise<{ error: unknown }> => ({ error: null })),
    signUp: vi.fn(),
    signOut: vi.fn(async (): Promise<{ error: unknown }> => ({ error: null })),
  };

  return {
    client: { from, auth },
    queries,
    auth,
    onQuery(handler: (query: RecordedQuery) => Result) {
      respond = handler;
    },
    emitAuth(event: string, session: unknown) {
      authListener?.(event, session);
    },
    /** Queries on `table` whose first call is `method` (insert, update, select). */
    find(table: string, method: string) {
      return queries.filter(q => q.table === table && q.calls[0]?.[0] === method);
    },
    reset() {
      queries.length = 0;
      respond = () => ({ data: null, error: null });
    },
  };
}

export function mockGeolocation(position: { latitude: number; longitude: number } | 'denied') {
  const getCurrentPosition = vi.fn(
    (success: (pos: { coords: { latitude: number; longitude: number } }) => void, failure?: (err: unknown) => void) => {
      if (position === 'denied') failure?.({ code: 1, message: 'User denied Geolocation' });
      else success({ coords: position });
    }
  );
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
  return getCurrentPosition;
}
