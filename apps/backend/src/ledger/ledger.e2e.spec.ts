import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { createTestApp, TestCtx } from '../../test/helpers';
import { LedgerService } from './ledger.service';
import { AuditService } from '../audit/audit.service';

describe('Ledger and audit primitives (e2e)', () => {
  let ctx: TestCtx;
  let ledger: LedgerService;
  let audit: AuditService;
  const actor = randomUUID();
  const today = '2026-12-01';

  beforeAll(async () => {
    ctx = await createTestApp();
    ledger = ctx.app.get(LedgerService);
    audit = ctx.app.get(AuditService);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  const post = (over: Partial<Parameters<LedgerService['post']>[0]> = {}) =>
    ledger.post({
      societyId: ctx.societyId,
      type: 'COLLECTION',
      direction: 'IN',
      amount: '500.00',
      transactionDate: today,
      createdBy: actor,
      ...over,
    });

  it('posts an entry and computes the cash balance from IN minus OUT', async () => {
    const start = await ledger.cashBalance(ctx.societyId);
    await post({ amount: '500.00' });
    await post({ type: 'LOAN_DISBURSEMENT', direction: 'OUT', amount: '120.50' });
    const end = await ledger.cashBalance(ctx.societyId);
    expect(end.minus(start).toFixed(2)).toBe('379.50');
  });

  it('keeps exact decimals (no floating point drift)', async () => {
    const start = await ledger.cashBalance(ctx.societyId);
    for (let i = 0; i < 10; i++) await post({ amount: '0.10' });
    expect((await ledger.cashBalance(ctx.societyId)).minus(start).toFixed(2)).toBe('1.00');
  });

  it('rejects invalid amounts, directions and splits at the service layer', async () => {
    await expect(post({ amount: '0' })).rejects.toMatchObject({ code: 'invalid_amount' });
    await expect(post({ amount: '10.123' })).rejects.toMatchObject({ code: 'invalid_amount' });
    await expect(post({ type: 'LOAN_DISBURSEMENT', direction: 'IN' })).rejects.toMatchObject({ code: 'invalid_direction' });
    await expect(post({ type: 'EMI_RECEIPT', principalAmount: '300.00', interestAmount: '100.00' })).rejects.toMatchObject({
      code: 'invalid_split',
    });
  });

  describe('immutability enforced by the database', () => {
    it('forbids deleting a ledger row', async () => {
      const row = await post();
      await expect(ctx.prisma.financialTransaction.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
    });

    it('forbids changing the amount or any field other than the POSTED->REVERSED status flip', async () => {
      const row = await post();
      await expect(
        ctx.prisma.financialTransaction.update({ where: { id: row.id }, data: { amount: new Prisma.Decimal('1.00') } }),
      ).rejects.toThrow(/append-only/);
      await expect(
        ctx.prisma.financialTransaction.update({ where: { id: row.id }, data: { description: 'edited' } }),
      ).rejects.toThrow(/append-only/);
    });

    it('forbids raw SQL UPDATE/DELETE/TRUNCATE on ledger and audit', async () => {
      const row = await post();
      await expect(ctx.prisma.$executeRaw`UPDATE financial_transactions SET amount = 1 WHERE id = ${row.id}::uuid`).rejects.toThrow();
      await expect(ctx.prisma.$executeRawUnsafe('TRUNCATE financial_transactions CASCADE')).rejects.toThrow();
      await audit.record({ societyId: ctx.societyId, actorUserId: actor, action: 'test.event', recordType: 'test' });
      await expect(ctx.prisma.$executeRawUnsafe('UPDATE audit_logs SET action = \'x\'')).rejects.toThrow(/append-only/);
      await expect(ctx.prisma.$executeRawUnsafe('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
      await expect(ctx.prisma.$executeRawUnsafe('TRUNCATE audit_logs CASCADE')).rejects.toThrow();
    });

    it('rejects a non-positive amount directly in SQL (CHECK constraint)', async () => {
      await expect(
        ctx.prisma.$executeRaw`INSERT INTO financial_transactions (id, society_id, transaction_type, direction, amount, transaction_date, created_by)
          VALUES (gen_random_uuid(), ${ctx.societyId}::uuid, 'COLLECTION', 'IN', -5, '2026-12-01', gen_random_uuid())`,
      ).rejects.toThrow();
    });
  });

  describe('reversal', () => {
    it('nets the balance back, flips the original once, and links the reversal', async () => {
      const before = await ledger.cashBalance(ctx.societyId);
      const original = await post({ amount: '250.00' });
      const reversal = await ctx.prisma.$transaction((tx) =>
        ledger.reverse(
          { societyId: ctx.societyId, transactionId: original.id, reason: 'entered twice', createdBy: actor, date: today },
          tx,
        ),
      );
      expect(reversal.direction).toBe('OUT');
      expect(reversal.reversalOfTransactionId).toBe(original.id);
      expect((await ledger.cashBalance(ctx.societyId)).toFixed(2)).toBe(before.toFixed(2));

      const flipped = await ctx.prisma.financialTransaction.findUniqueOrThrow({ where: { id: original.id } });
      expect(flipped.status).toBe('REVERSED');
      expect(flipped.amount.toFixed(2)).toBe('250.00');

      await expect(
        ctx.prisma.$transaction((tx) =>
          ledger.reverse({ societyId: ctx.societyId, transactionId: original.id, reason: 'again', createdBy: actor, date: today }, tx),
        ),
      ).rejects.toMatchObject({ code: 'already_reversed' });
    });

    it('cannot reverse a reversal', async () => {
      const original = await post({ amount: '10.00' });
      const reversal = await ctx.prisma.$transaction((tx) =>
        ledger.reverse({ societyId: ctx.societyId, transactionId: original.id, reason: 'x', createdBy: actor, date: today }, tx),
      );
      await expect(
        ctx.prisma.$transaction((tx) =>
          ledger.reverse({ societyId: ctx.societyId, transactionId: reversal.id, reason: 'y', createdBy: actor, date: today }, tx),
        ),
      ).rejects.toMatchObject({ code: 'already_reversed' });
    });
  });

  it('audit rows written inside a rolled-back transaction disappear with it (atomic with the change)', async () => {
    const marker = randomUUID();
    await expect(
      ctx.prisma.$transaction(async (tx) => {
        await audit.record({ societyId: ctx.societyId, action: 'test.rollback', recordType: 'test', recordId: marker }, tx);
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await ctx.prisma.auditLog.count({ where: { recordId: marker } })).toBe(0);
  });
});
