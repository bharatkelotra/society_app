import Constants from 'expo-constants';
import type { ApiErrorBody, AuthTokens } from '@society/shared';
import { secureStorage } from '../platform';

export const API_URL: string =
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? 'http://10.0.2.2:3000/api/v1';

const ACCESS_KEY = 'access_token';
const REFRESH_KEY = 'refresh_token';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { field?: string; issue: string }[],
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let onSessionExpired: (() => void) | null = null;
let refreshing: Promise<boolean> | null = null;

export const session = {
  setExpiredHandler(fn: () => void) {
    onSessionExpired = fn;
  },
  async load(): Promise<boolean> {
    accessToken = await secureStorage.get(ACCESS_KEY);
    return !!(await secureStorage.get(REFRESH_KEY));
  },
  async save(t: AuthTokens) {
    accessToken = t.accessToken;
    await secureStorage.set(ACCESS_KEY, t.accessToken);
    await secureStorage.set(REFRESH_KEY, t.refreshToken);
  },
  async clear() {
    accessToken = null;
    await secureStorage.remove(ACCESS_KEY);
    await secureStorage.remove(REFRESH_KEY);
  },
  getRefreshToken: () => secureStorage.get(REFRESH_KEY),
  /** For image requests that need the bearer token in a header. */
  getAccessToken: () => accessToken,
};

async function tryRefresh(): Promise<boolean> {
  // Share one refresh between concurrent 401s: the server rotates tokens, so parallel refreshes would trip reuse detection.
  refreshing ??= (async () => {
    try {
      const refreshToken = await secureStorage.get(REFRESH_KEY);
      if (!refreshToken) return false;
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      await session.save((await res.json()) as AuthTokens);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

export async function api<T>(
  path: string,
  opts: { method?: string; body?: unknown; rawBody?: Uint8Array; contentType?: string; idempotencyKey?: string; auth?: boolean } = {},
): Promise<T> {
  const doFetch = () =>
    fetch(`${API_URL}${path}`, {
      method: opts.method ?? (opts.body || opts.rawBody ? 'POST' : 'GET'),
      headers: {
        'content-type': opts.rawBody ? (opts.contentType ?? 'application/octet-stream') : 'application/json',
        ...(opts.auth !== false && accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
      },
      body: (opts.rawBody as unknown as BodyInit | undefined) ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
    });

  let res: Response;
  try {
    res = await doFetch();
  } catch (e) {
    if (__DEV__) console.warn('[api] request failed', opts.method ?? 'GET', path, e);
    throw new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection.');
  }

  if (res.status === 401 && opts.auth !== false) {
    if (await tryRefresh()) {
      res = await doFetch();
    }
    if (res.status === 401) {
      await session.clear();
      onSessionExpired?.();
    }
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = (json as ApiErrorBody | undefined)?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? 'Request failed', err?.details);
  }
  return json as T;
}
