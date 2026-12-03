import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser } from '@society/shared';
import { AuditService, Db } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_LOAN_INTEREST = '1.00'; // percent per month of the remaining principal (D-059)
export const DEFAULT_LOAN_DUE_DAY = 10;
export const DEFAULT_LOAN_PENALTY = '10.00'; // rupees per account per day after the due date (D-067)

export interface LoanSettingsDto {
  interestRateMonthly: string;
  dueDay: number;
  /** Largest loan per account, or null when no limit is set. */
  maxPerAccount: string | null;
  /** Late penalty in rupees per account per day. */
  penaltyPerAccountPerDay: string;
}

@Injectable()
export class LoanSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async interestRate(societyId: string, db: Db = this.prisma): Promise<Prisma.Decimal> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'loan_interest_rate_monthly' } } });
    const raw = typeof row?.value === 'string' || typeof row?.value === 'number' ? String(row.value) : DEFAULT_LOAN_INTEREST;
    return /^\d{1,3}(\.\d{1,2})?$/.test(raw) ? new Prisma.Decimal(raw) : new Prisma.Decimal(DEFAULT_LOAN_INTEREST);
  }

  async dueDay(societyId: string, db: Db = this.prisma): Promise<number> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'loan_due_day' } } });
    const v = typeof row?.value === 'number' ? row.value : DEFAULT_LOAN_DUE_DAY;
    return v >= 1 && v <= 28 ? v : DEFAULT_LOAN_DUE_DAY;
  }

  async maxPerAccount(societyId: string, db: Db = this.prisma): Promise<Prisma.Decimal | null> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'loan_max_per_account' } } });
    const raw = typeof row?.value === 'string' || typeof row?.value === 'number' ? String(row.value) : null;
    return raw && /^\d+(\.\d{1,2})?$/.test(raw) && Number(raw) > 0 ? new Prisma.Decimal(raw) : null;
  }

  async penaltyPerAccountPerDay(societyId: string, db: Db = this.prisma): Promise<Prisma.Decimal> {
    const row = await db.societySetting.findUnique({ where: { societyId_key: { societyId, key: 'loan_penalty_per_account_per_day' } } });
    const raw = typeof row?.value === 'string' || typeof row?.value === 'number' ? String(row.value) : DEFAULT_LOAN_PENALTY;
    return /^\d+(\.\d{1,2})?$/.test(raw) ? new Prisma.Decimal(raw) : new Prisma.Decimal(DEFAULT_LOAN_PENALTY);
  }

  async setPenalty(actor: CurrentUser, perAccountPerDay: string, client: { ip?: string | null }): Promise<LoanSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.penaltyPerAccountPerDay(actor.societyId, tx);
      const value = new Prisma.Decimal(perAccountPerDay).toFixed(2);
      await tx.societySetting.upsert({
        where: { societyId_key: { societyId: actor.societyId, key: 'loan_penalty_per_account_per_day' } },
        update: { value, updatedBy: actor.id },
        create: { societyId: actor.societyId, key: 'loan_penalty_per_account_per_day', value, updatedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'settings.loan_penalty', recordType: 'society_setting', recordId: 'loan_penalty_per_account_per_day', before: { perAccountPerDay: before.toFixed(2) }, after: { perAccountPerDay: value }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor.societyId);
  }

  async get(societyId: string): Promise<LoanSettingsDto> {
    const max = await this.maxPerAccount(societyId);
    return {
      interestRateMonthly: (await this.interestRate(societyId)).toFixed(2),
      dueDay: await this.dueDay(societyId),
      maxPerAccount: max ? max.toFixed(2) : null,
      penaltyPerAccountPerDay: (await this.penaltyPerAccountPerDay(societyId)).toFixed(2),
    };
  }

  /** Largest loan per account (null = no limit). Existing loans are not re-checked. */
  async setMaxPerAccount(actor: CurrentUser, amount: string | null, client: { ip?: string | null }): Promise<LoanSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.maxPerAccount(actor.societyId, tx);
      const value = amount === null ? '' : new Prisma.Decimal(amount).toFixed(2);
      await tx.societySetting.upsert({
        where: { societyId_key: { societyId: actor.societyId, key: 'loan_max_per_account' } },
        update: { value, updatedBy: actor.id },
        create: { societyId: actor.societyId, key: 'loan_max_per_account', value, updatedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'settings.loan_limit', recordType: 'society_setting', recordId: 'loan_max_per_account', before: { amountPerAccount: before ? before.toFixed(2) : null }, after: { amountPerAccount: value || null }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor.societyId);
  }

  /** The default rate for NEW loans. Existing loans keep the rate they were created with (change those by restructure). */
  async setInterestRate(actor: CurrentUser, ratePercent: string, client: { ip?: string | null }): Promise<LoanSettingsDto> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.interestRate(actor.societyId, tx);
      const value = new Prisma.Decimal(ratePercent).toFixed(2);
      await tx.societySetting.upsert({
        where: { societyId_key: { societyId: actor.societyId, key: 'loan_interest_rate_monthly' } },
        update: { value, updatedBy: actor.id },
        create: { societyId: actor.societyId, key: 'loan_interest_rate_monthly', value, updatedBy: actor.id },
      });
      await this.audit.record(
        { societyId: actor.societyId, actorUserId: actor.id, action: 'settings.loan_interest', recordType: 'society_setting', recordId: 'loan_interest_rate_monthly', before: { rate: before.toFixed(2) }, after: { rate: value }, ip: client.ip },
        tx,
      );
    });
    return this.get(actor.societyId);
  }
}
