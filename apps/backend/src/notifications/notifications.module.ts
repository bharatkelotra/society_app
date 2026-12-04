import { Global, Module } from '@nestjs/common';
import { CollectionsModule } from '../collections/collections.module';
import { LoansModule } from '../loans/loans.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { RemindersScheduler, RemindersService } from './reminders.service';

@Global()
@Module({
  imports: [CollectionsModule, LoansModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, RemindersService, RemindersScheduler],
  exports: [NotificationsService, RemindersService],
})
export class NotificationsModule {}
