import { INestApplication, Type } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { PrismaService } from '../src/prisma/prisma.service';
import { applyTestEnv } from './test-env';

export interface TestCtx {
  app: NestExpressApplication;
  prisma: PrismaService;
  societyId: string;
}

export async function createTestApp(extraControllers: Type<unknown>[] = []): Promise<TestCtx> {
  applyTestEnv();
  // Import after env is set so config validation sees test values.
  const { AppModule } = await import('../src/app.module');
  const { setupApp } = await import('../src/setup-app');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule], controllers: extraControllers }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  app.set('trust proxy', 1);
  setupApp(app);
  await app.init();
  const prisma = app.get(PrismaService);

  // Roles are reference data; the test DB is otherwise recreated per suite via resetData().
  for (const [code, label] of [
    ['ADMIN', 'Admin'],
    ['MASTER_MEMBER', 'Master Member'],
    ['GENERAL_MEMBER', 'General Member'],
  ] as const) {
    await prisma.role.upsert({ where: { code }, update: {}, create: { code, label } });
  }
  // A fresh society per suite keeps members/ledger rows (which are never deleted) isolated between suites and runs.
  const society = await prisma.society.create({ data: { name: `Test Society ${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } });
  // Collections need an initial contribution rate (D-044) and due day.
  await prisma.contributionRate.create({ data: { societyId: society.id, effectiveFrom: new Date('2000-01-01T00:00:00.000Z'), amount: '500.00' } });
  await prisma.societySetting.create({ data: { societyId: society.id, key: 'collection_due_day', value: 10 } });
  await prisma.societySetting.create({ data: { societyId: society.id, key: 'penalty_per_day', value: '10.00' } });
  return { app, prisma, societyId: society.id };
}

/** Removes mutable data. Ledger/audit rows are immutable, so they are intentionally left (tests use unique ids). */
export async function resetUsers(prisma: PrismaService): Promise<void> {
  await prisma.idempotencyKey.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.user.deleteMany();
}

export async function createUser(
  ctx: TestCtx,
  opts: { mobile: string; password?: string; memberId?: string; roles?: ('ADMIN' | 'MASTER_MEMBER' | 'GENERAL_MEMBER')[]; status?: 'ACTIVE' | 'INACTIVE' },
) {
  const roles = opts.roles ?? ['GENERAL_MEMBER'];
  const roleRows = await ctx.prisma.role.findMany({ where: { code: { in: roles } } });
  return ctx.prisma.user.create({
    data: {
      societyId: ctx.societyId,
      mobileNumber: opts.mobile,
      memberId: opts.memberId,
      passwordHash: await argon2.hash(opts.password ?? 'Password123!', { type: argon2.argon2id }),
      status: opts.status ?? 'ACTIVE',
      roles: { create: roleRows.map((r) => ({ roleId: r.id })) },
    },
  });
}
