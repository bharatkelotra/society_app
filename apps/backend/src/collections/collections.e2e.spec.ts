import { randomUUID } from 'crypto';
import request from 'supertest';
import { currentMonthIst, addMonths, toDate, todayIst } from '../common/dates';
import { LedgerService } from '../ledger/ledger.service';
import { createTestApp, createUser, resetUsers, TestCtx } from '../../test/helpers';

// Smallest bytes that carry a PNG / JPEG signature (the server decides the type from the signature).
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

describe('Collections and payments (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  const api = () => request(ctx.app.getHttpServer());
  const tokens: Record<string, string> = {};
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });
  const key = () => `k-${randomUUID()}`;
  const thisMonth = currentMonthIst();
  // The 1st of the month is always on time (last date to pay is the 10th), so these tests never incur a penalty,
  // whatever day of the month they run on. Penalty behaviour is tested separately with fixed past dates.
  const today = thisMonth;
  let n = 0;
  const mobile = () => `7${String(200000000 + ++n * 11).padStart(9, '0')}`;

  const newMember = async (name: string, over: Record<string, unknown> = {}) =>
    (await api().post('/api/v1/members').set(as('admin')).send({ name, mobileNumber: mobile(), joiningDate: '2025-01-01', ...over }).expect(201))
      .body as { id: string; mobileNumber: string };

  const withLogin = async (who: string, m: { id: string; mobileNumber: string }, role: 'MASTER_MEMBER' | 'GENERAL_MEMBER' = 'GENERAL_MEMBER') => {
    await createUser(ctx, { mobile: m.mobileNumber, roles: [role], memberId: m.id });
    tokens[who] = (await api().post('/api/v1/auth/login').send({ mobile: m.mobileNumber, password: 'Password123!' }).expect(200)).body.accessToken;
  };

  const dueOf = async (who: string, memberId: string, month = thisMonth) => {
    const res = await api().get(`/api/v1/collections?month=${month}&memberId=${memberId}`).set(as(who)).expect(200);
    return res.body.data[0] as {
      id: string;
      status: string;
      expectedAmount: string;
      daysLate: number;
      penaltyDue: string;
      penaltyPaid: string;
      payment: { id: string; status: string } | null;
    };
  };

  const upload = async (who: string) =>
    (await api().post('/api/v1/uploads/payment-proof').set(as(who)).set('Content-Type', 'image/png').send(PNG).expect(201)).body.proofKey as string;

  const submit = (who: string, body: Record<string, unknown>, k = key()) =>
    api().post('/api/v1/payments').set(as(who)).set('Idempotency-Key', k).send(body);

  const act = (who: string, id: string, action: string, body: Record<string, unknown> = {}) =>
    api().post(`/api/v1/payments/${id}/${action}`).set(as(who)).set('Idempotency-Key', key()).send(body);

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    await resetUsers(ctx.prisma);
    await createUser(ctx, { mobile: '9400000001', roles: ['ADMIN'] });
    tokens.admin = (await api().post('/api/v1/auth/login').send({ mobile: '9400000001', password: 'Password123!' }).expect(200)).body.accessToken;
  });
  afterAll(async () => {
    await resetUsers(ctx.prisma);
    await ctx.app.close();
  });

  describe('due rows', () => {
    it('generates one 500.00 due per active member who has joined, idempotently', async () => {
      const a = await newMember('Due Active');
      const inactive = await newMember('Due Inactive');
      await api().post(`/api/v1/members/${inactive.id}/deactivate`).set(as('admin')).expect(200);
      const later = await newMember('Due Later', { joiningDate: addMonths(thisMonth, 1) });

      const first = await api().get(`/api/v1/collections?month=${thisMonth}&pageSize=200`).set(as('admin')).expect(200);
      const ids = first.body.data.map((r: { member: { id: string } }) => r.member.id);
      expect(ids).toContain(a.id);
      expect(ids).not.toContain(inactive.id);
      expect(ids).not.toContain(later.id);
      const row = first.body.data.find((r: { member: { id: string } }) => r.member.id === a.id);
      expect(row).toMatchObject({ expectedAmount: '500.00', paidAmount: '0.00', status: 'PENDING', collectionMonth: thisMonth });

      const again = await api().get(`/api/v1/collections?month=${thisMonth}&pageSize=200`).set(as('admin')).expect(200);
      expect(again.body.meta.total).toBe(first.body.meta.total);
      const gen = await api().post('/api/v1/collections/generate').set(as('admin')).send({ month: thisMonth }).expect(200);
      expect(gen.body.created).toBe(0);
    });

    it('does not generate dues for future months', async () => {
      const res = await api().get(`/api/v1/collections?month=${addMonths(thisMonth, 1)}`).set(as('admin')).expect(422);
      expect(res.body.error.code).toBe('month_in_future');
    });

    it('applies the contribution rate that was effective for each month', async () => {
      const m = await newMember('Rate History', { joiningDate: '2024-01-01' });
      // A rate history as it would exist after the admin changed the amount in the past.
      await ctx.prisma.contributionRate.create({ data: { societyId: ctx.societyId, effectiveFrom: toDate('2025-06-01'), amount: '650.00' } });
      const old = await dueOf('admin', m.id, '2025-05-01');
      const changed = await dueOf('admin', m.id, '2025-06-01');
      const later = await dueOf('admin', m.id, '2025-12-01');
      expect([old.expectedAmount, changed.expectedAmount, later.expectedAmount]).toEqual(['500.00', '650.00', '650.00']);
      // Put the default back for the other tests.
      await ctx.prisma.contributionRate.deleteMany({ where: { societyId: ctx.societyId, effectiveFrom: toDate('2025-06-01') } });
    });

    it('lets only the admin change the amount, and only from a future month', async () => {
      await api().put('/api/v1/settings/contribution-rate').set(as('admin')).send({ amount: '600.00', effectiveFrom: thisMonth }).expect(422);
      await api().put('/api/v1/settings/contribution-rate').set(as('admin')).send({ amount: '0', effectiveFrom: addMonths(thisMonth, 2) }).expect(400);
      await api().put('/api/v1/settings/contribution-rate').set(as('admin')).send({ amount: '12.345', effectiveFrom: addMonths(thisMonth, 2) }).expect(400);
      const ok = await api().put('/api/v1/settings/contribution-rate').set(as('admin')).send({ amount: '600.00', effectiveFrom: addMonths(thisMonth, 2) }).expect(200);
      expect(ok.body.rates[0]).toEqual({ effectiveFrom: addMonths(thisMonth, 2), amount: '600.00' });
      expect(ok.body.currentAmount).toBe('500.00'); // this month keeps its amount
      await ctx.prisma.contributionRate.deleteMany({ where: { societyId: ctx.societyId, effectiveFrom: toDate(addMonths(thisMonth, 2)) } });

      const m = await newMember('Not Admin');
      await withLogin('notadmin', m);
      await api().put('/api/v1/settings/contribution-rate').set(as('notadmin')).send({ amount: '600.00', effectiveFrom: addMonths(thisMonth, 3) }).expect(403);
      await api().get('/api/v1/settings/collections').set(as('notadmin')).expect(200); // reading is open to every member (D-089)
    });

    it('lists a member\'s own dues for the most recent months, starting at their joining month', async () => {
      const m = await newMember('History Person', { joiningDate: addMonths(thisMonth, -2) });
      await withLogin('hist', m);
      const rows = (await api().get(`/api/v1/members/${m.id}/collections?months=12`).set(as('hist')).expect(200)).body as { collectionMonth: string }[];
      expect(rows.map((r) => r.collectionMonth)).toEqual([thisMonth, addMonths(thisMonth, -1), addMonths(thisMonth, -2)]);
    });
  });

  describe('payment claim workflow', () => {
    let member: { id: string; mobileNumber: string };
    beforeAll(async () => {
      member = await newMember('Claim Member');
      await withLogin('member', member);
    });

    it('a screenshot is optional for every mode; a UPI claim with or without one waits for admin approval', async () => {
      const due = await dueOf('member', member.id);
      const future = await submit('member', { collectionId: due.id, paymentMode: 'CASH', paymentDate: '2999-01-01' }).expect(422);
      expect(future.body.error.code).toBe('future_date');

      // UPI without a screenshot is accepted as a claim (not cash yet)...
      const noProof = await submit('member', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, transactionReference: 'UTR-NOPROOF' }).expect(201);
      expect(noProof.body).toMatchObject({ status: 'PENDING_APPROVAL', hasProof: false, paymentMode: 'UPI' });
      await api().post(`/api/v1/payments/${noProof.body.id}/cancel`).set(as('member')).expect(200);

      // ...and with a screenshot it also goes to approval instead of being confirmed.
      const withProof = await submit('member', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, proofKey: await upload('member') }).expect(201);
      expect(withProof.body).toMatchObject({ status: 'PENDING_APPROVAL', hasProof: true });
      expect((await dueOf('member', member.id)).status).toBe('PENDING');
      await api().post(`/api/v1/payments/${withProof.body.id}/cancel`).set(as('member')).expect(200);
    });

    it('full flow: claim -> approve -> paid, with exactly one ledger entry for the full amount', async () => {
      const due = await dueOf('member', member.id);
      const proofKey = await upload('member');
      const before = await ledger.cashBalance(ctx.societyId);

      // The client cannot choose the amount: extra fields are ignored and the month's amount is used.
      const claim = await submit('member', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, transactionReference: 'UTR123', proofKey, amount: '1.00' }).expect(201);
      expect(claim.body).toMatchObject({ status: 'PENDING_APPROVAL', amount: '500.00', hasProof: true, recordedByAdmin: false });
      expect((await ledger.cashBalance(ctx.societyId)).toFixed(2)).toBe(before.toFixed(2)); // a claim is not cash yet
      expect((await dueOf('member', member.id)).status).toBe('PENDING');

      const dup = await submit('member', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(409);
      expect(dup.body.error.code).toBe('claim_pending');

      await act('member', claim.body.id, 'approve').expect(403); // members cannot approve
      const approved = await act('admin', claim.body.id, 'approve').expect(200);
      expect(approved.body.status).toBe('CONFIRMED');
      expect(await dueOf('member', member.id)).toMatchObject({ status: 'PAID' });
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('500.00');

      const entries = await ctx.prisma.financialTransaction.findMany({ where: { referenceId: claim.body.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ transactionType: 'COLLECTION', direction: 'IN' });
      expect(entries[0].amount.toFixed(2)).toBe('500.00');

      const again = await submit('member', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(409);
      expect(again.body.error.code).toBe('already_paid');
      const notPending = await act('admin', claim.body.id, 'approve').expect(409);
      expect(notPending.body.error.code).toBe('not_pending');

      const audit = await ctx.prisma.auditLog.findMany({ where: { recordId: claim.body.id } });
      expect(audit.map((a) => a.action).sort()).toEqual(['payment.approve', 'payment.submit']);
    });

    it('rejecting needs a reason, leaves the month unpaid and lets the member resubmit', async () => {
      const m = await newMember('Reject Member');
      await withLogin('rej', m);
      const due = await dueOf('rej', m.id);
      const claim = await submit('rej', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      await act('admin', claim.body.id, 'reject', {}).expect(400);
      const rejected = await act('admin', claim.body.id, 'reject', { reason: 'Amount not received' }).expect(200);
      expect(rejected.body).toMatchObject({ status: 'REJECTED', rejectionReason: 'Amount not received' });
      expect((await dueOf('rej', m.id)).status).toBe('PENDING');
      await submit('rej', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
    });

    it('lets a member cancel their own pending claim, but nobody else\'s', async () => {
      const a = await newMember('Cancel A');
      const b = await newMember('Cancel B');
      await withLogin('ca', a);
      await withLogin('cb', b);
      const claim = await submit('ca', { collectionId: (await dueOf('ca', a.id)).id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      await api().post(`/api/v1/payments/${claim.body.id}/cancel`).set(as('cb')).expect(404);
      const cancelled = await api().post(`/api/v1/payments/${claim.body.id}/cancel`).set(as('ca')).expect(200);
      expect(cancelled.body.status).toBe('CANCELLED');
      await submit('ca', { collectionId: (await dueOf('ca', a.id)).id, paymentMode: 'CASH', paymentDate: today }).expect(201);
    });

    it('a member cannot claim for someone else\'s due', async () => {
      const other = await newMember('Other Person');
      const otherDue = await dueOf('admin', other.id);
      await submit('member', { collectionId: otherDue.id, paymentMode: 'CASH', paymentDate: today }).expect(404);
    });

    it('the admin can record a payment on behalf of a member (cash): confirmed immediately', async () => {
      const m = await newMember('Cash Member');
      const due = await dueOf('admin', m.id);
      const before = await ledger.cashBalance(ctx.societyId);
      const rec = await submit('admin', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      expect(rec.body).toMatchObject({ status: 'CONFIRMED', recordedByAdmin: true, amount: '500.00' });
      expect((await dueOf('admin', m.id)).status).toBe('PAID');
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('500.00');
    });

    it('an admin may approve a claim that they submitted themselves (D-053)', async () => {
      const m = await newMember('Self Approve');
      const due = await dueOf('admin', m.id);
      const admin = await ctx.prisma.user.findFirstOrThrow({ where: { mobileNumber: '9400000001' } });
      const p = await ctx.prisma.payment.create({
        data: { societyId: ctx.societyId, memberId: m.id, collectionId: due.id, amount: '500.00', paymentDate: toDate(today), paymentMode: 'CASH', status: 'PENDING_APPROVAL', submittedBy: admin.id, recordedByAdmin: false },
      });
      const res = await act('admin', p.id, 'approve').expect(200);
      expect(res.body.status).toBe('CONFIRMED');
    });

    it('reversal posts a ledger reversal, reopens the month, and can only happen once', async () => {
      const m = await newMember('Reverse Member');
      const due = await dueOf('admin', m.id);
      const before = await ledger.cashBalance(ctx.societyId);
      const rec = await submit('admin', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      await act('admin', rec.body.id, 'reverse', {}).expect(400); // reason required
      const rev = await act('admin', rec.body.id, 'reverse', { reason: 'Entered by mistake' }).expect(200);
      expect(rev.body).toMatchObject({ status: 'REVERSED', reversalReason: 'Entered by mistake' });
      expect((await dueOf('admin', m.id)).status).toBe('PENDING');
      expect((await ledger.cashBalance(ctx.societyId)).toFixed(2)).toBe(before.toFixed(2));
      const entries = await ctx.prisma.financialTransaction.findMany({ where: { referenceId: rec.body.id }, orderBy: { createdAt: 'asc' } });
      expect(entries.map((e) => e.transactionType)).toEqual(['COLLECTION', 'REVERSAL']);
      expect(entries[0].status).toBe('REVERSED');
      const twice = await act('admin', rec.body.id, 'reverse', { reason: 'again' }).expect(409);
      expect(twice.body.error.code).toBe('not_confirmed');
      await submit('admin', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(201); // payable again
    });
  });

  describe('one claim for many members (D-053)', () => {
    let master: { id: string; mobileNumber: string };
    let m1: { id: string; mobileNumber: string };
    let m2: { id: string };
    let m3: { id: string };
    let outsider: { id: string };
    const batch = (who: string, body: Record<string, unknown>, k = key()) =>
      api().post('/api/v1/payments/batch').set(as(who)).set('Idempotency-Key', k).send(body);

    beforeAll(async () => {
      master = await newMember('Batch Master', { isMaster: true });
      m1 = await newMember('Batch One', { masterMemberId: master.id });
      m2 = await newMember('Batch Two', { masterMemberId: master.id });
      m3 = await newMember('Batch Three', { masterMemberId: master.id });
      outsider = await newMember('Batch Outsider');
      await withLogin('bmaster', master, 'MASTER_MEMBER');
      await withLogin('bmember', m1);
    });

    it('a master submits one claim for several members; each due becomes a pending payment sharing one batch and screenshot', async () => {
      const dues = [await dueOf('bmaster', m1.id), await dueOf('bmaster', m2.id), await dueOf('bmaster', m3.id)];
      const proofKey = await upload('bmaster');
      const before = await ledger.cashBalance(ctx.societyId);
      const res = await batch('bmaster', { collectionIds: dues.map((d) => d.id), paymentMode: 'UPI', paymentDate: today, transactionReference: 'UTR-LUMP', proofKey, amount: '1.00' }).expect(201);

      expect(res.body).toMatchObject({ count: 3, totalAmount: '1500.00' });
      expect(res.body.payments).toHaveLength(3);
      for (const p of res.body.payments) {
        expect(p).toMatchObject({ status: 'PENDING_APPROVAL', amount: '500.00', enteredBy: 'MASTER', submittedByMe: true, hasProof: true, batchId: res.body.batchId });
      }
      expect((await ledger.cashBalance(ctx.societyId)).toFixed(2)).toBe(before.toFixed(2)); // nothing is cash until approved
      expect((await dueOf('admin', m2.id)).status).toBe('PENDING');

      // The master cannot approve or reject; only the Admin can, one payment at a time.
      await act('bmaster', res.body.payments[0].id, 'approve').expect(403);
      await act('bmaster', res.body.payments[0].id, 'reject', { reason: 'no way' }).expect(403);
      for (const p of res.body.payments) await act('admin', p.id, 'approve').expect(200);
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1500.00');
      expect((await dueOf('admin', m3.id)).status).toBe('PAID');

      // The member sees their own part of the batch, entered by the master.
      const mine = await api().get('/api/v1/payments').set(as('bmember')).expect(200);
      expect(mine.body.data.find((p: { batchId: string }) => p.batchId === res.body.batchId)).toMatchObject({ enteredBy: 'MASTER', submittedByMe: false });
    });

    it('is all-or-nothing: one due outside the master\'s members rejects the whole request', async () => {
      const mine = await newMember('Batch Four', { masterMemberId: master.id });
      const okDue = await dueOf('admin', mine.id);
      const strangerDue = await dueOf('admin', outsider.id);
      await batch('bmaster', { collectionIds: [okDue.id, strangerDue.id], paymentMode: 'CASH', paymentDate: today }).expect(404);
      expect(await ctx.prisma.payment.count({ where: { collectionId: okDue.id } })).toBe(0);
    });

    it('rejects the request if any month is already paid or already submitted, creating nothing', async () => {
      const a = await newMember('Batch Five', { masterMemberId: master.id });
      const b = await newMember('Batch Six', { masterMemberId: master.id });
      const dueA = await dueOf('admin', a.id);
      const dueB = await dueOf('admin', b.id);
      await submit('admin', { collectionId: dueA.id, paymentMode: 'CASH', paymentDate: today }).expect(201); // A is now paid
      const res = await batch('bmaster', { collectionIds: [dueA.id, dueB.id], paymentMode: 'CASH', paymentDate: today }).expect(409);
      expect(res.body.error.code).toBe('already_paid');
      expect(res.body.error.details[0].field).toBe('Batch Five');
      expect(await ctx.prisma.payment.count({ where: { collectionId: dueB.id } })).toBe(0);

      await batch('bmaster', { collectionIds: [dueB.id], paymentMode: 'CASH', paymentDate: today }).expect(201);
      const again = await batch('bmaster', { collectionIds: [dueB.id], paymentMode: 'CASH', paymentDate: today }).expect(409);
      expect(again.body.error.code).toBe('claim_pending');
    });

    it('validates the request and who may use it', async () => {
      const due = await dueOf('admin', m1.id);
      await batch('bmaster', { collectionIds: [], paymentMode: 'CASH', paymentDate: today }).expect(400);
      await batch('bmaster', { collectionIds: [due.id, due.id], paymentMode: 'CASH', paymentDate: today }).expect(400);
      await batch('bmaster', { collectionIds: [due.id], paymentMode: 'CASH', paymentDate: '2999-01-01' }).expect(422);
      await batch('bmember', { collectionIds: [due.id], paymentMode: 'CASH', paymentDate: today }).expect(403); // plain members use the single claim
      await api().post('/api/v1/payments/batch').set(as('bmaster')).send({ collectionIds: [due.id], paymentMode: 'CASH', paymentDate: today }).expect(400); // key required
    });

    it('a master cannot use the single-claim route for another member, only the batch route', async () => {
      const m = await newMember('Batch Seven', { masterMemberId: master.id });
      const due = await dueOf('admin', m.id);
      await submit('bmaster', { collectionId: due.id, paymentMode: 'CASH', paymentDate: today }).expect(404);
    });

    it('replaying the same Idempotency-Key creates the batch once', async () => {
      const m = await newMember('Batch Eight', { masterMemberId: master.id });
      const due = await dueOf('admin', m.id);
      const k = key();
      const body = { collectionIds: [due.id], paymentMode: 'CASH', paymentDate: today };
      const first = await batch('bmaster', body, k).expect(201);
      const second = await batch('bmaster', body, k).expect(201);
      expect(second.body.batchId).toBe(first.body.batchId);
      expect(await ctx.prisma.payment.count({ where: { collectionId: due.id } })).toBe(1);
    });

    describe('approving a whole batch', () => {
      const approveBatch = (who: string, batchId: string, k = key()) =>
        api().post(`/api/v1/payments/batch/${batchId}/approve`).set(as(who)).set('Idempotency-Key', k).send({});

      const newBatch = async (names: string[]) => {
        const members = [];
        for (const n of names) members.push(await newMember(n, { masterMemberId: master.id }));
        const res = await batch('bmaster', {
          collectionIds: await Promise.all(members.map(async (m) => (await dueOf('admin', m.id)).id)),
          paymentMode: 'UPI',
          paymentDate: today,
        }).expect(201);
        return { members, batchId: res.body.batchId as string, payments: res.body.payments as { id: string }[] };
      };

      it('the admin approves every payment of a batch in one request, posting one ledger entry per payment', async () => {
        const { members, batchId, payments } = await newBatch(['Approve A', 'Approve B', 'Approve C']);
        const before = await ledger.cashBalance(ctx.societyId);

        await approveBatch('bmaster', batchId).expect(403); // a master cannot approve, not even their own batch
        await approveBatch('bmember', batchId).expect(403);
        const res = await approveBatch('admin', batchId).expect(200);
        expect(res.body).toMatchObject({ batchId, count: 3, totalAmount: '1500.00' });
        expect(res.body.payments.every((p: { status: string }) => p.status === 'CONFIRMED')).toBe(true);

        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1500.00');
        for (const p of payments) expect(await ctx.prisma.financialTransaction.count({ where: { referenceId: p.id } })).toBe(1);
        for (const m of members) expect((await dueOf('admin', m.id)).status).toBe('PAID');

        const again = await approveBatch('admin', batchId).expect(409);
        expect(again.body.error.code).toBe('not_pending');
        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1500.00'); // nothing doubled
      });

      it('leaves payments that were already reviewed on their own untouched', async () => {
        const { members, batchId, payments } = await newBatch(['Partial A', 'Partial B', 'Partial C']);
        // The batch response is not ordered like the members, so take the rejected payment's own member.
        const rejected = (await act('admin', payments[1].id, 'reject', { reason: 'Amount not received' }).expect(200)).body as { member: { id: string } };
        const before = await ledger.cashBalance(ctx.societyId);

        const res = await approveBatch('admin', batchId).expect(200);
        expect(res.body).toMatchObject({ count: 2, totalAmount: '1000.00' });
        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1000.00');
        expect((await dueOf('admin', rejected.member.id)).status).toBe('PENDING'); // the rejected one stays unpaid
        void members;
        const detail = await api().get(`/api/v1/payments/${payments[1].id}`).set(as('admin')).expect(200);
        expect(detail.body.status).toBe('REJECTED');
      });

      it('lists the payments of one batch, and an unknown batch is not found', async () => {
        const { batchId } = await newBatch(['List A', 'List B']);
        const list = await api().get(`/api/v1/payments?batchId=${batchId}`).set(as('admin')).expect(200);
        expect(list.body.meta.total).toBe(2);
        expect(list.body.data.every((p: { batchId: string }) => p.batchId === batchId)).toBe(true);
        await approveBatch('admin', randomUUID()).expect(404);
        await api().post(`/api/v1/payments/batch/${batchId}/approve`).set(as('admin')).send({}).expect(400); // key required
      });

      it('two simultaneous approvals of the same batch confirm it only once', async () => {
        const { batchId } = await newBatch(['Race A', 'Race B']);
        const before = await ledger.cashBalance(ctx.societyId);
        const [x, y] = await Promise.all([approveBatch('admin', batchId), approveBatch('admin', batchId)]);
        expect([x.status, y.status].sort()).toEqual([200, 409]);
        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1000.00');
      });

      it('replaying the same Idempotency-Key returns the original result without approving again', async () => {
        const { batchId } = await newBatch(['Replay A']);
        const k = key();
        const before = await ledger.cashBalance(ctx.societyId);
        const first = await approveBatch('admin', batchId, k).expect(200);
        const second = await approveBatch('admin', batchId, k).expect(200);
        expect(second.body).toEqual(first.body);
        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('500.00');
      });
    });

    it('an admin batch is recorded and confirmed at once', async () => {
      const x = await newMember('Batch Nine');
      const y = await newMember('Batch Ten');
      const before = await ledger.cashBalance(ctx.societyId);
      const res = await batch('admin', { collectionIds: [(await dueOf('admin', x.id)).id, (await dueOf('admin', y.id)).id], paymentMode: 'CASH', paymentDate: today }).expect(201);
      expect(res.body.payments.every((p: { status: string; enteredBy: string }) => p.status === 'CONFIRMED' && p.enteredBy === 'ADMIN')).toBe(true);
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1000.00');
    });
  });

  describe('uploads and screenshots', () => {
    it('only accepts real images and own uploads', async () => {
      const m = await newMember('Upload Member');
      await withLogin('up', m);
      const bad = await api().post('/api/v1/uploads/payment-proof').set(as('up')).set('Content-Type', 'image/png').send(Buffer.from('not an image at all')).expect(400);
      expect(bad.body.error.code).toBe('invalid_file');
      await api().post('/api/v1/uploads/payment-proof').set(as('up')).expect(400); // no body
      const big = await api().post('/api/v1/uploads/payment-proof').set(as('up')).set('Content-Type', 'image/png').send(Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])).expect(413);
      expect(big.body.error.code).toBe('file_too_large');
      await api().post('/api/v1/uploads/payment-proof').send({}).expect(401);

      const adminKey = await upload('admin');
      const due = await dueOf('up', m.id);
      const res = await submit('up', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, proofKey: adminKey }).expect(400);
      expect(res.body.error.code).toBe('invalid_proof'); // someone else's upload
      const traversal = await submit('up', { collectionId: due.id, paymentMode: 'UPI', paymentDate: today, proofKey: '../../etc/passwd' }).expect(400);
      expect(traversal.body.error.code).toBe('invalid_proof');
    });

    it('screenshots are visible to every member (D-089)', async () => {
      const master = await newMember('Proof Master', { isMaster: true });
      const owner = await newMember('Proof Owner', { masterMemberId: master.id });
      const stranger = await newMember('Proof Stranger');
      await withLogin('pm', master, 'MASTER_MEMBER');
      await withLogin('po', owner);
      await withLogin('ps', stranger);
      const claim = await submit('po', { collectionId: (await dueOf('po', owner.id)).id, paymentMode: 'UPI', paymentDate: today, proofKey: await upload('po') }).expect(201);

      for (const who of ['po', 'admin', 'pm']) {
        const res = await api().get(`/api/v1/payments/${claim.body.id}/proof`).set(as(who)).expect(200);
        expect(res.headers['content-type']).toBe('image/png');
        expect(res.body.length ?? Buffer.byteLength(res.text ?? '')).toBeGreaterThan(0);
      }
      // While the claim waits only its owner, their master and the Admin see it; once confirmed, everyone can see the screenshot.
      await api().get(`/api/v1/payments/${claim.body.id}/proof`).set(as('ps')).expect(404);
      await act('admin', claim.body.id, 'approve').expect(200);
      await api().get(`/api/v1/payments/${claim.body.id}/proof`).set(as('ps')).expect(200);
      await api().get(`/api/v1/payments/${claim.body.id}`).set(as('ps')).expect(200);
      await api().get(`/api/v1/payments/${claim.body.id}/proof`).expect(401);
    });
  });

  describe('visibility of dues and payments', () => {
    it('every member sees all dues and payments (D-089); the admin sees the approval queue', async () => {
      const a = await newMember('Vis A');
      const b = await newMember('Vis B');
      await withLogin('va', a);
      await withLogin('vb', b);
      const claim = await submit('va', { collectionId: (await dueOf('va', a.id)).id, paymentMode: 'CASH', paymentDate: today }).expect(201);

      const month = await api().get(`/api/v1/collections?month=${thisMonth}&pageSize=200`).set(as('vb')).expect(200);
      expect(month.body.data.some((r: { member: { id: string } }) => r.member.id === a.id)).toBe(true);
      await api().get(`/api/v1/members/${a.id}/collections`).set(as('vb')).expect(200);

      // A claim that still waits is hidden from other members (D-090) but not from its owner or the Admin.
      const others = await api().get('/api/v1/payments?pageSize=100').set(as('vb')).expect(200);
      expect(others.body.data.find((p: { id: string }) => p.id === claim.body.id)).toBeUndefined();
      await api().get(`/api/v1/payments/${claim.body.id}`).set(as('vb')).expect(404);
      const aRow = (await api().get(`/api/v1/collections?month=${thisMonth}&memberId=${a.id}`).set(as('vb')).expect(200)).body.data[0];
      expect(aRow.payment).toBeNull();
      for (const who of ['va', 'admin']) {
        const mine = await api().get('/api/v1/payments?pageSize=100').set(as(who)).expect(200);
        expect(mine.body.data.find((p: { id: string }) => p.id === claim.body.id)).toBeDefined();
        expect((await api().get(`/api/v1/collections?month=${thisMonth}&memberId=${a.id}`).set(as(who)).expect(200)).body.data[0].payment).not.toBeNull();
      }
      const queue = await api().get('/api/v1/payments?status=PENDING_APPROVAL&pageSize=100').set(as('admin')).expect(200);
      expect(queue.body.data.find((p: { id: string }) => p.id === claim.body.id)).toBeDefined();
      // Once the Admin confirms it, everyone sees it.
      await act('admin', claim.body.id, 'approve').expect(200);
      expect((await api().get(`/api/v1/payments/${claim.body.id}`).set(as('vb')).expect(200)).body.status).toBe('CONFIRMED');
    });
  });

  describe('late payment penalty (D-056)', () => {
    // March 2026: the last date to pay is 2026-03-10; each day after that costs 10.00 until the day the member paid.
    const MARCH = '2026-03-01';
    const dueDay = (n: number) => `2026-03-${String(n).padStart(2, '0')}`;
    let master: { id: string; mobileNumber: string };
    let pMember: { id: string; mobileNumber: string };

    const marchDue = async (memberId: string) => dueOf('admin', memberId, MARCH);
    const entriesOf = (paymentId: string) =>
      ctx.prisma.financialTransaction.findMany({ where: { referenceId: paymentId }, orderBy: { createdAt: 'asc' } });
    const approve = (id: string, body: Record<string, unknown> = {}) => act('admin', id, 'approve', body);

    beforeAll(async () => {
      master = await newMember('Penalty Master', { isMaster: true });
      pMember = await newMember('Penalty Member', { masterMemberId: master.id });
      await withLogin('penmaster', master, 'MASTER_MEMBER');
      await withLogin('penmember', pMember);
    });

    it('charges 10.00 per day after the 10th, up to the day the member paid, on top of the 500.00', async () => {
      const cases: [number, string][] = [
        [10, '0.00'], // on the last date: no penalty
        [11, '10.00'], // first late day
        [20, '100.00'],
      ];
      for (const [day, pen] of cases) {
        const m = await newMember(`Penalty Day ${day}`);
        await withLogin(`pd${day}`, m);
        const due = await marchDue(m.id);
        const before = await ledger.cashBalance(ctx.societyId);
        const claim = await submit(`pd${day}`, { collectionId: due.id, paymentMode: 'CASH', paymentDate: dueDay(day) }).expect(201);
        expect(claim.body).toMatchObject({ amount: '500.00', penaltyComputed: pen, penaltyAmount: pen, penaltyAdjusted: false });
        expect(claim.body.totalAmount).toBe((500 + Number(pen)).toFixed(2));

        await approve(claim.body.id).expect(200);
        const entries = await entriesOf(claim.body.id);
        expect(entries.map((e) => e.transactionType)).toEqual(Number(pen) > 0 ? ['COLLECTION', 'PENALTY'] : ['COLLECTION']);
        expect(entries.every((e) => e.direction === 'IN')).toBe(true);
        expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe((500 + Number(pen)).toFixed(2));
        expect((await marchDue(m.id)).penaltyPaid).toBe(pen);
      }
    });

    it('a pending due shows the penalty accrued so far, counted to today', async () => {
      const m = await newMember('Penalty Accrual');
      const due = await marchDue(m.id);
      const ms = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
      const days = Math.max(0, Math.round((ms(todayIst()) - ms('2026-03-10')) / 86_400_000));
      expect(due).toMatchObject({ daysLate: days, penaltyDue: (days * 10).toFixed(2), penaltyPaid: '0.00' });
      // The current month is not late until after the 10th.
      const current = await dueOf('admin', m.id);
      expect(current.daysLate).toBe(Math.max(0, Math.round((ms(todayIst()) - ms(`${thisMonth.slice(0, 7)}-10`)) / 86_400_000)));
    });

    it('the admin can change the penalty while approving: charge nothing for a member who paid on time but forgot to report', async () => {
      const m = await newMember('Penalty Forgot');
      await withLogin('penforgot', m);
      const due = await marchDue(m.id);
      // Reported late (the member entered the day they reported), so the system calculates 100.00.
      const claim = await submit('penforgot', { collectionId: due.id, paymentMode: 'UPI', paymentDate: dueDay(20) }).expect(201);
      expect(claim.body.penaltyAmount).toBe('100.00');
      const before = await ledger.cashBalance(ctx.societyId);

      const noReason = await approve(claim.body.id, { penaltyAmount: '0.00' }).expect(422);
      expect(noReason.body.error.code).toBe('penalty_reason_required');
      expect((await api().get(`/api/v1/payments/${claim.body.id}`).set(as('admin')).expect(200)).body.status).toBe('PENDING_APPROVAL');

      const ok = await approve(claim.body.id, { penaltyAmount: '0.00', penaltyReason: 'Paid on the 8th, forgot to report' }).expect(200);
      expect(ok.body).toMatchObject({
        status: 'CONFIRMED',
        penaltyComputed: '100.00',
        penaltyAmount: '0.00',
        penaltyAdjusted: true,
        penaltyReason: 'Paid on the 8th, forgot to report',
        totalAmount: '500.00',
      });
      expect((await entriesOf(claim.body.id)).map((e) => e.transactionType)).toEqual(['COLLECTION']);
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('500.00');
      expect((await marchDue(m.id)).penaltyPaid).toBe('0.00');

      const audit = await ctx.prisma.auditLog.findFirstOrThrow({ where: { recordId: claim.body.id, action: 'payment.penalty_adjust' } });
      expect(audit.before).toMatchObject({ penaltyComputed: '100.00', penaltyAmount: '100.00' });
      expect(audit.after).toMatchObject({ penaltyAmount: '0.00', reason: 'Paid on the 8th, forgot to report' });
    });

    it('the admin can also raise the penalty, and confirming the calculated value needs no reason', async () => {
      const a = await newMember('Penalty Raise');
      const b = await newMember('Penalty Same');
      await withLogin('penraise', a);
      await withLogin('pensame', b);
      const claimA = await submit('penraise', { collectionId: (await marchDue(a.id)).id, paymentMode: 'CASH', paymentDate: dueDay(12) }).expect(201); // 20.00
      const raised = await approve(claimA.body.id, { penaltyAmount: '35.50', penaltyReason: 'Includes a bank fee' }).expect(200);
      expect(raised.body).toMatchObject({ penaltyComputed: '20.00', penaltyAmount: '35.50', penaltyAdjusted: true });
      expect((await entriesOf(claimA.body.id)).find((e) => e.transactionType === 'PENALTY')?.amount.toFixed(2)).toBe('35.50');

      const claimB = await submit('pensame', { collectionId: (await marchDue(b.id)).id, paymentMode: 'CASH', paymentDate: dueDay(12) }).expect(201);
      const same = await approve(claimB.body.id, { penaltyAmount: '20.00' }).expect(200);
      expect(same.body).toMatchObject({ penaltyAmount: '20.00', penaltyAdjusted: false, penaltyReason: null });
    });

    it('only the admin can set the penalty: members and masters are refused', async () => {
      const m = await newMember('Penalty Nope');
      await withLogin('pennope', m);
      const due = await marchDue(m.id);
      const res = await submit('pennope', { collectionId: due.id, paymentMode: 'CASH', paymentDate: dueDay(20), penaltyAmount: '0.00', penaltyReason: 'please waive' }).expect(403);
      expect(res.body.error.code).toBe('penalty_adjust_forbidden');
      const claim = await submit('pennope', { collectionId: due.id, paymentMode: 'CASH', paymentDate: dueDay(20) }).expect(201);
      await approve(claim.body.id, { penaltyAmount: '0.00', penaltyReason: 'x y z' }).expect(200); // admin
      await act('penmaster', claim.body.id, 'approve', { penaltyAmount: '0.00', penaltyReason: 'x y z' }).expect(403);
    });

    it('an admin recording on behalf can set the penalty at once, with a reason', async () => {
      const m = await newMember('Penalty Record');
      const due = await marchDue(m.id);
      const body = { collectionId: due.id, paymentMode: 'CASH', paymentDate: dueDay(15) }; // calculated 50.00
      const noReason = await submit('admin', { ...body, penaltyAmount: '0.00' }).expect(422);
      expect(noReason.body.error.code).toBe('penalty_reason_required');
      const rec = await submit('admin', { ...body, penaltyAmount: '0.00', penaltyReason: 'Cash handed over on the 9th' }).expect(201);
      expect(rec.body).toMatchObject({ status: 'CONFIRMED', penaltyComputed: '50.00', penaltyAmount: '0.00', penaltyAdjusted: true });
    });

    it('reversing a payment reverses both the contribution and the penalty entries', async () => {
      const m = await newMember('Penalty Reverse');
      const due = await marchDue(m.id);
      const before = await ledger.cashBalance(ctx.societyId);
      const rec = await submit('admin', { collectionId: due.id, paymentMode: 'CASH', paymentDate: dueDay(13) }).expect(201); // 30.00
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('530.00');
      await act('admin', rec.body.id, 'reverse', { reason: 'Entered twice' }).expect(200);
      expect((await ledger.cashBalance(ctx.societyId)).toFixed(2)).toBe(before.toFixed(2));
      const types = (await entriesOf(rec.body.id)).map((e) => e.transactionType);
      expect(types).toEqual(['COLLECTION', 'PENALTY', 'REVERSAL', 'REVERSAL']);
      expect((await marchDue(m.id)).penaltyPaid).toBe('0.00');
    });

    it('a master batch carries each member\'s penalty, and approving the whole batch collects all of it', async () => {
      const x = await newMember('Penalty Batch X', { masterMemberId: master.id });
      const y = await newMember('Penalty Batch Y', { masterMemberId: master.id });
      const ids = [(await marchDue(x.id)).id, (await marchDue(y.id)).id];
      const before = await ledger.cashBalance(ctx.societyId);
      const res = await api()
        .post('/api/v1/payments/batch').set(as('penmaster')).set('Idempotency-Key', key())
        .send({ collectionIds: ids, paymentMode: 'UPI', paymentDate: dueDay(15) }).expect(201); // 50.00 each
      expect(res.body).toMatchObject({ count: 2, totalPenalty: '100.00', totalAmount: '1100.00' });
      expect(res.body.payments.every((p: { penaltyAmount: string }) => p.penaltyAmount === '50.00')).toBe(true);

      const done = await api().post(`/api/v1/payments/batch/${res.body.batchId}/approve`).set(as('admin')).set('Idempotency-Key', key()).send({}).expect(200);
      expect(done.body).toMatchObject({ count: 2, totalPenalty: '100.00', totalAmount: '1100.00' });
      expect((await ledger.cashBalance(ctx.societyId)).minus(before).toFixed(2)).toBe('1100.00');
    });

    it('quote shows contribution + penalty for a date, with the same visibility rules as claiming', async () => {
      const own = await marchDue(pMember.id);
      const quote = (who: string, body: Record<string, unknown>) => api().post('/api/v1/payments/quote').set(as(who)).send(body);

      const q = await quote('penmember', { collectionIds: [own.id], paymentDate: dueDay(12) }).expect(200);
      expect(q.body).toMatchObject({ penaltyPerDay: '10.00', totalContribution: '500.00', totalPenalty: '20.00', total: '520.00' });
      expect(q.body.items[0]).toMatchObject({ daysLate: 2, penalty: '20.00', total: '520.00' });
      const onTime = await quote('penmember', { collectionIds: [own.id], paymentDate: dueDay(9) }).expect(200);
      expect(onTime.body).toMatchObject({ totalPenalty: '0.00', total: '500.00' });

      const stranger = await newMember('Penalty Quote Stranger');
      const strangerDue = await marchDue(stranger.id);
      await quote('penmember', { collectionIds: [strangerDue.id], paymentDate: dueDay(12) }).expect(404);
      await quote('penmaster', { collectionIds: [own.id], paymentDate: dueDay(12) }).expect(200); // pMember is their member
      await quote('penmaster', { collectionIds: [strangerDue.id], paymentDate: dueDay(12) }).expect(404);
      await quote('penmember', { collectionIds: [own.id], paymentDate: '2999-01-01' }).expect(422);
    });

    it('the admin can change the penalty rate; new claims use it; others cannot', async () => {
      await api().put('/api/v1/settings/penalty').set(as('penmember')).send({ perDay: '25.00' }).expect(403);
      await api().put('/api/v1/settings/penalty').set(as('admin')).send({ perDay: '-5' }).expect(400);
      const set = await api().put('/api/v1/settings/penalty').set(as('admin')).send({ perDay: '25.00' }).expect(200);
      expect(set.body.penaltyPerDay).toBe('25.00');
      try {
        const m = await newMember('Penalty Rate');
        const due = await marchDue(m.id);
        const q = await api().post('/api/v1/payments/quote').set(as('admin')).send({ collectionIds: [due.id], paymentDate: dueDay(12) }).expect(200);
        expect(q.body.totalPenalty).toBe('50.00'); // 2 days x 25.00
      } finally {
        await api().put('/api/v1/settings/penalty').set(as('admin')).send({ perDay: '10.00' }).expect(200);
      }
      const settings = await api().get('/api/v1/settings/collections').set(as('admin')).expect(200);
      expect(settings.body).toMatchObject({ penaltyPerDay: '10.00', dueDay: 10 });
    });

    it('the database refuses a changed penalty that has no reason', async () => {
      const m = await newMember('Penalty DB');
      const due = await marchDue(m.id);
      const admin = await ctx.prisma.user.findFirstOrThrow({ where: { mobileNumber: '9400000001' } });
      await expect(
        ctx.prisma.payment.create({
          data: { societyId: ctx.societyId, memberId: m.id, collectionId: due.id, amount: '500.00', penaltyComputed: '100.00', penaltyAmount: '0.00', paymentDate: toDate(dueDay(20)), paymentMode: 'CASH', status: 'PENDING_APPROVAL', submittedBy: admin.id },
        }),
      ).rejects.toThrow();
    });
  });

  describe('safety under retries and races', () => {
    it('a repeated submit with the same Idempotency-Key creates one payment', async () => {
      const m = await newMember('Idem Member');
      await withLogin('idem', m);
      const due = await dueOf('idem', m.id);
      const k = key();
      const body = { collectionId: due.id, paymentMode: 'CASH', paymentDate: today };
      const first = await submit('idem', body, k).expect(201);
      const second = await submit('idem', body, k).expect(201);
      expect(second.body.id).toBe(first.body.id);
      expect(await ctx.prisma.payment.count({ where: { collectionId: due.id } })).toBe(1);
      await api().post('/api/v1/payments').set(as('idem')).send(body).expect(400); // header required
    });

    it('two simultaneous claims for one month: exactly one wins', async () => {
      const m = await newMember('Race Member');
      await withLogin('race', m);
      const due = await dueOf('race', m.id);
      const body = { collectionId: due.id, paymentMode: 'CASH', paymentDate: today };
      const [x, y] = await Promise.all([submit('race', body), submit('race', body)]);
      expect([x.status, y.status].sort()).toEqual([201, 409]);
      expect(await ctx.prisma.payment.count({ where: { collectionId: due.id, status: 'PENDING_APPROVAL' } })).toBe(1);
    });

    it('approve and reject at the same moment: only one takes effect and the ledger is never double-posted', async () => {
      const m = await newMember('Race Review');
      await withLogin('rr', m);
      const claim = await submit('rr', { collectionId: (await dueOf('rr', m.id)).id, paymentMode: 'CASH', paymentDate: today }).expect(201);
      const [a, r] = await Promise.all([act('admin', claim.body.id, 'approve'), act('admin', claim.body.id, 'reject', { reason: 'Not received' })]);
      expect([a.status, r.status].sort()).toEqual([200, 409]);
      const entries = await ctx.prisma.financialTransaction.count({ where: { referenceId: claim.body.id } });
      expect(entries).toBe(a.status === 200 ? 1 : 0);
    });

    it('the database itself refuses two open payments for one month and partly-paid months', async () => {
      const m = await newMember('DB Rules');
      const due = await dueOf('admin', m.id);
      const admin = await ctx.prisma.user.findFirstOrThrow({ where: { mobileNumber: '9400000001' } });
      const base = { societyId: ctx.societyId, memberId: m.id, collectionId: due.id, amount: '500.00', paymentDate: toDate(today), paymentMode: 'CASH' as const, submittedBy: admin.id };
      await ctx.prisma.payment.create({ data: { ...base, status: 'PENDING_APPROVAL' } });
      await expect(ctx.prisma.payment.create({ data: { ...base, status: 'PENDING_APPROVAL' } })).rejects.toThrow();
      await expect(ctx.prisma.$executeRaw`UPDATE monthly_collections SET paid_amount = 100, status = 'PENDING' WHERE id = ${due.id}::uuid`).rejects.toThrow();
      await expect(ctx.prisma.$executeRaw`UPDATE monthly_collections SET paid_amount = 100, status = 'PAID' WHERE id = ${due.id}::uuid`).rejects.toThrow();
    });
  });
});
