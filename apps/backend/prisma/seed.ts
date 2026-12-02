import { PrismaClient, RoleCode } from '@prisma/client';
import * as argon2 from 'argon2';

/**
 * Idempotent seed: roles, the society, default settings and the first Admin user.
 * Configure via SEED_* env vars (see .env.example). Safe to re-run; it never overwrites an existing admin password.
 */
const prisma = new PrismaClient();

const ROLES: { code: RoleCode; label: string }[] = [
  { code: 'ADMIN', label: 'Admin' },
  { code: 'MASTER_MEMBER', label: 'Master Member' },
  { code: 'GENERAL_MEMBER', label: 'General Member' },
];

// Defaults come from specs/00-product-overview.md §7 (all still "Proposed" in the decision log).
const DEFAULT_SETTINGS: Record<string, unknown> = {
  monthly_contribution_amount: '500.00',
  collection_due_day: 10, // last date to pay (D-056)
  penalty_per_day: '10.00', // INR per member per day after the last date (D-056)
  reserved_amount: '0.00',
  max_active_loans_per_member: 1,
  interest_method: 'NONE',
  allow_partial_payments: false, // D-045: full month only
  allow_advance_payments: false,
  accepted_payment_modes: ['CASH', 'UPI', 'BANK_TRANSFER', 'OTHER'], // D-046
  require_separate_approver: false,
};

async function main() {
  const mobile = process.env.SEED_ADMIN_MOBILE;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!mobile || !/^[6-9]\d{9}$/.test(mobile)) throw new Error('SEED_ADMIN_MOBILE must be a 10-digit mobile number');
  if (!password || password.length < 8) throw new Error('SEED_ADMIN_PASSWORD must be at least 8 characters');

  for (const r of ROLES) {
    await prisma.role.upsert({ where: { code: r.code }, update: { label: r.label }, create: r });
  }

  let society = await prisma.society.findFirst();
  if (!society) {
    society = await prisma.society.create({ data: { name: process.env.SEED_SOCIETY_NAME ?? 'My Society' } });
  }

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.societySetting.upsert({
      where: { societyId_key: { societyId: society.id, key } },
      update: {},
      create: { societyId: society.id, key, value: value as never },
    });
  }

  // Initial contribution rate (D-044): effective-dated; later changes add new rows for future months.
  const hasRate = await prisma.contributionRate.count({ where: { societyId: society.id } });
  if (!hasRate) {
    await prisma.contributionRate.create({
      data: { societyId: society.id, effectiveFrom: new Date('2000-01-01T00:00:00.000Z'), amount: '500.00' },
    });
  }

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { code: 'ADMIN' } });
  const existing = await prisma.user.findUnique({
    where: { societyId_mobileNumber: { societyId: society.id, mobileNumber: mobile } },
  });
  if (!existing) {
    const user = await prisma.user.create({
      data: {
        societyId: society.id,
        mobileNumber: mobile,
        passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        mustChangePassword: true,
        canRecordPayments: true,
        roles: { create: { roleId: adminRole.id } },
      },
    });
    await prisma.auditLog.create({
      data: { societyId: society.id, actorUserId: null, action: 'seed.admin_created', recordType: 'user', recordId: user.id },
    });
    console.log(`Created admin ${mobile} (must change password on first login)`);
  } else {
    console.log(`Admin ${mobile} already exists; left unchanged`);
  }
  console.log(`Society: ${society.name} (${society.id})`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
