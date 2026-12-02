import { Body, Controller, Get, Post } from '@nestjs/common';
import request from 'supertest';
import { Idempotent } from '../idempotency/idempotency.interceptor';
import { Roles } from '../auth/decorators';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

let executions = 0;

@Controller('test')
class TestController {
  @Get('admin-only')
  @Roles('ADMIN')
  adminOnly() {
    return { ok: true };
  }

  @Get('masters-or-admin')
  @Roles('ADMIN', 'MASTER_MEMBER')
  mastersOrAdmin() {
    return { ok: true };
  }

  @Get('any-user')
  anyUser() {
    return { ok: true };
  }

  @Post('pay')
  @Idempotent()
  pay(@Body() body: { amount: string; fail?: boolean }) {
    executions += 1;
    if (body.fail) throw new Error('boom');
    return { receipt: `R-${executions}`, amount: body.amount };
  }
}

describe('RBAC and idempotency (e2e)', () => {
  let ctx: TestCtx;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createTestApp([TestController]);
    await resetUsers(ctx.prisma);
    for (const [name, role, mobile] of [
      ['admin', 'ADMIN', '9100000001'],
      ['master', 'MASTER_MEMBER', '9100000002'],
      ['member', 'GENERAL_MEMBER', '9100000003'],
    ] as const) {
      await createUser(ctx, { mobile, roles: [role] });
      const res = await api().post('/api/v1/auth/login').send({ mobile, password: 'Password123!' }).expect(200);
      tokens[name] = res.body.accessToken;
    }
  });
  afterAll(async () => {
    await resetUsers(ctx.prisma);
    await ctx.app.close();
  });

  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  describe('role matrix', () => {
    const cases: [string, string, string, number][] = [
      ['anonymous', '/api/v1/test/any-user', '', 401],
      ['admin', '/api/v1/test/admin-only', 'admin', 200],
      ['master', '/api/v1/test/admin-only', 'master', 403],
      ['member', '/api/v1/test/admin-only', 'member', 403],
      ['admin', '/api/v1/test/masters-or-admin', 'admin', 200],
      ['master', '/api/v1/test/masters-or-admin', 'master', 200],
      ['member', '/api/v1/test/masters-or-admin', 'member', 403],
      ['member', '/api/v1/test/any-user', 'member', 200],
    ];
    it.each(cases)('%s -> %s = %i', async (_label, path, who, status) => {
      const req = api().get(path);
      if (who) req.set(as(who));
      await req.expect(status);
    });
  });

  describe('idempotency', () => {
    const post = (key: string | undefined, body: object) => {
      const r = api().post('/api/v1/test/pay').set(as('admin'));
      if (key) r.set('Idempotency-Key', key);
      return r.send(body);
    };

    it('requires the header', async () => {
      const res = await post(undefined, { amount: '500.00' }).expect(400);
      expect(res.body.error.code).toBe('idempotency_key_required');
    });

    it('replays the original response and executes the handler once', async () => {
      const before = executions;
      const first = await post('key-replay-0001', { amount: '500.00' }).expect(201);
      const second = await post('key-replay-0001', { amount: '500.00' }).expect(201);
      expect(second.body).toEqual(first.body);
      expect(second.headers['idempotent-replayed']).toBe('true');
      expect(executions).toBe(before + 1);
    });

    it('rejects the same key with a different body', async () => {
      await post('key-reuse-00001', { amount: '500.00' }).expect(201);
      const res = await post('key-reuse-00001', { amount: '900.00' }).expect(409);
      expect(res.body.error.code).toBe('idempotency_key_reuse');
    });

    it('serializes concurrent duplicates: one executes, the other is told it is in progress or replayed', async () => {
      const before = executions;
      const [a, b] = await Promise.all([
        post('key-parallel-001', { amount: '700.00' }),
        post('key-parallel-001', { amount: '700.00' }),
      ]);
      expect(executions).toBe(before + 1);
      expect([a.status, b.status].sort()).toEqual(expect.arrayContaining([201]));
      for (const r of [a, b]) expect([201, 409]).toContain(r.status);
    });

    it('releases the key when the handler fails so the client can retry', async () => {
      await post('key-fail-000001', { amount: '1.00', fail: true }).expect(500);
      await post('key-fail-000001', { amount: '1.00' }).expect(201);
    });
  });
});
