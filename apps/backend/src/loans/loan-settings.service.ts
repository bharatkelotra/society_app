import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser } from '@society/shared';
import { AuditService, Db } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_LOAN_INTEREST = '1.00'; // percent per month of the remaining principal (D-059)
export const DEFAULT_LOAN_DUE_DAY = 10;

export interface LoanSettingsDto {
  interestRateMonthly: string;
  dueDay: number;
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

  async get(societyId: string): Promise<LoanSettingsDto> {
    return { interestRateMonthly: (await this.interestRate(societyId)).toFixed(2), dueDay: await this.dueDay(societyId) };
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
