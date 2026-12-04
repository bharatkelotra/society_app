import { Module } from '@nestjs/common';
import { CollectionsModule } from '../collections/collections.module';
import { LoansModule } from '../loans/loans.module';
import { MembersModule } from '../members/members.module';
import { DashboardService } from './dashboard.service';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [CollectionsModule, LoansModule, MembersModule],
  controllers: [ReportsController],
  providers: [DashboardService, ReportsService],
})
export class ReportsModule {}
