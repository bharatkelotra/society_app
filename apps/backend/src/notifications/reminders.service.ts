import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { ReminderRunDto } from '@society/shared';
import { CollectionSettingsService } from '../collections/collection-settings.service';
import { CollectionsService } from '../collections/collections.service';
import { currentMonthIst, daysBetween, toDate, toYmd, todayIst } from '../common/dates';
import { LoanDuesService, loanPenalty } from '../loans/loan-dues.service';
import { LoanSettingsService } from '../loans/loan-settings.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

const ZERO = new Prisma.Decimal(0);
// Plain ASCII "Rs": the stored text must work in any database encoding (the dev database is not UTF-8).
const inr = (d: Prisma.Decimal) => `Rs ${d.toFixed(2).replace(/\B(?=(\d{2})*\d{3}(?!\d))/g, ',')}`;
const monthLabel = (ymd: string) => new Date(`${ymd.slice(0, 7)}-01T00:00:00Z`).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

interface Item {
  memberId: string;
  memberName: string;
  masterId: string | null;
  label: string;
  amount: Prisma.Decimal;
}

/**
 * The daily overdue reminder (D-094). Only dues past their last date count, and only those with no claim already waiting.
 * Each member gets one notification with the total due (the amount plus the penalty so far); each master gets one summary of
 * their members' and their responsible loans' overdue amounts. A unique daily key per recipient makes a re-run a no-op.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly collections: CollectionsService,
    private readonly collectionSettings: CollectionSettingsService,
    private readonly dues: LoanDuesService,
    private readonly loanSettings: LoanSettingsService,
  ) {}

  async run(societyId: string, today: string = todayIst()): Promise<ReminderRunDto> {
    await this.collections.ensureMonth(societyId, currentMonthIst());
    const running = await this.prisma.loan.findMany({ where: { societyId, status: 'DISBURSED' }, select: { id: true } });
    for (const l of running) await this.dues.ensure(l.id);

    const perDay = await this.collectionSettings.penaltyPerDay(societyId);
    const loanPerDay = await this.loanSettings.penaltyPerAccountPerDay(societyId);
    const open = { some: { status: { in: ['PENDING_APPROVAL', 'CONFIRMED'] as ('PENDING_APPROVAL' | 'CONFIRMED')[] } } };
    const items: Item[] = [];

    const cols = await this.prisma.monthlyCollection.findMany({
      where: { societyId, status: 'PENDING', dueDate: { lt: toDate(today) }, member: { status: 'ACTIVE' }, payments: { none: open.some } },
      include: { member: { select: { id: true, name: true, masterMemberId: true } } },
    });
    for (const c of cols) {
      const late = Math.max(0, daysBetween(toYmd(c.dueDate), today));
      items.push({
        memberId: c.member.id,
        memberName: c.member.name,
        masterId: c.member.masterMemberId,
        label: `contribution ${monthLabel(toYmd(c.collectionMonth))}`,
        amount: c.expectedAmount.plus(perDay.mul(late)),
      });
    }
    const dues = await this.prisma.loanDue.findMany({
      where: { societyId, status: 'PENDING', dueDate: { lt: toDate(today) }, loan: { status: 'DISBURSED' }, payments: { none: open.some } },
      include: { loan: { select: { loanNumber: true, beneficiaryMemberId: true, responsibleMasterId: true, beneficiary: { select: { name: true } } } } },
    });
    for (const d of dues) {
      const pen = loanPenalty(d.dueDate, today, loanPerDay, d.accountCount).amount;
      items.push({
        memberId: d.loan.beneficiaryMemberId,
        memberName: d.loan.beneficiary.name,
        masterId: d.loan.responsibleMasterId,
        label: `loan ${d.loan.loanNumber} ${monthLabel(toYmd(d.dueMonth))}`,
        amount: d.interestDue.plus(d.principalDue).plus(pen),
      });
    }

    // ---- one reminder per member
    const byMember = new Map<string, Item[]>();
    for (const it of items) byMember.set(it.memberId, [...(byMember.get(it.memberId) ?? []), it]);
    let memberReminders = 0;
    for (const [memberId, list] of byMember) {
      const total = list.reduce((a, i) => a.plus(i.amount), ZERO);
      memberReminders += await this.notifications.toMembers(this.prisma, societyId, [memberId], {
        type: 'PAYMENT_REMINDER',
        title: `Payment overdue: ${inr(total)}`,
        message: `You have ${inr(total)} overdue: ${list.map((i) => `${i.label} (${inr(i.amount)})`).join(', ')}. The late penalty grows every day until you pay.`,
        dedupeKey: `reminder:${today}`,
      });
    }

    // ---- one summary per master (their members' overdue items and the loans they are responsible for)
    const byMaster = new Map<string, Item[]>();
    for (const it of items) if (it.masterId) byMaster.set(it.masterId, [...(byMaster.get(it.masterId) ?? []), it]);
    let masterSummaries = 0;
    for (const [masterId, list] of byMaster) {
      const total = list.reduce((a, i) => a.plus(i.amount), ZERO);
      const people = new Map<string, Prisma.Decimal>();
      for (const i of list) people.set(i.memberName, (people.get(i.memberName) ?? ZERO).plus(i.amount));
      const lines = [...people.entries()].map(([n, a]) => `${n} ${inr(a)}`);
      const shown = lines.slice(0, 8).join(', ') + (lines.length > 8 ? ` and ${lines.length - 8} more` : '');
      masterSummaries += await this.notifications.toMembers(this.prisma, societyId, [masterId], {
        type: 'MASTER_REMINDER',
        title: `${people.size} ${people.size === 1 ? 'member has' : 'members have'} overdue payments: ${inr(total)}`,
        message: `Overdue under you: ${shown}.`,
        dedupeKey: `master-reminder:${today}`,
      });
    }
    return { date: today, memberReminders, masterSummaries };
  }
}

/**
 * Runs the reminder once a day at 09:00 IST from a timer inside the server (D-094). A server that starts later in the day
 * catches up once. The daily dedupe keys make a second instance (or a restart) harmless; an advisory lock stops two instances
 * from running at the very same moment.
 */
@Injectable()
export class RemindersScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Reminders');
  private timer?: NodeJS.Timeout;
  private lastRun = '';

  constructor(
    private readonly prisma: PrismaService,
    private readonly reminders: RemindersService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.REMINDERS_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(now: Date = new Date()) {
    const today = todayIst(now);
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(now));
    if (hour < 9 || this.lastRun === today) return;
    this.lastRun = today;
    try {
      const got = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext('reminders')) AS ok`;
        return rows[0]?.ok === true;
      });
      if (!got) return;
      for (const s of await this.prisma.society.findMany({ select: { id: true } })) {
        const r = await this.reminders.run(s.id, today);
        this.log.log(`${today}: ${r.memberReminders} member reminders, ${r.masterSummaries} master summaries`);
      }
    } catch (e) {
      this.lastRun = ''; // try again on the next tick
      this.log.error(`Reminder run failed: ${(e as Error).message}`);
    }
  }
}
