import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, NotificationListQuery, notificationListQuerySchema } from '@society/shared';
import { CurrentUserDecorator, Roles } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { NotificationsService } from './notifications.service';
import { RemindersService } from './reminders.service';

/** Notifications belong to the signed-in user; only the reminder run is an Admin action (D-093, D-094). */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly reminders: RemindersService,
  ) {}

  @Get()
  list(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(notificationListQuerySchema)) query: NotificationListQuery) {
    return this.notifications.list(user, query);
  }

  @Get('unread-count')
  unread(@CurrentUserDecorator() user: CurrentUser) {
    return this.notifications.unreadCount(user);
  }

  @Post('read-all')
  @HttpCode(200)
  readAll(@CurrentUserDecorator() user: CurrentUser) {
    return this.notifications.markAllRead(user);
  }

  /** Run today's overdue reminders now (the server also runs them every day at 09:00 IST). Safe to repeat. */
  @Post('reminders/run')
  @HttpCode(200)
  @Roles('ADMIN')
  runReminders(@CurrentUserDecorator() user: CurrentUser) {
    return this.reminders.run(user.societyId);
  }

  @Post(':id/read')
  @HttpCode(200)
  read(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(user, id);
  }
}
