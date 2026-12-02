import type { CurrentUser } from '@society/shared';

export type AuthUser = CurrentUser;

export interface AccessTokenPayload {
  sub: string; // user id
  sid: string; // society id
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      id?: string;
    }
  }
}
