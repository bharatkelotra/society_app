import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';

/**
 * DEMO DATA for local development only (never run against production).
 * Creates 2 masters, 10 members and logins for one master and one member. Idempotent (keyed by mobile number).
 * Demo login password for both: DemoPass123!
 */
const prisma = new PrismaClient();

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
  const society = await prisma.society.findFirstOrThrow();
  const admin = await prisma.user.findFirstOrThrow({ where: { societyId: society.id, roles: { some: { role: { code: 'ADMIN' } } } } });

  const people: { name: string; mobile: string; master?: string; isMaster?: boolean }[] = [
    { name: 'Ramesh Patel', mobile: '9811111101', isMaster: true },
    { name: 'Sunita Verma', mobile: '9811111102', isMaster: true },
    { name: 'Anil Kumar', mobile: '9811111103', master: '9811111101' },
    { name: 'Bhavna Shah', mobile: '9811111104', master: '9811111101' },
    { name: 'Chetan Joshi', mobile: '9811111105', master: '9811111101' },
    { name: 'Deepa Nair', mobile: '9811111106', master: '9811111101' },
    { name: 'Esha Gupta', mobile: '9811111107', master: '9811111102' },
    { name: 'Farhan Ali', mobile: '9811111108', master: '9811111102' },
    { name: 'Geeta Rao', mobile: '9811111109', master: '9811111102' },
    { name: 'Harish Mehta', mobile: '9811111110', master: '9811111102' },
    { name: 'Indu Sharma', mobile: '9811111111' },
    { name: 'Jatin Desai', mobile: '9811111112' },
  ];

  const byMobile = new Map<string, string>();
  let n = (await prisma.member.count({ where: { societyId: society.id } })) + 1;
  for (const p of people) {
    let m = await prisma.member.findUnique({ where: { societyId_mobileNumber: { societyId: society.id, mobileNumber: p.mobile } } });
    if (!m) {
      const masterId = p.master ? byMobile.get(p.master) : undefined;
      m = await prisma.member.create({
        data: {
          societyId: society.id,
          memberCode: `M${String(n++).padStart(4, '0')}`,
          name: p.name,
          mobileNumber: p.mobile,
          joiningDate: day('2025-04-01'),
          isMaster: !!p.isMaster,
          masterMemberId: masterId ?? null,
        },
      });
      if (masterId) {
        await prisma.memberRelationship.create({
          data: { societyId: society.id, memberId: m.id, masterMemberId: masterId, effectiveFrom: day('2025-04-01'), createdBy: admin.id },
        });
      }
    }
    byMobile.set(p.mobile, m.id);
  }

  const hash = await argon2.hash('DemoPass123!', { type: argon2.argon2id });
  for (const [mobile, role] of [['9811111101', 'MASTER_MEMBER'], ['9811111103', 'GENERAL_MEMBER']] as const) {
    const exists = await prisma.user.findUnique({ where: { societyId_mobileNumber: { societyId: society.id, mobileNumber: mobile } } });
    if (exists) continue;
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    await prisma.user.create({
      data: { societyId: society.id, mobileNumber: mobile, passwordHash: hash, memberId: byMobile.get(mobile), roles: { create: { roleId: r.id } } },
    });
  }
  console.log(`Demo data ready: ${people.length} members. Demo logins 9811111101 (master) and 9811111103 (member), password DemoPass123!`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
