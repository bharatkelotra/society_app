import { randomUUID } from 'crypto';
import request from 'supertest';
import { addMonths, currentMonthIst, todayIst, toDate } from '../common/dates';
import { LedgerService } from './ledger.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

/** Small seeded generator so a failing simulation can be replayed. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('Phase 6: balance, expenses, manual entries, reconciliation, snapshots (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const key = () => `k-${randomUUID()}`;
  const post = (who: string, path: string, body: Record<string, unknown> = {}) => api().post(`/api/v1/${path}`).set(as(who)).set('Idempotency-Key', key()).send(body);
  const get = (who: string, path: string) => api().get(`/api/v1/${path}`).set(as(who));
  const today = todayIst();
  const thisMonth = currentMonthIst();
  let n = 0;
  const mobile = () => `8${String(100000000 + ++n * 13).padStart(9, '0')}`;
  const cash = async () => Number((await get('admin', 'society/balance').expect(200)).body.cashBalance);

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9800000001', roles: ['ADMIN'] })).id;
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9800000001', password: 'Password123!' }).expect(200)).body.accessToken;
    const m = (await api().post('/api/v1/members').set(as('admin')).send({ name: 'Plain Member', mobileNumber: mobile(), joiningDate: '2025-01-01' }).expect(201)).body;
    await createUser(ctx, { mobile: m.mobileNumber, roles: ['GENERAL_MEMBER'], memberId: m.id });
    tokens.member = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('roles', () => {
    it('every member can read everything; only the Admin changes anything (D-089)', async () => {
      for (const path of ['society/balance', 'society/reconciliation', 'ledger', 'expenses', 'expense-categories', 'snapshots']) {
        await get('member', path).expect(200);
      }
      await post('member', 'ledger/other-income', { amount: '10', date: today, description: 'x1x' }).expect(403);
      await post('member', 'ledger/other-payment', { amount: '10', date: today, description: 'x1x' }).expect(403);
      await post('member', 'ledger/adjustments', { amount: '10', direction: 'IN', date: today, description: 'x1x' }).expect(403);
      await post('member', 'expenses', {}).expect(403);
      await post('member', 'snapshots/generate', { month: '2020-01' }).expect(403);
      await api().post('/api/v1/expense-categories').set(as('member')).send({ name: 'Nope' }).expect(403);
    });
  });

  describe('expense categories', () => {
    it('can be added, renamed and switched off; names are unique ignoring case', async () => {
      const c = (await api().post('/api/v1/expense-categories').set(as('admin')).send({ name: 'Maintenance' }).expect(201)).body;
      expect(c).toMatchObject({ name: 'Maintenance', active: true });
      await api().post('/api/v1/expense-categories').set(as('admin')).send({ name: 'maintenance' }).expect(409);
      const r = (await api().patch(`/api/v1/expense-categories/${c.id}`).set(as('admin')).send({ name: 'Repairs' }).expect(200)).body;
      expect(r.name).toBe('Repairs');
      const other = (await api().post('/api/v1/expense-categories').set(as('admin')).send({ name: 'Events' }).expect(201)).body;
      await api().patch(`/api/v1/expense-categories/${other.id}`).set(as('admin')).send({ name: 'REPAIRS' }).expect(409);
      await api().patch(`/api/v1/expense-categories/${other.id}`).set(as('admin')).send({}).expect(400);
      const off = (await api().patch(`/api/v1/expense-categories/${other.id}`).set(as('admin')).send({ active: false }).expect(200)).body;
      expect(off.active).toBe(false);
      expect((await get('admin', 'expense-categories').expect(200)).body.map((x: { name: string }) => x.name)).toEqual(['Events', 'Repairs']);
    });
  });

  describe('expenses and manual entries', () => {
    let repairs: string;
    let events: string;
    beforeAll(async () => {
      const cats = (await get('admin', 'expense-categories').expect(200)).body as { id: string; name: string }[];
      repairs = cats.find((c) => c.name === 'Repairs')!.id;
      events = cats.find((c) => c.name === 'Events')!.id;
      await ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount: '10000', transactionDate: today, createdBy: adminId });
    });

    it('an expense posts at once and reduces cash', async () => {
      const before = await cash();
      const res = await post('admin', 'expenses', { categoryId: repairs, amount: '1200.50', expenseDate: today, payee: 'Raju Plumber', description: 'Pipe repair' }).expect(201);
      expect(res.body).toMatchObject({ amount: '1200.50', status: 'POSTED', payee: 'Raju Plumber', category: { name: 'Repairs' } });
      expect(await cash()).toBeCloseTo(before - 1200.5, 2);
      const entry = await ctx.prisma.financialTransaction.findFirst({ where: { societyId: ctx.societyId, transactionType: 'EXPENSE' } });
      expect(entry).toMatchObject({ direction: 'OUT', referenceType: 'expense' });
      expect((await get('admin', `expenses?categoryId=${repairs}`).expect(200)).body.meta.total).toBe(1);
    });

    it('is refused for a future date, an inactive category, bad input, or when cash is short', async () => {
      await post('admin', 'expenses', { categoryId: repairs, amount: '10', expenseDate: addMonths(thisMonth, 2), description: 'future' }).expect(422);
      await post('admin', 'expenses', { categoryId: events, amount: '10', expenseDate: today, description: 'inactive' }).expect(422);
      await post('admin', 'expenses', { categoryId: repairs, amount: '0', expenseDate: today, description: 'zero' }).expect(400);
      await post('admin', 'expenses', { categoryId: repairs, amount: '10', expenseDate: today, description: 'x' }).expect(400);
      await post('admin', 'expenses', { categoryId: randomUUID(), amount: '10', expenseDate: today, description: 'nocat' }).expect(404);
      const r = await post('admin', 'expenses', { categoryId: repairs, amount: '99999999', expenseDate: today, description: 'too much' }).expect(422);
      expect(r.body.error.code).toBe('insufficient_cash');
    });

    it('two spends at the same time cannot overdraw the cash', async () => {
      const have = await cash();
      const each = (Math.floor(have) * 0.6).toFixed(2);
      const results = await Promise.all([1, 2].map(() => post('admin', 'expenses', { categoryId: repairs, amount: each, expenseDate: today, description: 'parallel spend' })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(await cash()).toBeGreaterThanOrEqual(0);
    });

    it('replaying the same Idempotency-Key posts once', async () => {
      const k = key();
      const body = { categoryId: repairs, amount: '5.00', expenseDate: today, description: 'once only' };
      const before = await cash();
      const a = await api().post('/api/v1/expenses').set(as('admin')).set('Idempotency-Key', k).send(body).expect(201);
      const b = await api().post('/api/v1/expenses').set(as('admin')).set('Idempotency-Key', k).send(body).expect(201);
      expect(b.body.id).toBe(a.body.id);
      expect(await cash()).toBeCloseTo(before - 5, 2);
    });

    it('can be reversed once, with a reason; the cash comes back', async () => {
      const e = (await post('admin', 'expenses', { categoryId: repairs, amount: '40.00', expenseDate: today, description: 'to undo' }).expect(201)).body;
      const before = await cash();
      await post('admin', `expenses/${e.id}/reverse`, {}).expect(400);
      const r = await post('admin', `expenses/${e.id}/reverse`, { reason: 'Entered twice' }).expect(200);
      expect(r.body).toMatchObject({ status: 'REVERSED', reversalReason: 'Entered twice' });
      expect(await cash()).toBeCloseTo(before + 40, 2);
      await post('admin', `expenses/${e.id}/reverse`, { reason: 'again again' }).expect(409);
    });

    it('other income, other payment and adjustments need a description and respect the cash', async () => {
      const before = await cash();
      const inc = (await post('admin', 'ledger/other-income', { amount: '300', date: today, description: 'Hall rent' }).expect(201)).body;
      expect(inc).toMatchObject({ type: 'OTHER_INCOME', direction: 'IN' });
      await post('admin', 'ledger/other-income', { amount: '300', date: today }).expect(400);
      const pay = (await post('admin', 'ledger/other-payment', { amount: '100', date: today, description: 'Donation' }).expect(201)).body;
      expect(pay).toMatchObject({ type: 'OTHER_PAYMENT', direction: 'OUT' });
      const up = (await post('admin', 'ledger/adjustments', { amount: '7', direction: 'IN', date: today, description: 'Rounding fix' }).expect(201)).body;
      expect(up.type).toBe('ADJUSTMENT');
      expect(await cash()).toBeCloseTo(before + 300 - 100 + 7, 2);
      const bad = await post('admin', 'ledger/other-payment', { amount: '99999999', date: today, description: 'huge' }).expect(422);
      expect(bad.body.error.code).toBe('insufficient_cash');
      await post('admin', 'ledger/adjustments', { amount: '99999999', direction: 'OUT', date: today, description: 'huge adj' }).expect(422);
      await post('admin', 'ledger/adjustments', { amount: '5', date: today, description: 'no direction' }).expect(400);
    });

    it('manual entries can be reversed; entries owned by other records cannot', async () => {
      const inc = (await post('admin', 'ledger/other-income', { amount: '50', date: today, description: 'Scrap sale' }).expect(201)).body;
      const before = await cash();
      const r = await post('admin', `ledger/${inc.id}/reverse`, { reason: 'Wrong amount' }).expect(200);
      expect(r.body.status).toBe('REVERSED');
      expect(await cash()).toBeCloseTo(before - 50, 2);
      await post('admin', `ledger/${inc.id}/reverse`, { reason: 'again again' }).expect(409);
      const exp = await ctx.prisma.financialTransaction.findFirstOrThrow({ where: { societyId: ctx.societyId, transactionType: 'EXPENSE', status: 'POSTED' } });
      const refused = await post('admin', `ledger/${exp.id}/reverse`, { reason: 'trying' }).expect(422);
      expect(refused.body.error.code).toBe('use_source_screen');
      await post('admin', `ledger/${randomUUID()}/reverse`, { reason: 'unknown' }).expect(404);
    });

    it('reversing income is refused when the cash is no longer there', async () => {
      const bal = await cash();
      const inc = (await post('admin', 'ledger/other-income', { amount: '777', date: today, description: 'Temporary' }).expect(201)).body;
      await post('admin', 'ledger/other-payment', { amount: (bal + 700).toFixed(2), date: today, description: 'Spend it' }).expect(201);
      const r = await post('admin', `ledger/${inc.id}/reverse`, { reason: 'Undo income' }).expect(422);
      expect(r.body.error.code).toBe('insufficient_cash');
    });

    it('the history lists and filters entries, newest first', async () => {
      const all = (await get('admin', 'ledger?pageSize=100').expect(200)).body;
      expect(all.meta.total).toBeGreaterThan(5);
      const exps = (await get('admin', 'ledger?type=EXPENSE&direction=OUT').expect(200)).body;
      expect(exps.data.every((e: { type: string }) => e.type === 'EXPENSE')).toBe(true);
      const reversed = (await get('admin', 'ledger?status=REVERSED').expect(200)).body;
      expect(reversed.data.every((e: { status: string }) => e.status === 'REVERSED')).toBe(true);
      const none = (await get('admin', `ledger?from=${addMonths(thisMonth, 1)}`).expect(200)).body;
      expect(none.meta.total).toBe(0);
    });
  });

  describe('balance and reconciliation', () => {
    it('shows cash, live totals and loans as a receivable, never as cash', async () => {
      const b = (await get('admin', 'society/balance').expect(200)).body;
      const t = b.totals;
      const sum = Number(t.openingBalance) + Number(t.collections) + Number(t.penalties) + Number(t.emiPrincipal) + Number(t.emiInterest) + Number(t.otherIncome) + Number(t.adjustmentsNet) - Number(t.loansDisbursed) - Number(t.expenses) - Number(t.otherPayments);
      expect(Number(b.cashBalance)).toBeCloseTo(sum, 2);
      expect(b.availableForLoans).toBe(b.cashBalance);
      expect(b.loanPrincipalOutstanding).toBe('0.00');
    });

    it('reports no discrepancy after all of the above', async () => {
      const r = (await get('admin', 'society/reconciliation').expect(200)).body;
      expect(r.checks.length).toBeGreaterThanOrEqual(9);
      expect(r.checks.filter((c: { ok: boolean }) => !c.ok)).toEqual([]);
      expect(r.ok).toBe(true);
    });

    it('notices a ledger entry that no record explains', async () => {
      await ledger.post({ societyId: ctx.societyId, type: 'COLLECTION', direction: 'IN', amount: '1.00', transactionDate: today, createdBy: adminId });
      const r = (await get('admin', 'society/reconciliation').expect(200)).body;
      expect(r.ok).toBe(false);
      expect(r.checks.find((c: { code: string }) => c.code === 'collections')).toMatchObject({ ok: false, difference: '1.00' });
    });
  });

  describe('monthly snapshots', () => {
    const month = addMonths(thisMonth, -2).slice(0, 7);
    const day = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
    let first: Record<string, any>;

    it('refuses a month that has not finished, and bad input', async () => {
      const r = await post('admin', 'snapshots/generate', { month: thisMonth.slice(0, 7) }).expect(422);
      expect(r.body.error.code).toBe('month_not_finished');
      await post('admin', 'snapshots/generate', { month: '2026-13' }).expect(400);
    });

    it('opening + movements = closing, and closing equals the ledger at month end', async () => {
      // A separate society's worth of dated entries: build a known month inside this one.
      await ledger.post({ societyId: ctx.societyId, type: 'OTHER_INCOME', direction: 'IN', amount: '1000', transactionDate: day(3), createdBy: adminId, description: 'snapshot test' });
      const exp = await ledger.post({ societyId: ctx.societyId, type: 'EXPENSE', direction: 'OUT', amount: '250', transactionDate: day(5), createdBy: adminId, description: 'snapshot test' });
      await ctx.prisma.$transaction((tx) => ledger.reverse({ societyId: ctx.societyId, transactionId: exp.id, reason: 'later fix', createdBy: adminId, date: today }, tx));
      const res = await post('admin', 'snapshots/generate', { month }).expect(201);
      first = res.body;
      expect(first).toMatchObject({ month, version: 1, periodStart: `${month}-01`, otherIncome: '1000.00', expensesPaid: '250.00', reversalsNet: '0.00' });
      const lhs = Number(first.openingCash) + Number(first.otherIncome) - Number(first.expensesPaid) + Number(first.adjustmentsNet) + Number(first.reversalsNet) + Number(first.collectionsReceived) + Number(first.penaltiesReceived) + Number(first.emiPrincipalReceived) + Number(first.emiInterestReceived) - Number(first.loansDisbursed) - Number(first.otherPayments) + Number(first.openingBalanceEntries);
      expect(Number(first.closingCash)).toBeCloseTo(lhs, 2);
    });

    it('is immutable; running the month again adds a new version and leaves the old one alone', async () => {
      const again = (await post('admin', 'snapshots/generate', { month }).expect(201)).body;
      expect(again.version).toBe(2);
      // The expense was reversed after month end, so the new version reflects the later ledger but version 1 never changes.
      expect((await get('admin', `snapshots/${first.id}`).expect(200)).body).toEqual(first);
      await expect(ctx.prisma.monthlySnapshot.update({ where: { id: first.id }, data: { closingCash: 1 } })).rejects.toThrow();
      await expect(ctx.prisma.monthlySnapshot.delete({ where: { id: first.id } })).rejects.toThrow();
      const list = (await get('admin', 'snapshots').expect(200)).body as { id: string; version: number }[];
      expect(list.filter((s) => s.id === first.id || s.id === again.id)).toHaveLength(2);
      await get('admin', `snapshots/${randomUUID()}`).expect(404);
    });
  });
});

/** Randomised end-to-end run: loans, payments, reversals, expenses and manual entries in random order; every check must hold. */
describe('Phase 6: randomised money simulation (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  let token = '';
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const post = (path: string, body: Record<string, unknown> = {}) => api().post(`/api/v1/${path}`).set(auth()).set('Idempotency-Key', `k-${randomUUID()}`).send(body);
  const get = (path: string) => api().get(`/api/v1/${path}`).set(auth());
  const today = todayIst();
  const disbursedOn = `${addMonths(currentMonthIst(), -3).slice(0, 8)}15`;

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9800000002', roles: ['ADMIN'] })).id;
    token = (await api().post('/api/v1/auth/login').send({ mobile: '9800000002', password: 'Password123!' }).expect(200)).body.accessToken;
    await ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount: '3000000', transactionDate: today, createdBy: adminId });
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it.each([11, 2026, 90210])('keeps every reconciliation check green (seed %i)', async (seed) => {
    const rand = rng(seed);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
    const cat = (await api().post('/api/v1/expense-categories').set(auth()).send({ name: `Sim ${seed}` }).expect(201)).body.id as string;
    const loans: { id: string }[] = [];
    let counter = 0;
    const master = (await api().post('/api/v1/members').set(auth()).send({ name: `Sim master ${seed}`, mobileNumber: `7${String(seed % 100).padStart(2, '0')}9999999`, joiningDate: '2025-01-01' }).expect(201)).body as { id: string };
    const newMember = async () =>
      (await api().post('/api/v1/members').set(auth()).send({ name: `Sim ${seed}-${++counter}`, mobileNumber: `7${String(seed % 100).padStart(2, '0')}${String(counter).padStart(7, '0')}`, joiningDate: '2025-01-01', masterMemberId: master.id }).expect(201)).body as { id: string };

    for (let step = 0; step < 40; step++) {
      const roll = rand();
      if (roll < 0.15 || loans.length === 0) {
        const m = await newMember();
        const principal = pick([20000, 30000, 50000]);
        const loan = (await post('loans', { beneficiaryMemberId: m.id, accountCount: 2, principalAmount: String(principal), emiAmount: String(principal / 10) })).body;
        await post(`loans/${loan.id}/approve`).expect(200);
        const d = await post(`loans/${loan.id}/disburse`, { disbursementDate: disbursedOn });
        if (d.status === 200) loans.push(loan);
      } else if (roll < 0.5) {
        const loan = pick(loans);
        const dues = (await get(`loans/${loan.id}/dues`)).body as { id: string; status: string; principalDue: string }[];
        const due = dues.find((x) => x.status === 'PENDING');
        if (due) {
          const extra = rand() < 0.3 ? { principalAmount: String(Number(due.principalDue) + 1000) } : {};
          await post('loan-payments', { dueId: due.id, paymentMode: 'CASH', paymentDate: today, ...extra });
        }
      } else if (roll < 0.62) {
        const loan = pick(loans);
        const pays = ((await get(`loan-payments?loanId=${loan.id}&status=CONFIRMED`)).body.data ?? []) as { id: string }[];
        if (pays.length) await post(`loan-payments/${pays[0].id}/reverse`, { reason: 'simulated mistake' });
      } else if (roll < 0.72) {
        const loan = pick(loans);
        await post(`loans/${loan.id}/foreclose`, { paymentMode: 'CASH', paymentDate: today, description: 'simulated early closure' });
      } else if (roll < 0.86) {
        await post('expenses', { categoryId: cat, amount: (50 + Math.floor(rand() * 5000)).toFixed(2), expenseDate: today, description: 'simulated expense' });
      } else if (roll < 0.93) {
        await post('ledger/other-income', { amount: (10 + Math.floor(rand() * 900)).toFixed(2), date: today, description: 'simulated income' });
      } else {
        const list = (await get('expenses?status=POSTED&pageSize=5')).body.data as { id: string }[];
        if (list.length) await post(`expenses/${pick(list).id}/reverse`, { reason: 'simulated reversal' });
      }
      if (step % 8 === 7) {
        const r = (await get('society/reconciliation').expect(200)).body;
        expect(r.checks.filter((c: { ok: boolean }) => !c.ok)).toEqual([]);
        expect(Number((await get('society/balance').expect(200)).body.cashBalance)).toBeGreaterThanOrEqual(0);
      }
    }
    // The run really moved money in several ways, so the checks above were not vacuous.
    expect(await ctx.prisma.loanPayment.count({ where: { societyId: ctx.societyId } })).toBeGreaterThan(0);
    expect(await ctx.prisma.expense.count({ where: { societyId: ctx.societyId } })).toBeGreaterThan(0);
    const final = (await get('society/reconciliation').expect(200)).body;
    expect(final.ok).toBe(true);
    // The ledger-derived principal owed equals what the loans say.
    const out = final.checks.find((c: { code: string }) => c.code === 'outstanding_principal');
    expect(out.difference).toBe('0.00');
  });
});
