import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Either the root client or an interactive-transaction client. */
export type Db = PrismaClient | Prisma.TransactionClient;

export interface AuditEntry {
  societyId: string;
  actorUserId?: string | null;
  action: string; // e.g. 'member.create', 'loan.approve', 'auth.login'
  recordType: string;
  recordId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append an audit row. Pass the transaction client (`tx`) when auditing a money/state change so the
   * audit row commits atomically with the change itself.
   */
  async record(entry: AuditEntry, tx?: Db): Promise<void> {
    const db = tx ?? this.prisma;
    await db.auditLog.create({
      data: {
        societyId: entry.societyId,
        actorUserId: entry.actorUserId ?? null,
        action: entry.action,
        recordType: entry.recordType,
        recordId: entry.recordId ?? null,
        before: (entry.before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (entry.after ?? undefined) as Prisma.InputJsonValue | undefined,
        ip: entry.ip ?? null,
        userAgent: entry.userAgent ?? null,
      },
    });
  }
}
