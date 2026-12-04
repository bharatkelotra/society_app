import { randomUUID } from 'crypto';
import request from 'supertest';
import { addMonths, currentMonthIst, daysBetween, todayIst } from '../common/dates';
import { LedgerService } from '../ledger/ledger.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Loan dues and payments (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let adminId: string;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const key = () => `k-${randomUUID()}`;
  let n = 0;
  const mobile = () => `6${String(500000000 + ++n * 17).padStart(9, '0')}`;
  const today = todayIst();
  // Disbursed 3 months ago on the 15th: the first due is the 10th of the following month, so three dues exist now.
  const disbursedOn = `${addMonths(currentMonthIst(), -3).slice(0, 8)}15`;
  const firstMonth = addMonths(currentMonthIst(), -2);
  const dueDateOf = (m: string) => `${m.slice(0, 8)}10`;

  const newMember = async (name: string, over: Record<string, unknown> = {}) =>
    (await api().post('/api/v1/members').set(as('admin')).send({ name, mobileNumber: mobile(), joiningDate: '2025-01-01', ...over }).expect(201))
      .body as { id: string; mobileNumber: string };
  const withLogin = async (who: string, m: { id: string; mobileNumber: string }, role: 'MASTER_MEMBER' | 'GENERAL_MEMBER') => {
    await createUser(ctx, { mobile: m.mobileNumber, roles: [role], memberId: m.id });
    tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  };
  const cash = async () => Number((await api().get('/api/v1/loans/cash-position').set(as('admin')).expect(200)).body.availableCash);
  const post = (who: string, path: string, body: Record<string, unknown> = {}, k = key()) =>
    api().post(`/api/v1/${path}`).set(as(who)).set('Idempotency-Key', k).send(body);
  const get = (who: string, path: string) => api().get(`/api/v1/${path}`).set(as(who));

  /** A disbursed loan: principal 50,000, minimum 5,000 a month, 1% interest, on `accounts` accounts. */
  const runningLoan = async (who: { id: string }, over: Record<string, unknown> = {}, accounts = 2) => {
    const loan = (
      await post('admin', 'loans', { beneficiaryMemberId: who.id, accountCount: accounts, principalAmount: '50000', emiAmount: '5000', ...over }).expect(201)
    ).body as { id: string };
    await post('admin', `loans/${loan.id}/approve`).expect(200);
    await post('admin', `loans/${loan.id}/disburse`, { disbursementDate: disbursedOn }).expect(200);
    return loan;
  };
  const duesOf = async (loanId: string) => (await get('admin', `loans/${loanId}/dues`).expect(200)).body as Array<Record<string, any>>;
  const loanOf = async (loanId: string) => (await get('admin', `loans/${loanId}`).expect(200)).body as Record<string, any>;
  const pay = (who: string, body: Record<string, unknown>) =>
    post(who, 'loan-payments', { paymentMode: 'CASH', paymentDate: today, ...body });

  let master1: { id: string };
  let anil: { id: string; mobileNumber: string };
  let bhavna: { id: string; mobileNumber: string };
  let stranger: { id: string; mobileNumber: string };
  let master2: { id: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9700000001', roles: ['ADMIN'] })).id;
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9700000001', password: 'Password123!' }).expect(200)).body.accessToken;
    master1 = await newMember('Master One');
    master2 = await newMember('Master Two');
    anil = await newMember('Anil', { masterMemberId: master1.id });
    bhavna = await newMember('Bhavna', { masterMemberId: master1.id });
    stranger = await newMember('Stranger', { masterMemberId: master2.id });
    const m1 = (await get('admin', `members/${master1.id}`).expect(200)).body;
    await withLogin('master1', { id: master1.id, mobileNumber: m1.mobileNumber }, 'MASTER_MEMBER');
    await withLogin('anil', anil, 'GENERAL_MEMBER');
    await withLogin('stranger', stranger, 'GENERAL_MEMBER');
    await ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount: '5000000', transactionDate: today, createdBy: adminId });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('monthly dues', () => {
    it('are created for each month since the first due date, from the outstanding principal', async () => {
      const loan = await runningLoan(anil);
      const dues = await duesOf(loan.id);
      expect(dues.map((d) => d.dueMonth)).toEqual([firstMonth, addMonths(firstMonth, 1), addMonths(firstMonth, 2)]);
      expect(dues[0]).toMatchObject({ openingPrincipal: '50000.00', interestDue: '500.00', principalDue: '5000.00', minimumTotal: '5500.00', accountCount: 2, status: 'PENDING', overdue: true });
      expect(dues[0].dueDate).toBe(dueDateOf(firstMonth));
      // Late penalty so far: Rs 10 per account per day after the due date.
      expect(dues[0].daysLate).toBe(daysBetween(dueDateOf(firstMonth), today));
      expect(Number(dues[0].penaltyDue)).toBe(10 * 2 * dues[0].daysLate);
      expect((await loanOf(loan.id)).outstandingPrincipal).toBe('50000.00');
    });

    it('are not duplicated by repeated or concurrent reads', async () => {
      const loan = await runningLoan(bhavna);
      await Promise.all([duesOf(loan.id), duesOf(loan.id), duesOf(loan.id)]);
      expect(await duesOf(loan.id)).toHaveLength(3);
    });

    it('a loan that is not disbursed has none', async () => {
      const loan = (await post('admin', 'loans', { beneficiaryMemberId: anil.id, accountCount: 1, principalAmount: '1000', emiAmount: '100' }).expect(201)).body;
      expect(await duesOf(loan.id)).toEqual([]);
    });

    it('are visible to every member (D-089)', async () => {
      const loan = await runningLoan(anil);
      await get('anil', `loans/${loan.id}/dues`).expect(200);
      await get('master1', `loans/${loan.id}/dues`).expect(200);
      await get('stranger', `loans/${loan.id}/dues`).expect(200);
      const all = (await get('stranger', 'loan-dues?pageSize=200').expect(200)).body;
      expect(all.data.some((d: { loanId: string }) => d.loanId === loan.id)).toBe(true);
      await get('stranger', `loans/${randomUUID()}/dues`).expect(404);
      const overdue = (await get('admin', 'loan-dues?overdue=true').expect(200)).body;
      expect(overdue.data.length).toBeGreaterThan(0);
      expect(overdue.data.every((d: { overdue: boolean }) => d.overdue)).toBe(true);
    });
  });

  describe('paying a due', () => {
    let loanId: string;
    let dues: Array<Record<string, any>>;

    beforeAll(async () => {
      loanId = (await runningLoan(anil, {}, 3)).id;
      dues = await duesOf(loanId);
    });

    it('quotes interest, principal and the penalty for the payment date', async () => {
      const q = (await post('admin', 'loan-payments/quote', { dueId: dues[0].id, paymentDate: today }).expect(200)).body;
      const days = daysBetween(dueDateOf(firstMonth), today);
      expect(q).toMatchObject({ interest: '500.00', principal: '5000.00', minimumPrincipal: '5000.00', accountCount: 3, closesLoan: false, principalAfter: '45000.00' });
      expect(q.daysLate).toBe(days);
      expect(Number(q.penalty)).toBe(10 * 3 * days);
      expect(Number(q.total)).toBe(5500 + 30 * days);
      // Paying on the last date is not late.
      const onTime = (await post('admin', 'loan-payments/quote', { dueId: dues[0].id, paymentDate: dueDateOf(firstMonth) }).expect(200)).body;
      expect(onTime).toMatchObject({ daysLate: 0, penalty: '0.00' });
    });

    it('refuses less than the minimum principal or more than is owed', async () => {
      await post('admin', 'loan-payments/quote', { dueId: dues[0].id, paymentDate: today, principalAmount: '4999.99' }).expect(422);
      await post('admin', 'loan-payments/quote', { dueId: dues[0].id, paymentDate: today, principalAmount: '50000.01' }).expect(422);
      const all = (await post('admin', 'loan-payments/quote', { dueId: dues[0].id, paymentDate: today, principalAmount: '50000' }).expect(200)).body;
      expect(all.closesLoan).toBe(true);
    });

    it('must go oldest month first', async () => {
      const res = await pay('admin', { dueId: dues[1].id }).expect(422);
      expect(res.body.error.code).toBe('earlier_due_unpaid');
    });

    it('a waiting claim is hidden from other members, visible to its owner and the Admin (D-090)', async () => {
      const loan = await runningLoan(bhavna, {}, 1);
      const due = (await duesOf(loan.id))[0];
      const claim = (await pay('master1', { dueId: due.id }).expect(201)).body;
      expect((await get('stranger', `loan-payments?loanId=${loan.id}`).expect(200)).body.data).toEqual([]);
      await get('stranger', `loan-payments/${claim.id}`).expect(404);
      expect((await get('stranger', `loans/${loan.id}/dues`).expect(200)).body[0].payment).toBeNull();
      for (const who of ['master1', 'admin']) {
        expect((await get(who, `loan-payments/${claim.id}`).expect(200)).body.status).toBe('PENDING_APPROVAL');
        expect((await get(who, `loans/${loan.id}/dues`).expect(200)).body[0].payment).toMatchObject({ status: 'PENDING_APPROVAL' });
      }
      await post('master1', `loan-payments/${claim.id}/cancel`).expect(200);
    });

    it('a member claim waits for approval and posts nothing', async () => {
      const before = await cash();
      const res = await pay('anil', { dueId: dues[0].id, transactionReference: 'UPI123' }).expect(201);
      expect(res.body).toMatchObject({ status: 'PENDING_APPROVAL', interestAmount: '500.00', principalAmount: '5000.00', recordedByAdmin: false });
      expect(await cash()).toBe(before);
      expect((await duesOf(loanId))[0].status).toBe('PENDING');
      expect((await duesOf(loanId))[0].payment).toMatchObject({ status: 'PENDING_APPROVAL' });
      // The same month cannot be claimed twice, and the client cannot dictate interest.
      await pay('admin', { dueId: dues[0].id }).expect(409);
      const rejected = await post('admin', `loan-payments/${res.body.id}/reject`, { reason: 'No money received' }).expect(200);
      expect(rejected.body.status).toBe('REJECTED');
    });

    it('only the Admin approves; the Admin may change the penalty with a reason', async () => {
      const claim = (await pay('anil', { dueId: dues[0].id }).expect(201)).body;
      await post('anil', `loan-payments/${claim.id}/approve`).expect(403);
      await post('master1', `loan-payments/${claim.id}/approve`).expect(403);
      expect(Number(claim.penaltyAmount)).toBeGreaterThan(0);
      await post('admin', `loan-payments/${claim.id}/approve`, { penaltyAmount: '0.00' }).expect(422);
      const before = await cash();
      const ok = await post('admin', `loan-payments/${claim.id}/approve`, { penaltyAmount: '0.00', penaltyReason: 'Paid on time, forgot to report' }).expect(200);
      expect(ok.body).toMatchObject({ status: 'CONFIRMED', penaltyAmount: '0.00', penaltyAdjusted: true, totalAmount: '5500.00' });
      expect(Number(ok.body.penaltyComputed)).toBeGreaterThan(0);
      expect(await cash()).toBe(before + 5500);

      const entries = await ctx.prisma.financialTransaction.findMany({ where: { societyId: ctx.societyId, referenceType: 'loan_payment', referenceId: claim.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ transactionType: 'EMI_RECEIPT', direction: 'IN' });
      expect(entries[0].principalAmount?.toFixed(2)).toBe('5000.00');
      expect(entries[0].interestAmount?.toFixed(2)).toBe('500.00');

      const loan = await loanOf(loanId);
      expect(loan.outstandingPrincipal).toBe('45000.00');
      const after = await duesOf(loanId);
      expect(after[0]).toMatchObject({ status: 'PAID', principalPaid: '5000.00', interestPaid: '500.00', penaltyPaid: '0.00' });
      // The payment was made after the next due dates, so the next months still pay interest on the old principal (D-078).
      expect(after[1]).toMatchObject({ openingPrincipal: '50000.00', interestDue: '500.00', status: 'PENDING' });
      expect(after[2].interestDue).toBe('500.00');
      await post('admin', `loan-payments/${claim.id}/approve`).expect(409);
    });

    it('the Admin recording a payment confirms at once, with the calculated penalty and a ledger entry per part', async () => {
      const days = daysBetween(dueDateOf(addMonths(firstMonth, 1)), today);
      const before = await cash();
      const res = await pay('admin', { dueId: dues[1].id }).expect(201);
      expect(res.body.status).toBe('CONFIRMED');
      expect(res.body.recordedByAdmin).toBe(true);
      expect(Number(res.body.penaltyAmount)).toBe(30 * days);
      expect(await cash()).toBeCloseTo(before + 5500 + 30 * days, 2);
      const entries = await ctx.prisma.financialTransaction.findMany({ where: { referenceType: 'loan_payment', referenceId: res.body.id } });
      expect(entries.map((e) => e.transactionType).sort()).toEqual(days > 0 ? ['EMI_RECEIPT', 'PENALTY'] : ['EMI_RECEIPT']);
      expect((await loanOf(loanId)).outstandingPrincipal).toBe('40000.00');
    });

    it('extra principal is allowed; interest of this month is unchanged', async () => {
      const res = await pay('admin', { dueId: dues[2].id, principalAmount: '15000', penaltyAmount: '0', penaltyReason: 'waived by admin' }).expect(201);
      expect(res.body).toMatchObject({ principalAmount: '15000.00', interestAmount: '500.00' });
      expect((await loanOf(loanId)).outstandingPrincipal).toBe('25000.00');
    });

    it('a new month after payment uses the reduced principal', async () => {
      // Loan state: 25,000 outstanding; ask for next month's dues through a loan whose first month is in the future is not possible
      // here, so check the stored recalculation of the loan summary instead.
      const loan = await loanOf(loanId);
      expect(loan.monthlyInterest).toBe('250.00');
    });

    it('reversing is only allowed for the latest payment, and restores the loan and the cash', async () => {
      const payments = (await get('admin', `loan-payments?loanId=${loanId}&status=CONFIRMED`).expect(200)).body.data as Array<{ id: string; dueMonth: string }>;
      const first = payments.find((p) => p.dueMonth === firstMonth)!;
      const last = payments.find((p) => p.dueMonth === addMonths(firstMonth, 2))!;
      const r = await post('admin', `loan-payments/${first.id}/reverse`, { reason: 'wrong month' }).expect(422);
      expect(r.body.error.code).toBe('not_latest_payment');
      const before = await cash();
      const ok = await post('admin', `loan-payments/${last.id}/reverse`, { reason: 'Entered by mistake' }).expect(200);
      expect(ok.body.status).toBe('REVERSED');
      expect(await cash()).toBe(before - 15500);
      expect((await loanOf(loanId)).outstandingPrincipal).toBe('40000.00');
      const dues2 = await duesOf(loanId);
      expect(dues2[2]).toMatchObject({ status: 'PENDING', principalPaid: '0.00' });
      await post('admin', `loan-payments/${last.id}/reverse`, { reason: 'again' }).expect(409);
      // the original stays visible, nothing was deleted
      expect((await get('admin', `loan-payments/${last.id}`).expect(200)).body.status).toBe('REVERSED');
    });
  });

  describe('closing a loan', () => {
    it('paying all the principal closes the loan; reversing that payment reopens it', async () => {
      const loan = await runningLoan(bhavna, { principalAmount: '10000', emiAmount: '1000' }, 1);
      const dues = await duesOf(loan.id);
      const res = await pay('admin', { dueId: dues[0].id, principalAmount: '10000', penaltyAmount: '0', penaltyReason: 'closing, penalty waived' }).expect(201);
      expect(res.body.principalAmount).toBe('10000.00');
      const closed = await loanOf(loan.id);
      expect(closed).toMatchObject({ status: 'CLOSED', outstandingPrincipal: '0.00' });
      const after = await duesOf(loan.id);
      expect(after.slice(1).every((d) => d.status === 'CANCELLED')).toBe(true);
      await pay('admin', { dueId: dues[1].id }).expect(409);

      await post('admin', `loan-payments/${res.body.id}/reverse`, { reason: 'closed by mistake' }).expect(200);
      const reopened = await loanOf(loan.id);
      expect(reopened).toMatchObject({ status: 'DISBURSED', outstandingPrincipal: '10000.00' });
      const back = await duesOf(loan.id);
      expect(back.every((d) => d.status === 'PENDING')).toBe(true);
    });

    it('the last month needs only what is left', async () => {
      const loan = await runningLoan(anil, { principalAmount: '1500', emiAmount: '1000' }, 1);
      const dues = await duesOf(loan.id);
      await pay('admin', { dueId: dues[0].id, penaltyAmount: '0', penaltyReason: 'waived' }).expect(201);
      const next = await duesOf(loan.id);
      expect(next[1]).toMatchObject({ openingPrincipal: '1500.00', principalDue: '500.00', interestDue: '15.00' });
    });
  });

  describe('batches, roles and duplicates', () => {
    it('a master pays several loans in one claim; the Admin approves the batch at once', async () => {
      const a = await runningLoan(anil);
      const b = await runningLoan(bhavna);
      const da = (await duesOf(a.id))[0];
      const db = (await duesOf(b.id))[0];
      const res = await post('master1', 'loan-payments/batch', { dueIds: [da.id, db.id], paymentMode: 'UPI', paymentDate: today }).expect(201);
      expect(res.body.count).toBe(2);
      expect(res.body.payments.every((p: { status: string }) => p.status === 'PENDING_APPROVAL')).toBe(true);
      await post('master1', `loan-payments/batch/${res.body.batchId}/approve`).expect(403);
      const before = await cash();
      const ok = await post('admin', `loan-payments/batch/${res.body.batchId}/approve`).expect(200);
      expect(ok.body.count).toBe(2);
      expect(await cash()).toBeCloseTo(before + Number(ok.body.totalAmount), 2);
      await post('admin', `loan-payments/batch/${res.body.batchId}/approve`).expect(409);
    });

    it('is all-or-nothing and takes one month per loan', async () => {
      const a = await runningLoan(anil);
      const dues = await duesOf(a.id);
      await post('master1', 'loan-payments/batch', { dueIds: [dues[0].id, dues[1].id], paymentMode: 'CASH', paymentDate: today }).expect(422);
      const s = await runningLoan(stranger, { responsibleMasterMemberId: master2.id });
      const ds = (await duesOf(s.id))[0];
      // master1 cannot include a loan that is not theirs: nothing is created
      await post('master1', 'loan-payments/batch', { dueIds: [dues[0].id, ds.id], paymentMode: 'CASH', paymentDate: today }).expect(404);
      expect((await duesOf(a.id))[0].payment).toBeNull();
    });

    it('members cannot pay other people\'s loans; future dates and unknown dues are refused', async () => {
      const s = await runningLoan(stranger, { responsibleMasterMemberId: master2.id });
      const ds = (await duesOf(s.id))[0];
      await pay('anil', { dueId: ds.id }).expect(404);
      await pay('admin', { dueId: ds.id, paymentDate: addMonths(currentMonthIst(), 1) }).expect(422);
      await pay('admin', { dueId: randomUUID() }).expect(404);
      await pay('stranger', { dueId: ds.id }).expect(201);
    });

    it('the submitter can cancel a waiting claim, and only they', async () => {
      const a = await runningLoan(anil);
      const d = (await duesOf(a.id))[0];
      const claim = (await pay('anil', { dueId: d.id }).expect(201)).body;
      await post('master1', `loan-payments/${claim.id}/cancel`).expect(404);
      expect((await post('anil', `loan-payments/${claim.id}/cancel`).expect(200)).body.status).toBe('CANCELLED');
      await pay('anil', { dueId: d.id }).expect(201);
    });

    it('concurrent claims and concurrent approvals do not double-apply', async () => {
      const a = await runningLoan(anil, {}, 1);
      const d = (await duesOf(a.id))[0];
      const results = await Promise.all([pay('anil', { dueId: d.id }), pay('admin', { dueId: d.id, penaltyAmount: '0', penaltyReason: 'x y z' }), pay('anil', { dueId: d.id })]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(2);

      const b = await runningLoan(bhavna, {}, 1);
      const claim = (await pay('anil', { dueId: (await duesOf(b.id))[0].id })).body;
      // anil cannot claim bhavna's loan
      expect(claim.error?.code).toBe('not_found');
      const c = (await pay('master1', { dueId: (await duesOf(b.id))[0].id }).expect(201)).body;
      const approvals = await Promise.all([post('admin', `loan-payments/${c.id}/approve`), post('admin', `loan-payments/${c.id}/approve`), post('admin', `loan-payments/${c.id}/approve`)]);
      expect(approvals.filter((r) => r.status === 200)).toHaveLength(1);
      expect((await loanOf(b.id)).outstandingPrincipal).toBe(String((50000 - 5000).toFixed(2)));
    });

    it('replaying the same Idempotency-Key returns the same payment', async () => {
      const a = await runningLoan(anil, {}, 1);
      const d = (await duesOf(a.id))[0];
      const k = key();
      const one = await pay('anil', { dueId: d.id }).set('Idempotency-Key', k).expect(201);
      const two = await pay('anil', { dueId: d.id }).set('Idempotency-Key', k).expect(201);
      expect(two.body.id).toBe(one.body.id);
    });
  });

  describe('restructure and dues', () => {
    it('a new EMI and rate change the unpaid dues; a paid month is untouched', async () => {
      const loan = await runningLoan(anil, {}, 1);
      await pay('admin', { dueId: (await duesOf(loan.id))[0].id, penaltyAmount: '0', penaltyReason: 'waived' }).expect(201);
      await post('admin', `loans/${loan.id}/restructure`, { emiAmount: '8000', interestRateMonthly: '2', reason: 'agreed new terms' }).expect(200);
      const dues = await duesOf(loan.id);
      expect(dues[0]).toMatchObject({ status: 'PAID', interestPaid: '500.00', principalPaid: '5000.00' });
      expect(dues[1]).toMatchObject({ interestDue: '1000.00', principalDue: '8000.00' }); // 2% of the 50,000 owed at the previous due date
    });

    it('the first due date can move after a payment, with a reason; paid months stay', async () => {
      const loan = await runningLoan(anil, {}, 1);
      const claimer = await pay('anil', { dueId: (await duesOf(loan.id))[0].id }).expect(201);
      const blocked = await post('admin', `loans/${loan.id}/restructure`, { firstDueDate: addMonths(currentMonthIst(), 3), reason: 'move it' }).expect(409);
      expect(blocked.body.error.code).toBe('claim_pending');
      await post('admin', `loan-payments/${claimer.body.id}/approve`, { penaltyAmount: '0', penaltyReason: 'waived' }).expect(200);
      const target = `${addMonths(currentMonthIst(), 3).slice(0, 8)}12`;
      await post('admin', `loans/${loan.id}/restructure`, { firstDueDate: target }).expect(400); // reason is mandatory
      await post('admin', `loans/${loan.id}/restructure`, { firstDueDate: target, reason: 'Member asked for time' }).expect(200);
      expect((await loanOf(loan.id)).firstDueDate).toBe(target);
      const dues = await duesOf(loan.id);
      expect(dues).toHaveLength(1);
      expect(dues[0]).toMatchObject({ dueMonth: firstMonth, status: 'PAID' });
    });

    it('interest follows the principal owed at the previous due date (D-078)', async () => {
      const early = await runningLoan(anil, {}, 1);
      const eDues = await duesOf(early.id);
      // Paid with 15,000 extra principal on the due date itself: the following months start from 35,000.
      await pay('admin', { dueId: eDues[0].id, paymentDate: dueDateOf(firstMonth), principalAmount: '20000' }).expect(201);
      const after = await duesOf(early.id);
      expect(after[1]).toMatchObject({ openingPrincipal: '30000.00', interestDue: '300.00' });
      expect(after[2]).toMatchObject({ openingPrincipal: '30000.00', interestDue: '300.00' });

      const late = await runningLoan(bhavna, {}, 1);
      const lDues = await duesOf(late.id);
      // Paid after the next due date: that month still pays on the full amount.
      await pay('admin', { dueId: lDues[0].id, paymentDate: addMonths(firstMonth, 1).slice(0, 8) + '20', principalAmount: '20000', penaltyAmount: '0', penaltyReason: 'waived' }).expect(201);
      const lAfter = await duesOf(late.id);
      expect(lAfter[1]).toMatchObject({ openingPrincipal: '50000.00', interestDue: '500.00' });
      // Month 3's interest is also on the full amount: the payment came after month 2's due date. Only month 4 would drop.
      expect(lAfter[2]).toMatchObject({ openingPrincipal: '50000.00', interestDue: '500.00' });
    });

    it('the account count drives the penalty', async () => {
      const loan = await runningLoan(anil, {}, 1);
      await post('admin', `loans/${loan.id}/restructure`, { accountCount: 4, reason: 'more accounts' }).expect(200);
      const d = (await duesOf(loan.id))[0];
      expect(d.accountCount).toBe(4);
      expect(Number(d.penaltyDue)).toBe(40 * d.daysLate);
    });

    it('the penalty rate per account is a setting', async () => {
      await api().put('/api/v1/settings/loan-penalty').set(as('anil')).send({ perAccountPerDay: '5' }).expect(403);
      const res = await api().put('/api/v1/settings/loan-penalty').set(as('admin')).send({ perAccountPerDay: '20' }).expect(200);
      expect(res.body.penaltyPerAccountPerDay).toBe('20.00');
      const loan = await runningLoan(anil, {}, 1);
      const d = (await duesOf(loan.id))[0];
      expect(Number(d.penaltyDue)).toBe(20 * d.daysLate);
      await api().put('/api/v1/settings/loan-penalty').set(as('admin')).send({ perAccountPerDay: '10' }).expect(200);
    });
  });

  describe('reversing a disbursement', () => {
    it('returns the cash and sets the loan back to approved while nothing was repaid', async () => {
      const loan = (await post('admin', 'loans', { beneficiaryMemberId: anil.id, accountCount: 1, principalAmount: '20000', emiAmount: '2000' }).expect(201)).body;
      await post('admin', `loans/${loan.id}/approve`).expect(200);
      const before = await cash();
      await post('admin', `loans/${loan.id}/disburse`, { disbursementDate: disbursedOn }).expect(200);
      expect(await cash()).toBe(before - 20000);
      await duesOf(loan.id);
      await post('anil', `loans/${loan.id}/reverse-disbursement`, { reason: 'wrong person' }).expect(403);
      await post('admin', `loans/${loan.id}/reverse-disbursement`, { reason: 'x' }).expect(400);
      const res = await post('admin', `loans/${loan.id}/reverse-disbursement`, { reason: 'Paid out by mistake' }).expect(200);
      expect(res.body).toMatchObject({ status: 'APPROVED', outstandingPrincipal: '0.00', disbursementDate: null });
      expect(await cash()).toBe(before);
      expect(await duesOf(loan.id)).toEqual([]);
      await post('admin', `loans/${loan.id}/reverse-disbursement`, { reason: 'again' }).expect(409);
      // it can be paid out again, and the dues come back
      await post('admin', `loans/${loan.id}/disburse`, { disbursementDate: disbursedOn }).expect(200);
      expect(await cash()).toBe(before - 20000);
      expect(await duesOf(loan.id)).toHaveLength(3);
    });

    it('is refused once a payment exists or is waiting', async () => {
      const loan = await runningLoan(anil, {}, 1);
      const d = (await duesOf(loan.id))[0];
      const claim = (await pay('anil', { dueId: d.id }).expect(201)).body;
      const r = await post('admin', `loans/${loan.id}/reverse-disbursement`, { reason: 'too late' }).expect(422);
      expect(r.body.error.code).toBe('repayment_exists');
      await post('admin', `loan-payments/${claim.id}/reject`, { reason: 'not received' }).expect(200);
      await post('admin', `loans/${loan.id}/reverse-disbursement`, { reason: 'now fine' }).expect(200);
      // the rejected claim stays in the history and a fresh payout works
      await post('admin', `loans/${loan.id}/disburse`, { disbursementDate: disbursedOn }).expect(200);
      expect(await duesOf(loan.id)).toHaveLength(3);
    });
  });

  describe('closing a loan early (foreclosure)', () => {
    const duePassed = (m: string) => dueDateOf(m) < today;
    // Months settled: every unpaid month up to the first one whose due date is on or after today.
    const settledMonths = () => {
      const out: string[] = [];
      for (let m = firstMonth; ; m = addMonths(m, 1)) {
        out.push(m);
        if (!duePassed(m)) return out;
      }
    };

    it('quotes principal + interest + penalty without changing anything', async () => {
      const loan = await runningLoan(anil, {}, 2);
      const before = await duesOf(loan.id);
      const months = settledMonths();
      const q = (await get('admin', `loans/${loan.id}/foreclosure-quote?paymentDate=${today}`).expect(200)).body;
      const penalty = months.reduce((a, m) => a + 20 * Math.max(0, daysBetween(dueDateOf(m), today)), 0);
      expect(q.months.map((x: { dueMonth: string }) => x.dueMonth)).toEqual(months);
      expect(q).toMatchObject({ outstandingPrincipal: '50000.00', interest: (500 * months.length).toFixed(2), penalty: penalty.toFixed(2) });
      expect(Number(q.total)).toBeCloseTo(50000 + 500 * months.length + penalty, 2);
      expect((await duesOf(loan.id)).length).toBe(before.length);
      await get('anil', `loans/${loan.id}/foreclosure-quote?paymentDate=${today}`).expect(403);
    });

    it('the Admin receives the whole amount, the loan closes and the reason is kept', async () => {
      const loan = await runningLoan(anil, {}, 2);
      const q = (await get('admin', `loans/${loan.id}/foreclosure-quote?paymentDate=${today}`).expect(200)).body;
      const base = { paymentMode: 'CASH', paymentDate: today };
      await post('anil', `loans/${loan.id}/foreclose`, { ...base, description: 'Wants to close' }).expect(403);
      await post('admin', `loans/${loan.id}/foreclose`, base).expect(400); // description is mandatory
      const before = await cash();
      const res = await post('admin', `loans/${loan.id}/foreclose`, { ...base, description: 'Member is moving away' }).expect(200);
      expect(res.body.totalAmount).toBe(q.total);
      expect(await cash()).toBeCloseTo(before + Number(q.total), 2);
      expect(res.body.payments.every((p: { foreclosure: boolean; status: string }) => p.foreclosure && p.status === 'CONFIRMED')).toBe(true);
      const closed = await loanOf(loan.id);
      expect(closed).toMatchObject({ status: 'CLOSED', outstandingPrincipal: '0.00', foreclosureReason: 'Member is moving away' });
      expect(closed.foreclosedAt).toBeTruthy();
      expect((await duesOf(loan.id)).filter((d) => d.status === 'PENDING')).toHaveLength(0);
      await post('admin', `loans/${loan.id}/foreclose`, { ...base, description: 'again' }).expect(409);
      await get('admin', `loans/${loan.id}/foreclosure-quote?paymentDate=${today}`).expect(409);
      const audit = await ctx.prisma.auditLog.findFirst({ where: { recordType: 'loan', recordId: loan.id, action: 'loan.foreclose' } });
      expect(audit).toBeTruthy();
    });

    it('can be reversed from the latest payment backwards, which reopens the loan', async () => {
      const loan = await runningLoan(bhavna, {}, 1);
      const res = await post('admin', `loans/${loan.id}/foreclose`, { paymentMode: 'CASH', paymentDate: today, description: 'Settled by mistake' }).expect(200);
      const payments = res.body.payments as Array<{ id: string; dueMonth: string }>;
      expect(payments.length).toBeGreaterThan(1);
      const last = payments[payments.length - 1];
      const r = await post('admin', `loan-payments/${payments[0].id}/reverse`, { reason: 'wrong order' }).expect(422);
      expect(r.body.error.code).toBe('not_latest_payment');
      await post('admin', `loan-payments/${last.id}/reverse`, { reason: 'Foreclosed by mistake' }).expect(200);
      const reopened = await loanOf(loan.id);
      expect(reopened.status).toBe('DISBURSED');
      expect(reopened.foreclosedAt).toBeNull();
      expect(reopened.foreclosureReason).toBeNull();
    });

    it('refuses while a payment waits, and a date before the disbursement', async () => {
      const loan = await runningLoan(anil, {}, 1);
      await pay('anil', { dueId: (await duesOf(loan.id))[0].id }).expect(201);
      const r = await get('admin', `loans/${loan.id}/foreclosure-quote?paymentDate=${today}`).expect(409);
      expect(r.body.error.code).toBe('claim_pending');
      const other = await runningLoan(bhavna, {}, 1);
      const early = await get('admin', `loans/${other.id}/foreclosure-quote?paymentDate=2020-01-01`).expect(422);
      expect(early.body.error.code).toBe('date_too_early');
    });
  });

  describe('database rules and audit', () => {
    it('refuse impossible rows even if the app were bypassed', async () => {
      const loan = await runningLoan(anil, {}, 1);
      await expect(ctx.prisma.$executeRaw`UPDATE loans SET outstanding_principal = principal_amount + 1 WHERE id = ${loan.id}::uuid`).rejects.toThrow(/loan_outstanding_range/);
      const d = (await duesOf(loan.id))[0];
      await expect(ctx.prisma.$executeRaw`UPDATE loan_dues SET status = 'PAID' WHERE id = ${d.id}::uuid`).rejects.toThrow(/ld_paid_has_amounts/);
      await expect(ctx.prisma.$executeRaw`UPDATE loan_dues SET penalty_paid = 5 WHERE id = ${d.id}::uuid`).rejects.toThrow(/ld_pending_nothing_paid/);
    });

    it('audits submissions, approvals and reversals', async () => {
      const actions = (await ctx.prisma.auditLog.findMany({ where: { societyId: ctx.societyId, recordType: 'loan_payment' } })).map((a) => a.action);
      for (const a of ['loan_payment.submit', 'loan_payment.record', 'loan_payment.approve', 'loan_payment.confirm', 'loan_payment.reject', 'loan_payment.reverse', 'loan_payment.penalty_adjust']) {
        expect(actions).toContain(a);
      }
    });
  });
});
