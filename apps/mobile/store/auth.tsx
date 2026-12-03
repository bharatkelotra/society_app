import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AuthTokens, CurrentUser, LoginInput } from '@society/shared';
import { api, session } from '../services/api/client';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface AuthState {
  status: Status;
  user: CurrentUser | null;
  signIn: (input: LoginInput) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<CurrentUser | null>(null);

  const loadUser = useCallback(async () => {
    const me = await api<CurrentUser>('/auth/me');
    setUser(me);
    setStatus('signedIn');
  }, []);

  useEffect(() => {
    session.setExpiredHandler(() => {
      setUser(null);
      setStatus('signedOut');
    });
    (async () => {
      try {
        if (await session.load()) await loadUser();
        else setStatus('signedOut');
      } catch {
        setStatus('signedOut');
      }
    })();
  }, [loadUser]);

  const signIn = useCallback(
    async (input: LoginInput) => {
      const tokens = await api<AuthTokens>('/auth/login', { body: input, auth: false });
      await session.save(tokens);
      await loadUser();
    },
    [loadUser],
  );

  const signOut = useCallback(async () => {
    try {
      await api('/auth/logout', { body: { refreshToken: await session.getRefreshToken() } });
    } catch {
      /* sign out locally even if the server is unreachable */
    }
    await session.clear();
    setUser(null);
    setStatus('signedOut');
  }, []);

  const value = useMemo(
    () => ({ status, user, signIn, signOut, refreshUser: loadUser }),
    [status, user, signIn, signOut, loadUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
