import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, memberHistoryQuerySchema, ReportQuery, reportQuerySchema } from '@society/shared';
import { CurrentUserDecorator } from '../auth/decorators';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DashboardService } from './dashboard.service';
import { ReportsService } from './reports.service';

/** Dashboard, reports and member history (Phase 7). Read-only; reports are JSON tables; no export (D-087). */
@ApiTags('reports')
@ApiBearerAuth()
@Controller()
export class ReportsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly reports: ReportsService,
  ) {}

  @Get('dashboard')
  getDashboard(@CurrentUserDecorator() user: CurrentUser) {
    return this.dashboard.get(user);
  }

  @Get('members/:id/transactions')
  history(@CurrentUserDecorator() user: CurrentUser, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodValidationPipe(memberHistoryQuerySchema)) q: { from?: string; to?: string }) {
    return this.reports.memberHistory(user, id, q.from, q.to);
  }

  @Get('reports/monthly')
  monthly(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery) {
    return this.reports.monthly(user.societyId, q.month);
  }

  @Get('reports/annual')
  annual(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery) {
    return this.reports.annual(user.societyId, q.year);
  }

  @Get('reports/members')
  members(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery) {
    return this.reports.membersReport(user, q.month);
  }

  @Get('reports/loans')
  loans(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery) {
    return this.reports.loansReport(user.societyId, q.status);
  }

  @Get('reports/emi')
  emi(@CurrentUserDecorator() user: CurrentUser, @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery) {
    return this.reports.emiReport(user.societyId, q.month);
  }

  /** Every master (reading is open to all members, D-089). */
  @Get('reports/masters')
  masters(@CurrentUserDecorator() user: CurrentUser) {
    return this.reports.mastersReport(user);
  }
}
