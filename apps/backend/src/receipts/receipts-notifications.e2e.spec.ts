import { randomUUID } from 'crypto';
import request from 'supertest';
import { addMonths, currentMonthIst, todayIst } from '../common/dates';
import { LedgerService } from '../ledger/ledger.service';
import { RemindersService } from '../notifications/reminders.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

describe('Receipts and notifications (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let reminders: RemindersService;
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
  const mobile = () => `7${String(400000000 + ++n * 23).padStart(9, '0')}`;
  const newMember = async (name: string, over: Record<string, unknown> = {}) =>
    (await api().post('/api/v1/members').set(as('admin')).send({ name, mobileNumber: mobile(), joiningDate: '2025-01-01', ...over }).expect(201)).body as { id: string; mobileNumber: string };
  const login = async (who: string, m: { id: string; mobileNumber: string }, role: 'MASTER_MEMBER' | 'GENERAL_MEMBER') => {
    await createUser(ctx, { mobile: m.mobileNumber, roles: [role], memberId: m.id });
    tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  };
  const dueOf = async (memberId: string, month = thisMonth) => (await get('admin', `collections?month=${month}&memberId=${memberId}`).expect(200)).body.data[0] as { id: string };
  const notesOf = async (who: string, type?: string) => {
    const all = (await get(who, 'notifications?pageSize=100').expect(200)).body.data as { id: string; type: string; title: string; message: string; read: boolean; relatedId: string | null }[];
    return type ? all.filter((x) => x.type === type) : all;
  };

  let master: { id: string; mobileNumber: string };
  let anil: { id: string; mobileNumber: string };
  let bhavna: { id: string; mobileNumber: string };
  let stranger: { id: string; mobileNumber: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    reminders = ctx.app.get(RemindersService);
    await resetUsers(ctx.prisma);
    adminId = (await createUser(ctx, { mobile: '9820000001', roles: ['ADMIN'] })).id;
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9820000001', password: 'Password123!' }).expect(200)).body.accessToken;
    await ledger.post({ societyId: ctx.societyId, type: 'OPENING_BALANCE', direction: 'IN', amount: '900000', transactionDate: addMonths(thisMonth, -5), createdBy: adminId });
    master = await newMember('Master M');
    anil = await newMember('Anil', { masterMemberId: master.id });
    bhavna = await newMember('Bhavna', { masterMemberId: master.id });
    stranger = await newMember('Stranger');
    await login('master', master, 'MASTER_MEMBER');
    await login('anil', anil, 'GENERAL_MEMBER');
    await login('bhavna', bhavna, 'GENERAL_MEMBER');
    await login('stranger', stranger, 'GENERAL_MEMBER');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('contribution receipts', () => {
    let paymentId: string;
    let receiptId: string;

    it('a confirmed payment gets exactly one receipt with a sequential number and the right lines', async () => {
      const due = await dueOf(anil.id);
      const pay = (await post('admin', 'payments', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, transactionReference: 'UTR123' }).expect(201)).body;
      paymentId = pay.id;
      const list = (await get('stranger', `receipts?paymentId=${paymentId}`).expect(200)).body.data; // every member can read receipts
      expect(list).toHaveLength(1);
      const r = list[0];
      receiptId = r.id;
      expect(r.receiptNumber).toMatch(new RegExp(`^R-${today.slice(0, 4)}-\\d{6}$`));
      expect(r).toMatchObject({ kind: 'CONTRIBUTION', status: 'VALID', paymentMode: 'UPI', transactionReference: 'UTR123', member: { name: 'Anil' } });
      expect(r.lines[0].amount).toBe('500.00');
      expect(Number(r.totalAmount)).toBe(r.lines.reduce((a: number, l: { amount: string }) => a + Number(l.amount), 0));
      expect(r.receivedBy).toContain('Admin');
      expect((await get('anil', `receipts/${receiptId}`).expect(200)).body.id).toBe(receiptId);
      await get('anil', `receipts/${randomUUID()}`).expect(404);
    });

    it('the member and their master are told; others are not', async () => {
      const mine = await notesOf('anil', 'PAYMENT_CONFIRMED');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ relatedId: receiptId, read: false });
      expect(mine[0].message).toContain('R-');
      expect(await notesOf('master', 'PAYMENT_CONFIRMED')).toHaveLength(1);
      expect(await notesOf('stranger', 'PAYMENT_CONFIRMED')).toHaveLength(0);
    });

    it('numbers are unique and gapless when many payments are confirmed together', async () => {
      const ids: string[] = [];
      for (const name of ['Rec A', 'Rec B', 'Rec C', 'Rec D']) {
        const m = await newMember(name, { masterMemberId: master.id });
        ids.push((await dueOf(m.id)).id);
      }
      const batch = (await post('master', 'payments/batch', { collectionIds: ids, paymentMode: 'CASH', paymentDate: today }).expect(201)).body;
      await post('admin', `payments/batch/${batch.batchId}/approve`).expect(200);
      const all = (await get('admin', 'receipts?pageSize=100').expect(200)).body.data as { receiptNumber: string }[];
      const nums = all.map((r) => Number(r.receiptNumber.slice(-6))).sort((a, b) => a - b);
      expect(new Set(nums).size).toBe(nums.length);
      expect(nums).toEqual(nums.map((_, i) => i + 1));
    });

    it('reversing the payment voids the receipt (kept, never deleted) and notifies', async () => {
      await post('admin', `payments/${paymentId}/reverse`, { reason: 'Entered by mistake' }).expect(200);
      const r = (await get('anil', `receipts/${receiptId}`).expect(200)).body;
      expect(r).toMatchObject({ status: 'VOID', voidReason: 'Entered by mistake' });
      expect(await notesOf('anil', 'PAYMENT_REVERSED')).toHaveLength(1);
      await expect(ctx.prisma.receipt.delete({ where: { id: receiptId } })).rejects.toThrow();
      await expect(ctx.prisma.receipt.update({ where: { id: receiptId }, data: { totalAmount: 1 } })).rejects.toThrow();
    });

    it('a rejected claim notifies the submitter and the member', async () => {
      const due = await dueOf(bhavna.id);
      const claim = (await post('bhavna', 'payments', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201)).body;
      await post('admin', `payments/${claim.id}/reject`, { reason: 'Not received' }).expect(200);
      const note = (await notesOf('bhavna', 'PAYMENT_REJECTED'))[0];
      expect(note.message).toContain('Not received');
      expect(await notesOf('master', 'PAYMENT_REJECTED')).toHaveLength(1);
      const none = (await get('admin', `receipts?paymentId=${claim.id}`).expect(200)).body.data;
      expect(none).toEqual([]);
    });
  });

  describe('loan receipts and notices', () => {
    let loanId: string;
    it('approval and payout notify the borrower and the master', async () => {
      loanId = (await post('admin', 'loans', { beneficiaryMemberId: anil.id, accountCount: 2, principalAmount: '10000', emiAmount: '5000' }).expect(201)).body.id;
      await post('admin', `loans/${loanId}/approve`).expect(200);
      await post('admin', `loans/${loanId}/disburse`, { disbursementDate: disbursedOn }).expect(200);
      for (const who of ['anil', 'master']) {
        expect(await notesOf(who, 'LOAN_APPROVED')).toHaveLength(1);
        expect(await notesOf(who, 'LOAN_DISBURSED')).toHaveLength(1);
      }
      expect(await notesOf('stranger', 'LOAN_APPROVED')).toHaveLength(0);
    });

    it('a loan payment gets a receipt with principal, interest and penalty; closing the loan notifies; reversal voids', async () => {
      const dues = (await get('admin', `loans/${loanId}/dues`).expect(200)).body as { id: string }[];
      const res = (await post('admin', 'loan-payments', { dueId: dues[0].id, paymentMode: 'CASH', paymentDate: today, principalAmount: '10000' }).expect(201)).body;
      const r = (await get('anil', `receipts?paymentId=${res.id}`).expect(200)).body.data[0];
      expect(r).toMatchObject({ kind: 'LOAN_PAYMENT', status: 'VALID' });
      expect(r.lines.map((l: { label: string }) => l.label)).toEqual(expect.arrayContaining(['Principal', 'Interest']));
      expect(r.lines.find((l: { label: string }) => l.label === 'Principal').amount).toBe('10000.00');
      expect(r.title).toContain('L-');
      expect(await notesOf('anil', 'LOAN_PAYMENT_CONFIRMED')).toHaveLength(1);
      expect(await notesOf('master', 'LOAN_CLOSED')).toHaveLength(1);
      await post('admin', `loan-payments/${res.id}/reverse`, { reason: 'Wrong loan' }).expect(200);
      expect((await get('anil', `receipts/${r.id}`).expect(200)).body.status).toBe('VOID');
      expect(await notesOf('anil', 'LOAN_PAYMENT_REVERSED')).toHaveLength(1);
    });

    it('an early closure gives each settled month its own receipt', async () => {
      const f = (await post('admin', `loans/${loanId}/foreclose`, { paymentMode: 'CASH', paymentDate: today, description: 'Early closure' }).expect(200)).body;
      for (const p of f.payments) {
        const r = (await get('admin', `receipts?paymentId=${p.id}`).expect(200)).body.data;
        expect(r).toHaveLength(1);
        expect(r[0].title).toContain('closed early');
      }
    });
  });

  describe('notification inbox', () => {
    it('is private, with unread count, mark-read and read-all', async () => {
      const all = await notesOf('master');
      expect(all.length).toBeGreaterThan(2);
      const count = (await get('master', 'notifications/unread-count').expect(200)).body.unread;
      expect(count).toBe(all.filter((x) => !x.read).length);
      const first = all[0];
      await post('stranger', `notifications/${first.id}/read`).expect(404); // not theirs
      const r = (await post('master', `notifications/${first.id}/read`).expect(200)).body;
      expect(r.read).toBe(true);
      expect((await get('master', 'notifications/unread-count').expect(200)).body.unread).toBe(count - 1);
      const unreadOnly = (await get('master', 'notifications?unread=true&pageSize=100').expect(200)).body;
      expect(unreadOnly.data.every((x: { read: boolean }) => !x.read)).toBe(true);
      expect(unreadOnly.unread).toBe(count - 1);
      const done = (await post('master', 'notifications/read-all').expect(200)).body;
      expect(done.marked).toBe(count - 1);
      expect((await get('master', 'notifications/unread-count').expect(200)).body.unread).toBe(0);
    });
  });

  describe('daily overdue reminder (D-094)', () => {
    let overdueLoan: string;
    const lateDay = `${thisMonth.slice(0, 8)}20`; // after the 10th: this month's contribution is overdue

    beforeAll(async () => {
      overdueLoan = (await post('admin', 'loans', { beneficiaryMemberId: bhavna.id, accountCount: 1, principalAmount: '30000', emiAmount: '3000' }).expect(201)).body.id;
      await post('admin', `loans/${overdueLoan}/approve`).expect(200);
      await post('admin', `loans/${overdueLoan}/disburse`, { disbursementDate: disbursedOn }).expect(200);
    });

    it('does nothing before the last date to pay', async () => {
      const early = `${thisMonth.slice(0, 8)}01`;
      const r = await reminders.run(ctx.societyId, early);
      // Loan dues from earlier months are already overdue even on the 1st, contributions are not.
      const bh = (await notesOf('bhavna', 'PAYMENT_REMINDER')).filter((x) => x.message.includes('contribution'));
      expect(bh).toHaveLength(0);
      expect(r.memberReminders).toBeGreaterThan(0);
      for (const who of ['anil', 'bhavna', 'master']) await post(who, 'notifications/read-all');
      await ctx.prisma.notification.deleteMany({ where: { type: { in: ['PAYMENT_REMINDER', 'MASTER_REMINDER'] } } });
    });

    it('sends each overdue member one reminder with the total, and the master one summary', async () => {
      const r = await reminders.run(ctx.societyId, lateDay);
      expect(r.memberReminders).toBeGreaterThanOrEqual(2);
      expect(r.masterSummaries).toBe(1);
      const bh = await notesOf('bhavna', 'PAYMENT_REMINDER');
      expect(bh).toHaveLength(1);
      expect(bh[0].message).toMatch(/contribution/);
      expect(bh[0].message).toMatch(/loan L-/);
      expect(bh[0].title).toMatch(/Rs/);
      const ms = await notesOf('master', 'MASTER_REMINDER');
      expect(ms).toHaveLength(1);
      expect(ms[0].message).toContain('Bhavna');
      expect(await notesOf('stranger', 'MASTER_REMINDER')).toHaveLength(0);
    });

    it('running it again the same day creates nothing new', async () => {
      const again = await reminders.run(ctx.societyId, lateDay);
      expect(again).toMatchObject({ memberReminders: 0, masterSummaries: 0 });
      expect(await notesOf('bhavna', 'PAYMENT_REMINDER')).toHaveLength(1);
      const next = await reminders.run(ctx.societyId, `${thisMonth.slice(0, 8)}21`);
      expect(next.memberReminders).toBeGreaterThan(0); // a new day, a new reminder
      expect(await notesOf('bhavna', 'PAYMENT_REMINDER')).toHaveLength(2);
    });

    it('leaves out dues that already have a claim waiting', async () => {
      await ctx.prisma.notification.deleteMany({ where: { userId: undefined, type: 'PAYMENT_REMINDER' } });
      const due = await dueOf(anil.id);
      await post('anil', 'payments', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      const day = `${thisMonth.slice(0, 8)}25`;
      await reminders.run(ctx.societyId, day);
      const mine = (await notesOf('anil', 'PAYMENT_REMINDER')).filter((x) => x.message.includes('contribution') && x.title);
      for (const x of mine) expect(x.message).not.toContain(`contribution ${new Date(`${thisMonth}T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`);
    });

    it('only the Admin can run it by hand', async () => {
      await post('anil', 'notifications/reminders/run').expect(403);
      const r = (await post('admin', 'notifications/reminders/run').expect(200)).body;
      expect(r.date).toBe(today);
    });
  });
});
