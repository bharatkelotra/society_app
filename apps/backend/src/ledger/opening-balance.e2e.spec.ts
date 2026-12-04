import request from 'supertest';
import { LedgerService } from './ledger.service';
import { todayIst } from '../common/dates';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Opening balance (e2e)', () => {
  let ctx: TestCtx;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const put = (body: Record<string, unknown>, who = 'admin') => api().put('/api/v1/society/opening-balance').set(as(who)).send(body);
  const get = async () => (await api().get('/api/v1/society/opening-balance').set(as('admin')).expect(200)).body;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9600000001', roles: ['ADMIN'] })).id;
    await createUser(ctx, { mobile: '9600000002', roles: ['GENERAL_MEMBER'] });
    for (const [who, mobile] of [['admin', '9600000001'], ['general', '9600000002']]) {
      tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile, password: 'Password123!' }).expect(200)).body.accessToken;
    }
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('is empty before it is set', async () => {
    const b = await get();
    expect(b.amount).toBeNull();
    expect(b.cashBalance).toBe('0.00');
  });

  it('only the Admin changes it; everyone can read it (D-089)', async () => {
    await put({ amount: '1000.00' }, 'general').expect(403);
    await api().get('/api/v1/society/opening-balance').set(as('general')).expect(200);
  });

  it('sets the first balance without a reason and shows it as cash', async () => {
    const b = (await put({ amount: '250000.00', asOfDate: '2026-12-01' }).expect(200)).body;
    expect(b.amount).toBe('250000.00');
    expect(b.asOfDate).toBe('2026-12-01');
    expect(b.cashBalance).toBe('250000.00');
    expect((await api().get('/api/v1/loans/cash-position').set(as('admin')).expect(200)).body.availableCash).toBe('250000.00');
  });

  it('rejects a change without a reason, and a no-op', async () => {
    await put({ amount: '260000.00' }).expect(400);
    await put({ amount: '250000.00', asOfDate: '2026-12-01', reason: 'same again' }).expect(422);
  });

  it('corrects the amount: old entry reversed, new one posted, history kept', async () => {
    const b = (await put({ amount: '260000.50', asOfDate: '2026-12-01', reason: 'Recounted the bank passbook' }).expect(200)).body;
    expect(b.amount).toBe('260000.50');
    expect(b.cashBalance).toBe('260000.50');
    expect(b.history.map((h: { status: string }) => h.status).sort()).toEqual(['ACTIVE', 'REVERSED']);
    const rows = await ctx.prisma.financialTransaction.findMany({ where: { societyId: ctx.societyId }, orderBy: { createdAt: 'asc' } });
    expect(rows.map((r) => r.transactionType)).toEqual(['OPENING_BALANCE', 'REVERSAL', 'OPENING_BALANCE']);
    const audit = await ctx.prisma.auditLog.findMany({ where: { societyId: ctx.societyId, recordType: 'opening_balance' } });
    expect(audit.map((a) => a.action).sort()).toEqual(['opening_balance.change', 'opening_balance.set']);
  });

  it('cannot be lowered below what the society has already spent', async () => {
    const ledger = ctx.app.get(LedgerService);
    await ledger.post({ societyId: ctx.societyId, type: 'OTHER_PAYMENT', direction: 'OUT', amount: '200000.00', transactionDate: todayIst(), createdBy: adminId });
    const res = await put({ amount: '100000.00', reason: 'wrong figure' }).expect(422);
    expect(res.body.error.code).toBe('insufficient_cash');
    expect((await get()).amount).toBe('260000.50'); // unchanged: the whole change rolled back
    expect((await get()).cashBalance).toBe('60000.50');
    await put({ amount: '210000.00', reason: 'adjusted' }).expect(200);
    expect((await get()).cashBalance).toBe('10000.00');
  });

  it('rejects bad amounts', async () => {
    await put({ amount: '-5', reason: 'abc' }).expect(400);
    await put({ amount: '10.123', reason: 'abc' }).expect(400);
  });
});
