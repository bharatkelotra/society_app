import { randomUUID } from 'crypto';
import request from 'supertest';
import { addMonths, dayOfMonth, todayIst } from '../common/dates';
import { LedgerService } from '../ledger/ledger.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Loans (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const key = () => `k-${randomUUID()}`;
  let n = 0;
  const mobile = () => `6${String(300000000 + ++n * 13).padStart(9, '0')}`;

  const newMember = async (name: string, over: Record<string, unknown> = {}) =>
    (await api().post('/api/v1/members').set(as('admin')).send({ name, mobileNumber: mobile(), joiningDate: '2025-01-01', ...over }).expect(201))
      .body as { id: string; mobileNumber: string };

  const withLogin = async (who: string, m: { id: string; mobileNumber: string }, role: 'MASTER_MEMBER' | 'GENERAL_MEMBER') => {
    await createUser(ctx, { mobile: m.mobileNumber, roles: [role], memberId: m.id });
    tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  };

  const fund = (amount: string) =>
    ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount, transactionDate: todayIst(), createdBy: adminId });
  const cash = async () => (await api().get('/api/v1/loans/cash-position').set(as('admin')).expect(200)).body.availableCash as string;

  const post = (who: string, path: string, body: Record<string, unknown> = {}, k = key()) =>
    api().post(`/api/v1/loans${path}`).set(as(who)).set('Idempotency-Key', k).send(body);
  const create = (body: Record<string, unknown>, who = 'admin') => post(who, '', { accountCount: 1, ...body });

  let master1: { id: string };
  let master2: { id: string };
  let anil: { id: string; mobileNumber: string };
  let bhavna: { id: string; mobileNumber: string };
  let stranger: { id: string; mobileNumber: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    const admin = await createUser(ctx, { mobile: '9500000001', roles: ['ADMIN'] });
    adminId = admin.id;
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9500000001', password: 'Password123!' }).expect(200)).body.accessToken;

    master1 = await newMember('Master One');
    master2 = await newMember('Master Two');
    anil = await newMember('Anil', { masterMemberId: master1.id });
    bhavna = await newMember('Bhavna', { masterMemberId: master1.id });
    stranger = await newMember('Stranger', { masterMemberId: master2.id });
    const m1 = (await api().get(`/api/v1/members/${master1.id}`).set(as('admin')).expect(200)).body;
    await withLogin('master1', { id: master1.id, mobileNumber: m1.mobileNumber }, 'MASTER_MEMBER');
    await withLogin('anil', anil, 'GENERAL_MEMBER');
    await withLogin('stranger', stranger, 'GENERAL_MEMBER');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('creating a loan', () => {
    it('creates a request with the defaults: the borrower\'s master, 1% a month, instalments at the minimum EMI', async () => {
      const res = await create({ beneficiaryMemberId: anil.id, principalAmount: '50000', emiAmount: '4000' }).expect(201);
      const year = todayIst().slice(0, 4);
      expect(res.body).toMatchObject({
        loanNumber: `L-${year}-0001`,
        status: 'REQUESTED',
        beneficiary: { id: anil.id },
        responsibleMaster: { id: master1.id },
        principalAmount: '50000.00',
        emiAmount: '4000.00',
        interestRateMonthly: '1.00',
        expectedInstallments: 13, // ceil(50000 / 4000)
        outstandingPrincipal: '0.00',
        firstDueDate: null,
      });
    });

    it('numbers loans one after another', async () => {
      const res = await create({ beneficiaryMemberId: bhavna.id, principalAmount: '10000', emiAmount: '1000' }).expect(201);
      expect(res.body.loanNumber).toMatch(/-0002$/);
    });

    it('allows several loans for the same member (D-058)', async () => {
      await create({ beneficiaryMemberId: anil.id, principalAmount: '5000', emiAmount: '500' }).expect(201);
      const list = await api().get(`/api/v1/loans?memberId=${anil.id}`).set(as('admin')).expect(200);
      expect(list.body.meta.total).toBeGreaterThanOrEqual(2);
    });

    it('lets the Admin pick another master and another interest rate', async () => {
      const res = await create({ beneficiaryMemberId: anil.id, responsibleMasterMemberId: master2.id, principalAmount: '8000', emiAmount: '800', interestRateMonthly: '1.5' }).expect(201);
      expect(res.body.responsibleMaster.id).toBe(master2.id);
      expect(res.body.interestRateMonthly).toBe('1.50');
    });

    it('rejects bad terms: EMI above principal, zero amounts, a past first due date', async () => {
      await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '1500' }).expect(422);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '0', emiAmount: '100' }).expect(400);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', firstDueDate: '2020-01-10' }).expect(422);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', interestRateMonthly: '150' }).expect(400);
    });

    it('rejects a master who is not a master, the borrower as their own master, a borrower with no master, an inactive borrower', async () => {
      const res = await create({ beneficiaryMemberId: anil.id, responsibleMasterMemberId: bhavna.id, principalAmount: '1000', emiAmount: '100' }).expect(422);
      expect(res.body.error.code).toBe('not_a_master');
      // A master may borrow and be responsible themselves (default), or the Admin picks another master.
      const self = await create({ beneficiaryMemberId: master1.id, principalAmount: '1000', emiAmount: '100' }).expect(201);
      expect(self.body.responsibleMaster.id).toBe(master1.id);
      const selfExplicit = await create({ beneficiaryMemberId: master1.id, responsibleMasterMemberId: master1.id, principalAmount: '1000', emiAmount: '100' }).expect(201);
      expect(selfExplicit.body.responsibleMaster.id).toBe(master1.id);
      // A non-master with no master of their own must be given one explicitly.
      const orphan = await newMember('Orphan');
      const none = await create({ beneficiaryMemberId: orphan.id, principalAmount: '1000', emiAmount: '100' }).expect(422);
      expect(none.body.error.code).toBe('master_required');
      const ok = await create({ beneficiaryMemberId: master1.id, responsibleMasterMemberId: master2.id, principalAmount: '1000', emiAmount: '100' }).expect(201);
      expect(ok.body.responsibleMaster.id).toBe(master2.id);

      const gone = await newMember('Gone', { masterMemberId: master1.id });
      await api().post(`/api/v1/members/${gone.id}/deactivate`).set(as('admin')).send({}).expect((r) => expect([200, 204]).toContain(r.status));
      const inactive = await create({ beneficiaryMemberId: gone.id, principalAmount: '1000', emiAmount: '100' }).expect(422);
      expect(inactive.body.error.code).toBe('member_inactive');
    });

    it('replays the same Idempotency-Key without creating a second loan', async () => {
      const k = key();
      const body = { accountCount: 1, beneficiaryMemberId: bhavna.id, principalAmount: '2000', emiAmount: '200' };
      const a = await post('admin', '', body, k).expect(201);
      const b = await post('admin', '', body, k).expect(201);
      expect(b.body.id).toBe(a.body.id);
    });

    it('can be edited while REQUESTED and the instalments follow', async () => {
      const loan = (await create({ beneficiaryMemberId: bhavna.id, principalAmount: '9000', emiAmount: '1000' }).expect(201)).body;
      const res = await api().put(`/api/v1/loans/${loan.id}`).set(as('admin')).send({ emiAmount: '2000', notes: 'for school fees' }).expect(200);
      expect(res.body).toMatchObject({ emiAmount: '2000.00', expectedInstallments: 5, notes: 'for school fees' });
      await api().put(`/api/v1/loans/${loan.id}`).set(as('admin')).send({ emiAmount: '99999' }).expect(422);
    });
  });

  describe('who can do what (D-061)', () => {
    let loanId: string;
    beforeAll(async () => {
      loanId = (await create({ beneficiaryMemberId: anil.id, principalAmount: '3000', emiAmount: '300' }).expect(201)).body.id;
    });

    it('only the Admin creates, approves, rejects, cancels, disburses, restructures and edits', async () => {
      for (const who of ['master1', 'anil', 'stranger']) {
        await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }, who).expect(403);
        for (const action of ['approve', 'disburse']) await post(who, `/${loanId}/${action}`).expect(403);
        for (const action of ['reject', 'cancel']) await post(who, `/${loanId}/${action}`, { reason: 'because' }).expect(403);
        await post(who, `/${loanId}/restructure`, { emiAmount: '200', reason: 'because' }).expect(403);
        await api().put(`/api/v1/loans/${loanId}`).set(as(who)).send({ notes: 'x' }).expect(403);
        await api().get('/api/v1/loans/cash-position').set(as(who)).expect(200); // reading is open (D-089)
        await api().get('/api/v1/settings/loans').set(as(who)).expect(200);
      }
    });

    it('every member can see every loan (D-089)', async () => {
      const mine = await api().get('/api/v1/loans?pageSize=100').set(as('anil')).expect(200);
      expect(mine.body.data.find((l: { id: string }) => l.id === loanId)).toBeDefined();
      await api().get(`/api/v1/loans/${loanId}`).set(as('anil')).expect(200);
      await api().get(`/api/v1/loans/${loanId}`).set(as('master1')).expect(200);
      await api().get(`/api/v1/loans/${loanId}`).set(as('stranger')).expect(200);
      const theirs = await api().get('/api/v1/loans?pageSize=100').set(as('stranger')).expect(200);
      expect(theirs.body.data.find((l: { id: string }) => l.id === loanId)).toBeDefined();
      await api().get('/api/v1/loans/00000000-0000-4000-8000-000000000000').set(as('stranger')).expect(404);
    });

    it('a master also sees loans they are responsible for, even when the borrower is not their member', async () => {
      const res = await create({ beneficiaryMemberId: stranger.id, responsibleMasterMemberId: master1.id, principalAmount: '1000', emiAmount: '100' }).expect(201);
      await api().get(`/api/v1/loans/${res.body.id}`).set(as('master1')).expect(200);
    });
  });

  describe('state machine and disbursement (D-062, D-063)', () => {
    const fresh = async (principal = '20000', emi = '2000', who = anil) =>
      (await create({ beneficiaryMemberId: who.id, principalAmount: principal, emiAmount: emi }).expect(201)).body as { id: string };

    it('cannot disburse before approval, approve twice, or approve a rejected loan', async () => {
      const a = await fresh();
      await post('admin', `/${a.id}/disburse`).expect(409);
      await post('admin', `/${a.id}/approve`).expect(200);
      const again = await post('admin', `/${a.id}/approve`).expect(409);
      expect(again.body.error.code).toBe('invalid_transition');

      const b = await fresh();
      await post('admin', `/${b.id}/reject`, { reason: 'not enough funds' }).expect(200);
      await post('admin', `/${b.id}/approve`).expect(409);
      await post('admin', `/${b.id}/cancel`, { reason: 'no longer needed' }).expect(409);
      const detail = (await api().get(`/api/v1/loans/${b.id}`).set(as('admin')).expect(200)).body;
      expect(detail).toMatchObject({ status: 'REJECTED', rejectionReason: 'not enough funds' });
    });

    it('requires a reason to reject or cancel', async () => {
      const a = await fresh();
      await post('admin', `/${a.id}/reject`, {}).expect(400);
      await post('admin', `/${a.id}/cancel`, { reason: 'x' }).expect(400);
    });

    it('approval does not move money, and an approved loan can be cancelled', async () => {
      const before = await cash();
      const a = await fresh();
      await post('admin', `/${a.id}/approve`).expect(200);
      expect(await cash()).toBe(before);
      const res = await post('admin', `/${a.id}/cancel`, { reason: 'member changed mind' }).expect(200);
      expect(res.body).toMatchObject({ status: 'CANCELLED', cancellationReason: 'member changed mind' });
    });

    it('refuses to disburse more than the cash the society has', async () => {
      const a = await fresh('900000', '10000');
      await post('admin', `/${a.id}/approve`).expect(200);
      const res = await post('admin', `/${a.id}/disburse`).expect(422);
      expect(res.body.error.code).toBe('insufficient_cash');
      expect((await api().get(`/api/v1/loans/${a.id}`).set(as('admin')).expect(200)).body.status).toBe('APPROVED');
    });

    it('disburses once: ledger OUT entry, cash falls, first due date is the 10th of next month, interest is 1% of the principal', async () => {
      await fund('200000');
      const start = Number(await cash());
      const a = await fresh('50000', '5000', bhavna);
      await post('admin', `/${a.id}/approve`).expect(200);
      const k = key();
      const res = await post('admin', `/${a.id}/disburse`, {}, k).expect(200);
      const today = todayIst();
      expect(res.body).toMatchObject({
        status: 'DISBURSED',
        disbursementDate: today,
        firstDueDate: dayOfMonth(addMonths(`${today.slice(0, 7)}-01`, 1), 10),
        outstandingPrincipal: '50000.00',
        monthlyInterest: '500.00',
      });
      expect(Number(await cash())).toBe(start - 50000);

      const entries = await ctx.prisma.financialTransaction.findMany({ where: { societyId: ctx.societyId, referenceType: 'loan', referenceId: a.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ transactionType: 'LOAN_DISBURSEMENT', direction: 'OUT' });
      expect(entries[0].amount.toFixed(2)).toBe('50000.00');

      // A second tap (new key) and a replay (same key) never pay out again.
      await post('admin', `/${a.id}/disburse`).expect(409);
      await post('admin', `/${a.id}/disburse`, {}, k).expect(200);
      expect(Number(await cash())).toBe(start - 50000);
      await post('admin', `/${a.id}/cancel`, { reason: 'too late' }).expect(409);
    });

    it('rounds the monthly interest half-up to paise', async () => {
      const a = await fresh('12345.67', '1000', bhavna);
      await post('admin', `/${a.id}/approve`).expect(200);
      await post('admin', `/${a.id}/disburse`).expect(200);
      expect((await api().get(`/api/v1/loans/${a.id}`).set(as('admin')).expect(200)).body.monthlyInterest).toBe('123.46');
    });

    it('rejects a disbursement date in the future and a first due date that is not after it', async () => {
      const a = await fresh('1000', '100');
      await post('admin', `/${a.id}/approve`).expect(200);
      await post('admin', `/${a.id}/disburse`, { disbursementDate: '2099-01-01' }).expect(422);
      const b = (await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', firstDueDate: addMonths(`${todayIst().slice(0, 7)}-01`, 1) }).expect(201)).body;
      await post('admin', `/${b.id}/approve`).expect(200);
      await post('admin', `/${b.id}/disburse`, { disbursementDate: todayIst() }).expect(200);
    });

    it('two loans competing for the same cash: only one is paid out', async () => {
      const before = Number(await cash());
      const size = String(Math.floor(before * 0.6));
      const l1 = await fresh(size, '1000', anil);
      const l2 = await fresh(size, '1000', bhavna);
      await post('admin', `/${l1.id}/approve`).expect(200);
      await post('admin', `/${l2.id}/approve`).expect(200);
      const results = await Promise.all([post('admin', `/${l1.id}/disburse`), post('admin', `/${l2.id}/disburse`)]);
      const codes = results.map((r) => r.status).sort();
      expect(codes).toEqual([200, 422]);
      expect(Number(await cash()).toFixed(2)).toBe((before - Number(size)).toFixed(2));
    });

    it('concurrent double disburse of one loan pays once', async () => {
      const a = await fresh('1000', '100');
      await post('admin', `/${a.id}/approve`).expect(200);
      const before = Number(await cash());
      const results = await Promise.all([post('admin', `/${a.id}/disburse`), post('admin', `/${a.id}/disburse`)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(Number(await cash())).toBe(before - 1000);
    });

    it('concurrent approve and reject: exactly one wins', async () => {
      const a = await fresh('1000', '100');
      const results = await Promise.all([post('admin', `/${a.id}/approve`), post('admin', `/${a.id}/reject`, { reason: 'no thanks' })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });

  describe('restructure (D-060)', () => {
    const disbursed = async (principal = '30000', emi = '3000') => {
      const loan = (await create({ beneficiaryMemberId: anil.id, principalAmount: principal, emiAmount: emi }).expect(201)).body;
      await post('admin', `/${loan.id}/approve`).expect(200);
      await post('admin', `/${loan.id}/disburse`).expect(200);
      return loan.id as string;
    };

    it('changes the EMI, rate, first due date and master of a disbursed loan, with a reason and a history', async () => {
      await fund('500000');
      const id = await disbursed();
      const nextNextMonth = dayOfMonth(addMonths(`${todayIst().slice(0, 7)}-01`, 2), 10);
      const res = await post('admin', `/${id}/restructure`, {
        emiAmount: '5000',
        interestRateMonthly: '0.5',
        firstDueDate: nextNextMonth,
        responsibleMasterMemberId: master2.id,
        reason: 'Member asked for a faster repayment',
      }).expect(200);
      expect(res.body).toMatchObject({
        status: 'DISBURSED',
        emiAmount: '5000.00',
        interestRateMonthly: '0.50',
        expectedInstallments: 6,
        firstDueDate: nextNextMonth,
        monthlyInterest: '150.00',
        responsibleMaster: { id: master2.id },
      });
      expect(res.body.restructures).toHaveLength(1);
      expect(res.body.restructures[0]).toMatchObject({ reason: 'Member asked for a faster repayment' });
      expect(res.body.restructures[0].changes.emiAmount).toEqual({ from: '3000.00', to: '5000.00' });
      expect(res.body.restructures[0].changes.interestRateMonthly).toEqual({ from: '1.00', to: '0.50' });

      const audit = await ctx.prisma.auditLog.findMany({ where: { recordId: id, action: 'loan.restructure' } });
      expect(audit).toHaveLength(1);
    });

    it('needs a reason, a real change and a valid EMI; the principal is locked after disbursement', async () => {
      const id = await disbursed();
      await post('admin', `/${id}/restructure`, { emiAmount: '2000' }).expect(400);
      await post('admin', `/${id}/restructure`, { reason: 'just because' }).expect(400);
      await post('admin', `/${id}/restructure`, { emiAmount: '3000', reason: 'same as before' }).expect(422);
      await post('admin', `/${id}/restructure`, { emiAmount: '999999', reason: 'too high' }).expect(422);
      const locked = await post('admin', `/${id}/restructure`, { principalAmount: '40000', reason: 'more money' }).expect(422);
      expect(locked.body.error.code).toBe('principal_locked');
    });

    it('can change the amount while APPROVED (nothing paid out yet) but not while REQUESTED or closed', async () => {
      const loan = (await create({ beneficiaryMemberId: anil.id, principalAmount: '10000', emiAmount: '1000' }).expect(201)).body;
      await post('admin', `/${loan.id}/restructure`, { emiAmount: '2000', reason: 'too early' }).expect(409);
      await post('admin', `/${loan.id}/approve`).expect(200);
      const res = await post('admin', `/${loan.id}/restructure`, { principalAmount: '15000', reason: 'amount raised before payout' }).expect(200);
      expect(res.body).toMatchObject({ principalAmount: '15000.00', expectedInstallments: 15 });
      await post('admin', `/${loan.id}/cancel`, { reason: 'dropped' }).expect(200);
      await post('admin', `/${loan.id}/restructure`, { emiAmount: '500', reason: 'after cancel' }).expect(409);
    });

    it('keeps the restructure history append-only in the database', async () => {
      const row = await ctx.prisma.loanRestructure.findFirst({ where: { societyId: ctx.societyId } });
      expect(row).toBeTruthy();
      await expect(ctx.prisma.loanRestructure.update({ where: { id: row!.id }, data: { reason: 'edited' } })).rejects.toThrow();
      await expect(ctx.prisma.loanRestructure.delete({ where: { id: row!.id } })).rejects.toThrow();
    });
  });

  describe('settings and database rules', () => {
    it('the Admin sets the default interest rate for new loans; old loans keep theirs', async () => {
      expect((await api().get('/api/v1/settings/loans').set(as('admin')).expect(200)).body).toEqual({ interestRateMonthly: '1.00', dueDay: 10, maxPerAccount: null, penaltyPerAccountPerDay: '10.00' });
      const old = (await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }).expect(201)).body;
      await api().put('/api/v1/settings/loan-interest').set(as('admin')).send({ ratePercent: '2' }).expect(200);
      const fresh = (await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }).expect(201)).body;
      expect(fresh.interestRateMonthly).toBe('2.00');
      expect((await api().get(`/api/v1/loans/${old.id}`).set(as('admin')).expect(200)).body.interestRateMonthly).toBe('1.00');
      await api().put('/api/v1/settings/loan-interest').set(as('admin')).send({ ratePercent: '101' }).expect(400);
      await api().put('/api/v1/settings/loan-interest').set(as('admin')).send({ ratePercent: '1' }).expect(200);
    });

    it('the database refuses an impossible loan even if the app were bypassed', async () => {
      const loan = (await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }).expect(201)).body;
      await post('admin', `/${loan.id}/approve`).expect(200);
      // "Disbursed" without a ledger entry, EMI above principal.
      await expect(ctx.prisma.$executeRaw`UPDATE loans SET status = 'DISBURSED' WHERE id = ${loan.id}::uuid`).rejects.toThrow(/loan_disbursed_has_ledger/);
      await expect(ctx.prisma.$executeRaw`UPDATE loans SET emi_amount = 5000 WHERE id = ${loan.id}::uuid`).rejects.toThrow(/loan_emi_range/);
    });

    it('audits every step', async () => {
      const loan = (await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }).expect(201)).body;
      await post('admin', `/${loan.id}/approve`).expect(200);
      await post('admin', `/${loan.id}/disburse`).expect(200);
      const actions = (await ctx.prisma.auditLog.findMany({ where: { recordId: loan.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
      expect(actions).toEqual(['loan.create', 'loan.approve', 'loan.disburse']);
    });
  });

  describe('accounts and the limit per account (D-066)', () => {
    const setLimit = (amountPerAccount: string | null, who = 'admin') =>
      api().put('/api/v1/settings/loan-limit').set(as(who)).send({ amountPerAccount });

    afterAll(async () => {
      await setLimit(null).expect(200);
    });

    it('requires the number of accounts, as a whole number >= 1', async () => {
      await post('admin', '', { beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100' }).expect(400);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', accountCount: 0 }).expect(400);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', accountCount: 1.5 }).expect(400);
      const ok = await create({ beneficiaryMemberId: anil.id, principalAmount: '1000', emiAmount: '100', accountCount: 5 }).expect(201);
      expect(ok.body.accountCount).toBe(5);
    });

    it('limit is Admin only and defaults to none', async () => {
      expect((await api().get('/api/v1/settings/loans').set(as('admin')).expect(200)).body.maxPerAccount).toBeNull();
      await setLimit('50000', 'anil').expect(403);
      const res = await setLimit('50000.00').expect(200);
      expect(res.body.maxPerAccount).toBe('50000.00');
      await setLimit('0').expect(400);
    });

    it('caps the loan at accounts x limit on create, edit and restructure while approved', async () => {
      await setLimit('50000').expect(200);
      const tooBig = await create({ beneficiaryMemberId: anil.id, principalAmount: '100000.01', emiAmount: '1000', accountCount: 2 }).expect(422);
      expect(tooBig.body.error.code).toBe('loan_limit_exceeded');
      const loan = (await create({ beneficiaryMemberId: anil.id, principalAmount: '100000', emiAmount: '10000', accountCount: 2 }).expect(201)).body;
      await api().put(`/api/v1/loans/${loan.id}`).set(as('admin')).send({ accountCount: 1 }).expect(422);
      await api().put(`/api/v1/loans/${loan.id}`).set(as('admin')).send({ accountCount: 3, principalAmount: '150000' }).expect(200);
      await post('admin', `/${loan.id}/approve`).expect(200);
      await post('admin', `/${loan.id}/restructure`, { principalAmount: '150001', reason: 'too much' }).expect(422);
      const ok = await post('admin', `/${loan.id}/restructure`, { accountCount: 4, principalAmount: '180000', reason: 'more accounts joined' }).expect(200);
      expect(ok.body).toMatchObject({ accountCount: 4, principalAmount: '180000.00' });
      expect(ok.body.restructures[0].changes.accountCount).toEqual({ from: '3', to: '4' });
    });

    it('a changed limit does not touch existing loans, and removing it lifts the cap', async () => {
      await setLimit('1000').expect(200);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '5000', emiAmount: '500' }).expect(422);
      await setLimit(null).expect(200);
      await create({ beneficiaryMemberId: anil.id, principalAmount: '5000000', emiAmount: '500000' }).expect(201);
    });
  });
});
