import request from 'supertest';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Auth (e2e)', () => {
  let ctx: TestCtx;
  const api = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetUsers(ctx.prisma);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  const login = (mobile: string, password = 'Password123!') =>
    api().post('/api/v1/auth/login').send({ mobile, password });

  it('health is public', async () => {
    await api().get('/api/v1/health').expect(200, { status: 'ok' });
  });

  it('logs in and returns the current user with roles', async () => {
    await createUser(ctx, { mobile: '9000000001', roles: ['ADMIN'] });
    const res = await login('9000000001').expect(200);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));

    const me = await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body).toMatchObject({ mobile: '9000000001', roles: ['ADMIN'] });
  });

  it('rejects wrong password and unknown user with the same 401', async () => {
    await createUser(ctx, { mobile: '9000000002' });
    const a = await login('9000000002', 'wrong-password').expect(401);
    const b = await login('9000000999').expect(401);
    expect(a.body.error.message).toBe(b.body.error.message);
    expect(a.body.error.code).toBe('unauthorized');
  });

  it('rejects invalid input with the validation envelope', async () => {
    const res = await api().post('/api/v1/auth/login').send({ mobile: '123', password: '' }).expect(400);
    expect(res.body.error.code).toBe('validation_failed');
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('locks the account after repeated failures', async () => {
    await createUser(ctx, { mobile: '9000000003' });
    for (let i = 0; i < 3; i++) await login('9000000003', 'bad-password').expect(401);
    const res = await login('9000000003').expect(429); // correct password still blocked while locked
    expect(res.body.error.code).toBe('account_locked');
  });

  it('requires a token and rejects tampered or garbage tokens', async () => {
    await api().get('/api/v1/auth/me').expect(401);
    await api().get('/api/v1/auth/me').set('Authorization', 'Bearer not.a.jwt').expect(401);
    await createUser(ctx, { mobile: '9000000004' });
    const { body } = await login('9000000004').expect(200);
    const tampered = body.accessToken.slice(0, -3) + 'abc';
    await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${tampered}`).expect(401);
  });

  it('blocks a deactivated user immediately even with a valid token', async () => {
    const user = await createUser(ctx, { mobile: '9000000005' });
    const { body } = await login('9000000005').expect(200);
    await ctx.prisma.user.update({ where: { id: user.id }, data: { status: 'INACTIVE' } });
    await api().get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`).expect(401);
  });

  describe('refresh tokens', () => {
    it('rotates, and re-use of an old token revokes the whole chain', async () => {
      await createUser(ctx, { mobile: '9000000006' });
      const first = (await login('9000000006').expect(200)).body;
      const second = (await api().post('/api/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(200)).body;
      expect(second.refreshToken).not.toBe(first.refreshToken);

      // replay the already-rotated token -> rejected and family revoked
      await api().post('/api/v1/auth/refresh').send({ refreshToken: first.refreshToken }).expect(401);
      await api().post('/api/v1/auth/refresh').send({ refreshToken: second.refreshToken }).expect(401);
    });

    it('logout revokes the refresh token', async () => {
      await createUser(ctx, { mobile: '9000000007' });
      const t = (await login('9000000007').expect(200)).body;
      await api()
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${t.accessToken}`)
        .send({ refreshToken: t.refreshToken })
        .expect(204);
      await api().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken }).expect(401);
    });
  });

  it('changes password, signs out other sessions, and accepts the new password', async () => {
    await createUser(ctx, { mobile: '9000000008' });
    const t = (await login('9000000008').expect(200)).body;
    await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${t.accessToken}`)
      .send({ currentPassword: 'Password123!', newPassword: 'NewPassword456!' })
      .expect(204);
    await api().post('/api/v1/auth/refresh').send({ refreshToken: t.refreshToken }).expect(401);
    await login('9000000008', 'Password123!').expect(401);
    await login('9000000008', 'NewPassword456!').expect(200);
  });

  it('writes audit rows for login activity', async () => {
    const user = await createUser(ctx, { mobile: '9000000009' });
    await login('9000000009').expect(200);
    const rows = await ctx.prisma.auditLog.findMany({ where: { recordId: user.id, action: 'auth.login' } });
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });
});
