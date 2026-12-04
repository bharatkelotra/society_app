import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CurrentUser, NotificationDto, NotificationListQuery, Paginated } from '@society/shared';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';

type Db = Prisma.TransactionClient | PrismaService;

export interface NotifyInput {
  type: string;
  title: string;
  message: string;
  relatedType?: string;
  relatedId?: string;
  /** Same key for the same user = created once, however often the caller runs. */
  dedupeKey?: string;
}

const toDto = (n: Prisma.NotificationGetPayload<object>): NotificationDto => ({
  id: n.id,
  type: n.type,
  title: n.title,
  message: n.message,
  relatedType: n.relatedType,
  relatedId: n.relatedId,
  read: !!n.readAt,
  createdAt: n.createdAt.toISOString(),
});

/** In-app notifications (D-093). Creating one never fails the caller's business transaction for a missing login. */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async toUsers(db: Db, societyId: string, userIds: (string | null | undefined)[], input: NotifyInput): Promise<number> {
    const ids = [...new Set(userIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return 0;
    const res = await db.notification.createMany({
      data: ids.map((userId) => ({
        societyId,
        userId,
        type: input.type,
        title: input.title,
        message: input.message,
        relatedType: input.relatedType ?? null,
        relatedId: input.relatedId ?? null,
        dedupeKey: input.dedupeKey ?? null,
      })),
      skipDuplicates: true,
    });
    return res.count;
  }

  /** Notifies the logins of the given members (members without a login are skipped). */
  async toMembers(db: Db, societyId: string, memberIds: (string | null | undefined)[], input: NotifyInput): Promise<number> {
    const ids = [...new Set(memberIds.filter((x): x is string => !!x))];
    if (ids.length === 0) return 0;
    const users = await db.user.findMany({ where: { societyId, memberId: { in: ids }, status: 'ACTIVE' }, select: { id: true } });
    return this.toUsers(db, societyId, users.map((u) => u.id), input);
  }

  async list(user: CurrentUser, query: NotificationListQuery): Promise<Paginated<NotificationDto> & { unread: number }> {
    const where: Prisma.NotificationWhereInput = { userId: user.id, ...(query.unread === 'true' ? { readAt: null } : {}) };
    const [total, rows, unread] = await this.prisma.$transaction([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return { data: rows.map(toDto), meta: { page: query.page, pageSize: query.pageSize, total }, unread };
  }

  async unreadCount(user: CurrentUser): Promise<{ unread: number }> {
    return { unread: await this.prisma.notification.count({ where: { userId: user.id, readAt: null } }) };
  }

  async markRead(user: CurrentUser, id: string): Promise<NotificationDto> {
    const n = await this.prisma.notification.findFirst({ where: { id, userId: user.id } });
    if (!n) throw new AppError('not_found', 'Notification not found', HttpStatus.NOT_FOUND);
    if (n.readAt) return toDto(n);
    return toDto(await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } }));
  }

  async markAllRead(user: CurrentUser): Promise<{ marked: number }> {
    const res = await this.prisma.notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { marked: res.count };
  }
}
