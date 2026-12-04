import { randomUUID } from 'crypto';
import request from 'supertest';
import { addMonths, currentMonthIst, todayIst } from '../common/dates';
import { LedgerService } from '../ledger/ledger.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Dashboard, reports and member history (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const post = (who: string, path: string, body: Record<string, unknown> = {}) => api().post(`/api/v1/${path}`).set(as(who)).set('Idempotency-Key', `k-${randomUUID()}`).send(body);
  const get = (who: string, path: string) => api().get(`/api/v1/${path}`).set(as(who));
  const today = todayIst();
  const thisMonth = currentMonthIst();
  const disbursedOn = `${addMonths(thisMonth, -3).slice(0, 8)}15`;
  let n = 0;
  const mobile = () => `6${String(300000000 + ++n * 19).padStart(9, '0')}`;
  const newMember = async (name: string, over: Record<string, unknown> = {}) =>
    (await api().post('/api/v1/members').set(as('admin')).send({ name, mobileNumber: mobile(), joiningDate: '2025-01-01', ...over }).expect(201)).body as { id: string; mobileNumber: string };
  const login = async (who: string, m: { id: string; mobileNumber: string }, role: 'MASTER_MEMBER' | 'GENERAL_MEMBER') => {
    await createUser(ctx, { mobile: m.mobileNumber, roles: [role], memberId: m.id });
    tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  };

  let master1: { id: string; mobileNumber: string };
  let master2: { id: string; mobileNumber: string };
  let anil: { id: string; mobileNumber: string };
  let bhavna: { id: string; mobileNumber: string };
  let outsider: { id: string; mobileNumber: string };
  let loanId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9810000001', roles: ['ADMIN'] })).id;
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9810000001', password: 'Password123!' }).expect(200)).body.accessToken;
    await ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount: '500000', transactionDate: addMonths(thisMonth, -5), createdBy: adminId });
    master1 = await newMember('Master One');
    master2 = await newMember('Master Two');
    anil = await newMember('Anil', { masterMemberId: master1.id });
    bhavna = await newMember('Bhavna', { masterMemberId: master1.id });
    outsider = await newMember('Outsider', { masterMemberId: master2.id });
    await login('master1', master1, 'MASTER_MEMBER');
    await login('master2', master2, 'MASTER_MEMBER');
    await login('anil', anil, 'GENERAL_MEMBER');
    await login('outsider', outsider, 'GENERAL_MEMBER');

    // Anil pays this month's contribution (recorded by the Admin).
    const due = (await get('admin', `collections?month=${thisMonth}&memberId=${anil.id}`).expect(200)).body.data[0];
    await post('admin', 'payments', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
    // Anil's loan: 50,000, 3 months old, two monthly payments... pay the first one.
    const loan = (await post('admin', 'loans', { beneficiaryMemberId: anil.id, accountCount: 2, principalAmount: '50000', emiAmount: '5000' }).expect(201)).body;
    loanId = loan.id;
    await post('admin', `loans/${loanId}/approve`).expect(200);
    await post('admin', `loans/${loanId}/disburse`, { disbursementDate: disbursedOn }).expect(200);
    const dues = (await get('admin', `loans/${loanId}/dues`).expect(200)).body as { id: string }[];
    await post('admin', 'loan-payments', { dueId: dues[0].id, paymentMode: 'CASH', paymentDate: today }).expect(201);
    // An expense, other income, and a request that still waits.
    const cat = (await api().post('/api/v1/expense-categories').set(as('admin')).send({ name: 'Repairs' }).expect(201)).body;
    await post('admin', 'expenses', { categoryId: cat.id, amount: '700', expenseDate: today, description: 'Pipe fix' }).expect(201);
    await post('admin', 'ledger/other-income', { amount: '300', date: today, description: 'Hall rent' }).expect(201);
    await post('admin', 'loans', { beneficiaryMemberId: bhavna.id, accountCount: 1, principalAmount: '10000', emiAmount: '1000' }).expect(201);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('dashboard', () => {
    it('Admin: cash and loans owed are separate and match the balance', async () => {
      const d = (await get('admin', 'dashboard').expect(200)).body;
      const bal = (await get('admin', 'society/balance').expect(200)).body;
      expect(d.role).toBe('ADMIN');
      expect(d.cash).toEqual({ cashBalance: bal.cashBalance, availableForLoans: bal.availableForLoans });
      expect(d.loans.principalOutstanding).toBe(bal.loanPrincipalOutstanding);
      expect(d.loans.running).toBe(1);
      expect(d.loans.overdueDues.count).toBeGreaterThan(0);
      expect(d.thisMonth).toMatchObject({ expenses: '700.00', otherIncome: '300.00' });
      expect(d.waiting).toMatchObject({ loanRequests: 1, contributionClaims: 0, loanPaymentClaims: 0 });
      expect(Number(d.contributions.paid)).toBeGreaterThanOrEqual(500);
      expect(d.contributions.pendingMembers).toBeGreaterThanOrEqual(3);
    });

    it('every role sees the same society figures (D-089); personal extras are added for a member', async () => {
      const admin = (await get('admin', 'dashboard').expect(200)).body;
      for (const who of ['master1', 'master2', 'anil', 'outsider']) {
        const d = (await get(who, 'dashboard').expect(200)).body;
        expect(d.cash).toEqual(admin.cash);
        expect(d.loans).toEqual(admin.loans);
        expect(d.contributions).toEqual(admin.contributions);
        expect(d.thisMonth).toEqual(admin.thisMonth);
        expect(d.waiting).toBeNull(); // waiting claims are for the Admin only (D-090)
      }
      const m1 = (await get('master1', 'dashboard').expect(200)).body;
      expect(m1).toMatchObject({ role: 'MASTER', assignedMembers: 2, nextLoanDue: null });
      expect((await get('master2', 'dashboard').expect(200)).body.assignedMembers).toBe(1);
      const a = (await get('anil', 'dashboard').expect(200)).body;
      expect(a).toMatchObject({ role: 'MEMBER', totalContributed: '500.00', assignedMembers: null });
      expect(a.nextLoanDue).toMatchObject({ loanNumber: expect.any(String) });
      const o = (await get('outsider', 'dashboard').expect(200)).body;
      expect(o.totalContributed).toBe('0.00');
      expect(o.nextLoanDue).toBeNull();
    });
  });

  describe('reports', () => {
    it('monthly report: closing cash equals the balance and money in/out add up', async () => {
      const t = (await get('admin', `reports/monthly?month=${thisMonth.slice(0, 7)}`).expect(200)).body;
      const bal = (await get('admin', 'society/balance').expect(200)).body;
      const end = t.rows[t.rows.length - 1];
      expect(end.line).toBe('Cash at end of month');
      expect(end.money_in).toBe(bal.cashBalance);
      const by = (label: string) => t.rows.find((r: { line: string }) => r.line === label);
      expect(by('Expenses').money_out).toBe('700.00');
      expect(by('Other income').money_in).toBe('300.00');
      expect(t.rows.some((r: { line: string }) => r.line.includes('Repairs'))).toBe(true);
      await get('admin', `reports/monthly?month=${addMonths(thisMonth, 1).slice(0, 7)}`).expect(422);
      await get('admin', 'reports/monthly?month=2026-13').expect(400);
    });

    it('annual report: one row per month so far, last closing equals the balance', async () => {
      const t = (await get('admin', `reports/annual?year=${thisMonth.slice(0, 4)}`).expect(200)).body;
      const bal = (await get('admin', 'society/balance').expect(200)).body;
      expect(t.rows[t.rows.length - 1].closing).toBe(bal.cashBalance);
      for (let i = 1; i < t.rows.length; i++) expect(t.rows[i].opening).toBe(t.rows[i - 1].closing);
    });

    it('loan register: owed total equals the balance; repaid amounts come from confirmed payments', async () => {
      const t = (await get('admin', 'reports/loans').expect(200)).body;
      const bal = (await get('admin', 'society/balance').expect(200)).body;
      expect(t.totals.owed).toBe(bal.loanPrincipalOutstanding);
      const row = t.rows.find((r: { member: string }) => r.member.includes('Anil'));
      expect(row).toMatchObject({ amount: '50000.00', status: 'DISBURSED', principal_repaid: '5000.00', accounts: 2 });
      const requested = (await get('admin', 'reports/loans?status=REQUESTED').expect(200)).body;
      expect(requested.rows).toHaveLength(1);
    });

    it('EMI report lists the month\'s dues with paid / overdue status', async () => {
      const m = addMonths(thisMonth, -2).slice(0, 7);
      const t = (await get('admin', `reports/emi?month=${m}`).expect(200)).body;
      expect(t.rows).toHaveLength(1);
      expect(t.rows[0]).toMatchObject({ status: 'Paid', principal: '5000.00' });
      const next = (await get('admin', `reports/emi?month=${addMonths(thisMonth, -1).slice(0, 7)}`).expect(200)).body;
      expect(next.rows[0].status).toBe('Overdue');
      expect(next.rows[0].days_late).toBeGreaterThan(0);
    });

    it('member-wise report: contribution status and loan figures per member', async () => {
      const t = (await get('admin', 'reports/members').expect(200)).body;
      const anilRow = t.rows.find((r: { name: string }) => r.name === 'Anil');
      expect(anilRow).toMatchObject({ status: 'Paid', paid: '500.00', loan_owed: '45000.00' });
      expect(t.rows.find((r: { name: string }) => r.name === 'Bhavna').status).toBe('Pending');
      expect(t.totals.loan_owed).toBe('45000.00');
    });

    it('every report is open to every member (D-089)', async () => {
      for (const who of ['master1', 'anil', 'outsider']) {
        const all = (await get(who, 'reports/masters').expect(200)).body;
        expect(all.rows).toHaveLength(2);
        for (const p of ['monthly', 'annual', 'members', 'loans', 'emi']) await get(who, `reports/${p}`).expect(200);
      }
      const mine = (await get('master1', 'reports/masters').expect(200)).body.rows.find((r: { master: string }) => r.master.includes('Master One'));
      expect(mine).toMatchObject({ members: 2, loans: 1, owed: '45000.00' });
    });
  });

  describe('member history', () => {
    it('lists contributions, loan payout and payments with totals', async () => {
      const h = (await get('admin', `members/${anil.id}/transactions`).expect(200)).body;
      expect(h.totals).toMatchObject({ contributed: '500.00', loansReceived: '50000.00', principalRepaid: '5000.00', interestPaid: '500.00', loanPrincipalOutstanding: '45000.00' });
      const kinds = h.entries.map((e: { kind: string }) => e.kind);
      expect(kinds).toEqual(expect.arrayContaining(['CONTRIBUTION', 'LOAN_PAID_OUT', 'LOAN_PAYMENT']));
      const paidOut = h.entries.find((e: { kind: string }) => e.kind === 'LOAN_PAID_OUT');
      expect(paidOut.amount).toBe('-50000.00');
      const dates = h.entries.map((e: { date: string }) => e.date);
      expect([...dates].sort().reverse()).toEqual(dates);
    });

    it('visible to every member; unknown members are 404', async () => {
      for (const who of ['anil', 'master1', 'master2', 'outsider', 'admin']) await get(who, `members/${anil.id}/transactions`).expect(200);
      await get('admin', `members/${randomUUID()}/transactions`).expect(404);
    });
  });
});
